import { createTaskRunRepository } from '@wbfm/database';
import { type TaskCancelSource, type TaskRunView } from '@wbfm/shared/schemas';
import type { ServiceDeps } from '../base/deps';
import type { ToolRuntime } from '../../tools/tool-runtime';
import { runTaskLoop } from '../../agent/task-loop';
import { createTaskLoopControl, type TaskLoopControl, type TaskLoopEvent, type TaskLoopParams } from '../../agent/control';
import type { TaskPlanner } from '../../agent/types';
import { createRunEventBus, type RunEventBus } from '../../agents/runtime/run-event-bus';
import type { DesktopRunControlRegistry } from '../action-tickets/index';

/**
 * v2.8：任务运行改为服务端持有（server-owned job）。
 *
 * - 启动即后台消费 runTaskLoop；生成器生命周期不再绑定任何 SSE 请求；
 * - 页面 / 桌宠 / 舞台都是观察者，断开不 abort；只有 stop/pause/resume 与
 *   stopAll 能改变运行；
 * - 每帧先广播到总线再继续消费；观察者可用 since 续传（seq 1-based）；
 * - 运行终态后释放租约并回调 onComplete（完成回投幂等由调用方保证）。
 */

interface ActiveRun {
  control: TaskLoopControl;
  abort: AbortController;
  bus: RunEventBus<TaskLoopEvent>;
  done: Promise<void>;
  /** 当前已广播帧数（= seq 上界） */
  seq: number;
  /** v7.10 Task 5：本 run 控制代际（stopEpoch/runGeneration 由 runControl 统一推进） */
  runGeneration: number;
}

export interface TaskStartParams {
  /** 已在仓储创建（queued 状态）的运行记录 */
  run: TaskRunView;
  planner: TaskPlanner;
  allowedTools: string[];
  visionCapable: boolean;
  observeToolName?: string;
  /** v1.4 M2：知识注入与观察模式（协作 Executor 使用；桌面任务缺省即原行为） */
  knowledgeBaseIds?: string[];
  retrieve?: TaskLoopParams['retrieve'];
  observeMode?: 'screen' | 'tool';
  /** v4.9：启动时装配的会话上下文块（桌面任务注入决策提示词） */
  contextBlock?: string;
}

export interface TaskRunnerService {
  /**
   * 启动后台作业并返回观察迭代器（含本场回放）。
   * 同一 runId 已活跃时直接返回观察迭代器（不重复启动、不抛 409）。
   */
  start(params: TaskStartParams): AsyncIterableIterator<TaskLoopEvent>;
  /** 只读观察（活跃返回总线迭代器；非活跃 null） */
  observe(runId: string, sinceSeq?: number): AsyncIterableIterator<TaskLoopEvent> | null;
  /** 等待运行结束（测试 / 完成回投用；非活跃立即 resolve） */
  awaitCompletion(runId: string): Promise<void>;
  stop(runId: string, options?: { source?: TaskCancelSource }): boolean;
  pause(runId: string): boolean;
  resume(runId: string): boolean;
  stopAll(): number;
  isActive(runId: string): boolean;
  activeRunIds(): string[];
}

export interface TaskRunnerDeps {
  ownerId?: string;
  /** v2.8：终端回调（完成回投；只调用一次） */
  onComplete?: (run: TaskRunView) => void;
  /** v7.10 Task 5：运行控制代际（stop/stopAll/急停推进 stopEpoch，redeem 复核同一来源） */
  runControl?: DesktopRunControlRegistry;
  /** v7.71 U5-2：停止根路径同步触发的演出/观察停止（幂等、非阻塞；失败吞错） */
  stopPerformance?: (input: { runId?: string; runGeneration?: number; reason: string; source?: TaskCancelSource }) => void;
}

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

  const finish = (runId: string): void => {
    const entry = active.get(runId);
    if (!entry) return;
    entry.bus.close();
    active.delete(runId);
    repo.clearLease(runId);
    const latest = repo.getRun(runId);
    if (latest) {
      // v2.13 M3：运行生命周期审计（失败只告警，不阻断终态回投）
      deps.audit?.safeAppend({
        kind: latest.originScheduledTaskId ? 'scheduled_run_finished' : 'run_finished',
        actor: 'agent',
        runId: latest.id,
        conversationId: latest.conversationId || null,
        policyHash: latest.policyHash,
        outcome: latest.stopReason ? `${latest.status}:${latest.stopReason}` : latest.status,
      });
      try {
        // v7.10 R1-4：终态清理异步非阻塞、失败吞错，不得阻断终态投递
        void deps.closeBrowserSession?.(latest.id)?.catch(() => { /* 终态浏览器清理异步非阻塞，失败不阻断终态投递 */ });
      } catch {
        // 同步异常同样吞掉
      }
      try {
        // v7.10 Task 2/5：终态/失败收敛仅清理自身 runId+runGeneration 的授权与未用票据
        extra.runControl?.releaseRun(latest.id, entry.runGeneration);
        deps.taskGrants?.clearRun(latest.id, entry.runGeneration);
        deps.cancelRunTickets?.(latest.id, entry.runGeneration);
      } catch {
        // 清理异常吞掉
      }
      extra.onComplete?.(latest);
    }
  };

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
      deps.audit?.safeAppend({
        kind: 'run_started',
        actor: 'agent',
        runId: params.run.id,
        conversationId: params.run.conversationId || null,
        policyHash: params.run.policyHash,
        outcome: `mode:${params.run.permissionMode}`,
      });
      const gen = runTaskLoop({
        deps,
        runtime,
        planner: params.planner,
        run: params.run,
        allowedTools: params.allowedTools,
        visionCapable: params.visionCapable,
        signal: abort.signal,
        control,
        runGeneration: runState.runGeneration,
        stopEpoch: runState.stopEpoch,
        ...(params.observeToolName ? { observeToolName: params.observeToolName } : {}),
        ...(params.knowledgeBaseIds !== undefined
          ? { knowledgeBaseIds: params.knowledgeBaseIds }
          : {}),
        ...(params.retrieve ? { retrieve: params.retrieve } : {}),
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
      if (!entry) return false;
      entry.control.pause();
      return true;
    },

    resume(runId) {
      const entry = active.get(runId);
      if (!entry) return false;
      entry.control.resume();
      return true;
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
