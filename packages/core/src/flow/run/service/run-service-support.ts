/** 工作流运行服务辅助：信号总线包装与队列执行体（从 run-service.ts 外提，守 260 行预警） */
import type { WorkflowRunView } from '@wbfm/shared/types';
import type { WorkflowRepository, WorkflowRunRepository } from '@wbfm/database';
import { compileGraph } from '../run-graph-loader';
import type { FlowExecutor } from '../flow-execution';
import type { RunRuntimeOverrides } from '../run-options';
import { loadRunGraph } from '../../reliability/run-snapshot';
import type { FlowEventBus } from '../../queue/event-bus';
import type { FlowRunServiceDeps } from '../run-service-types';

export function createSignalingEventBus(
  rawBus: FlowEventBus,
  serviceDeps: Pick<FlowRunServiceDeps, 'onEvent'>,
  runs: WorkflowRunRepository,
  workflows: WorkflowRepository,
): FlowEventBus {
  return {
    ...rawBus,
    publish(runId, event) {
      rawBus.publish(runId, event);
      if (!serviceDeps.onEvent) return;
      try {
        const run = runs.getRun(runId);
        if (!run) return;
        const title = workflows.getWorkflow(run.workflowId)?.name ?? '工作流';
        serviceDeps.onEvent(run, event, title);
      } catch (error) {
        console.warn('[flow] 工作信号摄取失败：', error);
      }
    },
  };
}

export async function executeQueuedRun(params: {
  run: WorkflowRunView;
  workflows: WorkflowRepository;
  runs: WorkflowRunRepository;
  executor: FlowExecutor;
  bus: FlowEventBus;
  runOverrides: Map<string, RunRuntimeOverrides>;
}): Promise<void> {
  const { run, workflows, runs, executor, bus, runOverrides } = params;
  try {
    const loaded = loadRunGraph({ run, workflows, runs });
    const compiled = compileGraph(loaded.graph);
    const overrides = runOverrides.get(run.id);
    const generator = executor.execute(compiled, {
      runId: run.id,
      workflowId: run.workflowId,
      version: run.version,
      input: run.input ?? {},
      trigger: run.trigger,
      interactive: run.trigger === 'manual',
      ...(overrides ?? {}),
    });
    for await (const event of generator) bus.publish(run.id, event);
  } catch (error) {
    // 编译/执行体异常必须收敛终态：认领时 DB 已置 running，
    // 不落终态会让运行永久停在 running（只能靠重启恢复扫描）。
    const message = error instanceof Error ? error.message : String(error);
    const graphUnavailable = message.includes('flow/run-graph-unavailable');
    try {
      runs.finishRun(run.id, graphUnavailable ? 'interrupted' : 'failed', {
        error: {
          code: graphUnavailable ? 'flow/run-graph-unavailable' : 'flow/run-failed',
          message,
        },
      });
      bus.publish(run.id, {
        type: 'run_failed',
        runId: run.id,
        workflowId: run.workflowId,
        message,
      });
    } catch {
      /* 兜底落账/发布失败：不让队列 tick 变成未处理拒绝 */
    }
    throw error;
  } finally {
    runOverrides.delete(run.id);
    // 终态后回收事件缓冲：否则本进程每跑一次流程就永久保留一份事件数组
    bus.dispose(run.id);
  }
}
