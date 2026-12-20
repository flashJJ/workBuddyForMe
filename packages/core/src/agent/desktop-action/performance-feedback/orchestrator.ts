/**
 * v7.71 U5-2：授权任务角色反馈编排器（服务端可信域）。
 * - 关联只从 ActionRequest/scope/runControl 构造，intentId/activityId 服务端生成的不透明 ID；
 * - 绑定同一 runControl 停止监听，停止根路径同步取消对应代际的演出会话（不等待动画）；
 * - 不新增 stopEpoch/计数器，不调用执行器/票据/授权/输入队列。
 */
import { randomUUID } from 'node:crypto';
import {
  TASK_CANCEL_SOURCES,
  validTaskPerformanceAssociation,
  type TaskIntentContext,
  type TaskPerformanceAssociation,
  type TaskPerformanceState,
} from '@wbfm/shared/schemas';
import { TaskPerformanceSession } from './session';
import type {
  TaskPerformanceBeginInput,
  TaskPerformanceCancelOptions,
  TaskPerformanceFeedbackPort,
  TaskPerformanceFeedbackOrchestrator,
  TaskPerformanceHandle,
  TaskPerformanceOrchestratorOptions,
  TaskPerformanceRunControlView,
} from './types';

const DEFAULT_MAX_TERMINALS = 32;
const FEEDBACK_TTL_MS = 300_000;

interface ActiveSession {
  session: TaskPerformanceSession;
  runId: string;
  generation: number;
  createdAt: number;
}

export function createTaskPerformanceOrchestrator(
  options: TaskPerformanceOrchestratorOptions = {},
): TaskPerformanceFeedbackOrchestrator {
  const port: TaskPerformanceFeedbackPort | null = options.port ?? null;
  const runControl = options.runControl ?? null;
  const now = options.now ?? Date.now;
  const generateId = options.generateId ?? (() => randomUUID());
  const maxTerminals =
    Number.isInteger(options.maxTerminalSnapshots) && (options.maxTerminalSnapshots as number) > 0
      ? (options.maxTerminalSnapshots as number)
      : DEFAULT_MAX_TERMINALS;
  const active = new Map<string, ActiveSession>();
  const terminals: TaskPerformanceState[] = [];
  const detachers: Array<() => void> = [];

  const keyOf = (runId: string, callId: string): string => `${runId}\u0000${callId}`;

  const pushTerminal = (snapshot: TaskPerformanceState | null): void => {
    if (!snapshot) return;
    terminals.push(snapshot);
    while (terminals.length > maxTerminals) terminals.shift();
  };

  const cancelEntry = (
    key: string,
    entry: ActiveSession,
    cancelOptions: TaskPerformanceCancelOptions,
  ): boolean => {
    if (!active.has(key)) return false;
    // 先摘除再取消：重入/重复停止幂等，迟到事件无法再推进已结束会话。
    active.delete(key);
    try {
      entry.session.cancel(cancelOptions);
    } catch {
      // 演出停止异常不影响停止根路径
    }
    return true;
  };

  const pruneExpired = (): void => {
    const cutoff = now() - FEEDBACK_TTL_MS;
    for (const [key, entry] of [...active.entries()]) {
      if (entry.createdAt <= cutoff) {
        cancelEntry(key, entry, { source: 'run-cancel', reason: 'session-expired' });
      }
    }
  };

  const begin = (input: TaskPerformanceBeginInput): TaskPerformanceHandle | null => {
    pruneExpired();
    if (!input?.hasDispatch || !input.gate?.actionRequest || !input.scope) return null;
    const request = input.gate.actionRequest;
    const scope = input.scope;
    const runState = runControl?.get?.(request.runId) ?? null;
    if (
      !runState ||
      runState.stopped ||
      runState.runGeneration !== scope.runGeneration
    ) {
      return null;
    }
    const intentId = `tp:${generateId()}`;
    const activityId = `ta:${generateId()}`;
    const association: TaskPerformanceAssociation = {
      runId: request.runId,
      callId: request.callId,
      intentId,
      activityId,
      targetId: request.target.targetId,
      observationGeneration: request.target.generation,
      generation: runState.runGeneration,
      stopEpoch: runState.stopEpoch,
    };
    if (!validTaskPerformanceAssociation(association)) return null;
    const key = keyOf(association.runId, association.callId);
    if (active.has(key)) return null;
    const context: TaskIntentContext = {
      actorId: 'actor:pet',
      source: 'desktop',
      createdAt: now(),
      ttlMs: FEEDBACK_TTL_MS,
    };
    let session: TaskPerformanceSession | null = null;
    session = new TaskPerformanceSession({
      association,
      context,
      port,
      onFinalize: () => {
        active.delete(key);
        pushTerminal(session?.snapshot() ?? null);
      },
    });
    active.set(key, {
      session,
      runId: association.runId,
      generation: association.generation,
      createdAt: now(),
    });
    session.preAction();
    return session;
  };

  const stopRun = (runId: string, cancelOptions: TaskPerformanceCancelOptions): number => {
    if (!(TASK_CANCEL_SOURCES as readonly string[]).includes(cancelOptions.source)) return 0;
    let count = 0;
    for (const [key, entry] of [...active.entries()]) {
      if (entry.runId !== runId) continue;
      if (
        cancelOptions.runGeneration !== undefined &&
        entry.generation !== cancelOptions.runGeneration
      ) {
        continue;
      }
      if (cancelEntry(key, entry, cancelOptions)) count += 1;
    }
    return count;
  };

  const stopAll = (cancelOptions: TaskPerformanceCancelOptions): number => {
    if (!(TASK_CANCEL_SOURCES as readonly string[]).includes(cancelOptions.source)) return 0;
    let count = 0;
    for (const [key, entry] of [...active.entries()]) {
      if (cancelEntry(key, entry, cancelOptions)) count += 1;
    }
    return count;
  };

  const attachRunControl = (registry: TaskPerformanceRunControlView): (() => void) => {
    if (typeof registry.registerStopListener !== 'function') return () => undefined;
    const detach = registry.registerStopListener((event) => {
      const stopAllReason = event.reason === 'stop_all';
      stopRun(event.runId, {
        source: event.source,
        reason: stopAllReason ? 'stop_all' : 'run_stopped',
        runGeneration: event.runGeneration,
        stopEpoch: event.stopEpoch,
      });
    });
    detachers.push(detach);
    return () => {
      try {
        detach();
      } catch {
        // 解绑失败不阻断
      }
    };
  };

  return {
    begin,
    stopRun,
    stopAll,
    attachRunControl,
    activeCount: () => active.size,
    terminalSnapshots: () => terminals.map((state) => JSON.parse(JSON.stringify(state)) as TaskPerformanceState),
    dispose: () => {
      stopAll({ source: 'run-cancel', reason: 'dispose' });
      for (const detach of detachers.splice(0)) {
        try {
          detach();
        } catch {
          // 解绑失败不阻断
        }
      }
    },
  };
}
