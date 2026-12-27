import { createTaskRunRepository } from '@wbfm/database';
import { type TaskCancelSource, type TaskRunView } from '@wbfm/shared/schemas';
import type { ServiceDeps } from '../base/deps';
import type { ToolRuntime } from '../../tools/tool-runtime';
import { runTaskLoop } from '../../agent/task-loop';
import { createTaskLoopControl, type TaskLoopEvent } from '../../agent/control';
import { createRunEventBus } from '../../agents/runtime/run-event-bus';
import { finishTaskRun } from './service/task-runner-finish';
import type { ActiveRun, TaskRunnerDeps, TaskRunnerService, TaskStartParams } from './service/task-runner-types';
export type { ActiveRun, TaskRunnerDeps, TaskRunnerService, TaskStartParams } from './service/task-runner-types';

/**
 * v2.8：任务运行改为服务端持有（server-owned job）。
 *
 * - 启动即后台消费 runTaskLoop；生成器生命周期不再绑定任何 SSE 请求；
 * - 页面 / 桌宠 / 舞台都是观察者，断开不 abort；只有 stop/pause/resume 与
 *   stopAll 能改变运行；
 * - 每帧先广播到总线再继续消费；观察者可用 since 续传（seq 1-based）；
 * - 运行终态后释放租约并回调 onComplete（完成回投幂等由调用方保证）。
 */

const TERMINAL = new Set(['completed', 'failed', 'stopped']);

export function createTaskRunnerService(
  deps: ServiceDeps,
  runtime: ToolRuntime,
  onEvent?: (run: TaskRunView, event: TaskLoopEvent) => void,
  extra: TaskRunnerDeps = {},
): TaskRunnerService {
  const active = new Map<string, ActiveRun>();
  const repo = createTaskRunRepository(deps.db);
  const ownerId = extra.ownerId ?? 'process';

  /** 失败收敛：生成器抛错时保证不留下幽灵 running */
  const convergeFailure = (runId: string): void => {
    const latest = repo.getRun(runId);
    if (!latest || TERMINAL.has(latest.status)) return;
    const updated = repo.updateRunStatus(runId, 'failed', 'error');
    if (!updated) return;
    const event = {
      event: 'task',
      data: { type: 'run_finished', runId, conversationId: updated.conversationId, run: updated },
    } as TaskLoopEvent;
    onEvent?.(updated, event);
    const entry = active.get(runId);
    entry?.bus.publish(event);
  };

  /** v7.10 Task 5：停止/急停任务时同步停止角色移动（尽力而为，失败不阻断停止） */
  const stopPetMovement = (): void => {
    try {
      void deps.pet?.stop?.().catch(() => { /* 桌宠停止失败不阻断任务停止 */ });
    } catch {
      // 桌宠停止失败不阻断任务停止
    }
  };

  /** v7.71 U5-2：同步通知演出/观察停止（不等待动画清理，失败不阻断停止） */
  const stopPerformance = (input: { runId?: string; runGeneration?: number; reason: string; source?: TaskCancelSource }): void => {
    try { extra.stopPerformance?.(input); } catch { /* 演出停止失败不阻断任务停止 */ }
  };

  const finish = (runId: string): void => { finishTaskRun({ runId, active, repo, deps, extra }); };

  return {
    start(params) {
      const existing = active.get(params.run.id);
      if (existing) return existing.bus.subscribe();
      const control = createTaskLoopControl();
      const abort = new AbortController();
      const bus = createRunEventBus<TaskLoopEvent>();
      const runState = extra.runControl?.beginRun(params.run.id) ?? {
        runGeneration: 1,
        stopEpoch: 1,
      };
      const entry: ActiveRun = {
        control,
        abort,
        bus,
        seq: 0,
        done: Promise.resolve(),
        runGeneration: runState.runGeneration,
      };
      active.set(params.run.id, entry);
      repo.setLease(
        params.run.id,
        ownerId,
        new Date(Date.now() + 90_000).toISOString(),
      );
      // v7.36-22：启动即冻结能力视图（allowedTools 从视图取）；安全收紧仍由门控实时生效
      const capabilityView = params.capabilityView;
      const allowedTools = capabilityView ? capabilityView.allowedTools : params.allowedTools;
      const capabilityOutcome = capabilityView
        ? `;assistant:${capabilityView.assistantId ?? params.run.assistantId};session:${capabilityView.session};cap:${capabilityView.sourceFingerprint}`
        : '';
      deps.audit?.safeAppend({
        kind: 'run_started',
        actor: 'agent',
        runId: params.run.id,
        conversationId: params.run.conversationId || null,
        policyHash: params.run.policyHash,
        outcome: `mode:${params.run.permissionMode}${capabilityOutcome}`,
      });
      const gen = runTaskLoop({
        deps,
        runtime,
        planner: params.planner,
        run: params.run,
        allowedTools,
        visionCapable: params.visionCapable,
        signal: abort.signal,
        control,
        runGeneration: runState.runGeneration,
        stopEpoch: runState.stopEpoch,
        ...(params.taskKind ? { taskKind: params.taskKind } : {}),
        ...(params.evidenceBoundaryStepIndex !== undefined
          ? { evidenceBoundaryStepIndex: params.evidenceBoundaryStepIndex }
          : {}),
        ...(params.observeToolName ? { observeToolName: params.observeToolName } : {}),
        ...(params.knowledgeBaseIds !== undefined
          ? { knowledgeBaseIds: params.knowledgeBaseIds }
          : {}),
        ...(params.retrieve ? { retrieve: params.retrieve } : {}),
        ...(params.knowledgeBaseNames ? { knowledgeBaseNames: params.knowledgeBaseNames } : {}),
        ...(params.observeMode ? { observeMode: params.observeMode } : {}),
        ...(params.contextBlock ? { contextBlock: params.contextBlock } : {}),
      });
      entry.done = (async () => {
        try {
          for (;;) {
            const step = await gen.next();
            if (step.done) break;
            entry.seq += 1;
            onEvent?.(params.run, step.value);
            bus.publish(step.value);
          }
        } catch {
          convergeFailure(params.run.id);
        } finally {
          finish(params.run.id);
        }
      })();
      return bus.subscribe();
    },

    observe(runId, sinceSeq) {
      const entry = active.get(runId);
      if (!entry) return null;
      return sinceSeq && sinceSeq > 1 ? entry.bus.subscribeFrom(sinceSeq) : entry.bus.subscribe();
    },

    awaitCompletion(runId) {
      return active.get(runId)?.done ?? Promise.resolve();
    },

    stop(runId, options = {}) {
      const entry = active.get(runId);
      if (!entry) return false;
      const source: TaskCancelSource = options.source ?? 'run-cancel';
      extra.runControl?.stopRun(runId, { runGeneration: entry.runGeneration, source });
      stopPerformance({ runId, runGeneration: entry.runGeneration, reason: 'run_stopped', source });
      try {
        deps.cancelRunTickets?.(runId, entry.runGeneration);
      } catch {
        // 取消失败不阻断停止
      }
      stopPetMovement();
      entry.control.stop();
      entry.abort.abort();
      return true;
    },

    pause(runId) {
      const entry = active.get(runId);
      // v7.39：仅 running 可暂停；已停止/已暂停不再假成功
      if (!entry || entry.control.state !== 'running') return false;
      entry.control.pause();
      return true;
    },

    resume(runId) {
      const entry = active.get(runId);
      // v7.39：仅 paused 可恢复；已停止/运行中返回 false
      if (!entry || entry.control.state !== 'paused') return false;
      entry.control.resume();
      return true;
    },

    /** v7.37：运行中改口（steer）；运行不存在或已停止返回 false */
    steer(runId, text) {
      const entry = active.get(runId);
      if (!entry) return false;
      return entry.control.steer(text);
    },

    /** v7.37：只读活跃运行视图（按活跃登记顺序） */
    listActiveRuns() {
      const runs: TaskRunView[] = [];
      for (const runId of active.keys()) {
        const run = repo.getRun(runId);
        if (run) runs.push(run);
      }
      return runs;
    },

    stopAll() {
      const count = active.size;
      stopPetMovement();
      for (const [runId, entry] of active) {
        extra.runControl?.stopRun(runId, {
          runGeneration: entry.runGeneration,
          source: 'emergency-stop',
        });
        try {
          deps.cancelRunTickets?.(runId, entry.runGeneration);
        } catch {
          // 取消失败不阻断急停
        }
        entry.control.stop();
        entry.abort.abort();
      }
      stopPerformance({ reason: 'stop_all', source: 'emergency-stop' });
      return count;
    },

    isActive(runId) {
      return active.has(runId);
    },

    activeRunIds() {
      return [...active.keys()];
    },
  };
}
