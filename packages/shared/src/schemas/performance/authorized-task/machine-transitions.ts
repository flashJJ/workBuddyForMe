/** 授权任务状态机迁移、拒绝结果与取消入口（从 machine.ts 外提，守 260 行预警） */
import {
  TASK_CANCEL_SOURCES,
  TASK_CANCEL_SOURCE_PRIORITY,
  TASK_PERFORMANCE_MAX_HISTORY,
  isTaskPerformanceTerminal,
  lastTaskCancelSource,
  type TaskPerformanceAssociation,
  type TaskPerformanceCancel,
  type TaskPerformanceStage,
  type TaskPerformanceState,
  type TaskPerformanceStepResult,
} from './types';

export function reject(state: TaskPerformanceState, reason: string): TaskPerformanceStepResult {
  return { state, outcome: 'rejected', reason };
}

export type StatePatch = Partial<Omit<TaskPerformanceState, 'history' | 'association' | 'stage'>> & {
  stage: TaskPerformanceStage;
  association?: TaskPerformanceAssociation;
};

export function advance(state: TaskPerformanceState, event: string, patch: StatePatch): TaskPerformanceStepResult {
  const { association, ...rest } = patch;
  const next: TaskPerformanceState = {
    ...state,
    ...rest,
    ...(association ? { association } : {}),
    history: [
      ...state.history,
      {
        event,
        from: state.stage,
        to: patch.stage,
        applied: true,
        ...(rest.reason !== undefined ? { reason: rest.reason } : {}),
      },
    ].slice(-TASK_PERFORMANCE_MAX_HISTORY),
  };
  return { state: next, outcome: 'applied' };
}

/**
 * 运行时取消/急停入口（用户/急停/关窗/互斥/run 取消）。
 * 未进入执行时 execution 保持 not-started；已进入执行时只能如实标记 outcome-unknown。
 */
export function cancelTaskPerformance(
  state: TaskPerformanceState,
  cancel: TaskPerformanceCancel,
): TaskPerformanceStepResult {
  if (isTaskPerformanceTerminal(state.stage)) return reject(state, 'terminal-immutable');
  if (!cancel || typeof cancel !== 'object' ||
      typeof cancel.reason !== 'string' || !cancel.reason.trim()) {
    return reject(state, 'invalid-cancel');
  }
  if (cancel.source !== undefined &&
      !(TASK_CANCEL_SOURCES as readonly string[]).includes(cancel.source)) {
    return reject(state, 'invalid-cancel-source');
  }
  const association = state.association;
  if (cancel.runId !== undefined && cancel.runId !== association.runId) {
    return reject(state, 'stale-identity');
  }
  if (cancel.callId !== undefined && cancel.callId !== association.callId) {
    return reject(state, 'stale-identity');
  }
  if (cancel.generation !== undefined && cancel.generation !== association.generation) {
    return reject(state, 'stale-identity');
  }
  let stopEpoch = association.stopEpoch;
  if (cancel.stopEpoch !== undefined) {
    if (!Number.isInteger(cancel.stopEpoch) || cancel.stopEpoch < 0 ||
        cancel.stopEpoch < association.stopEpoch) {
      return reject(state, 'stale-identity');
    }
    stopEpoch = cancel.stopEpoch;
  }
  const associationPatch = stopEpoch !== association.stopEpoch
    ? { ...association, stopEpoch } : undefined;
  const event = `cancel:${cancel.source ?? 'unknown'}`;

  if (state.stage === 'result-expression') {
    const previousSource = lastTaskCancelSource(state.history);
    if (previousSource && cancel.source &&
        TASK_CANCEL_SOURCE_PRIORITY[cancel.source] < TASK_CANCEL_SOURCE_PRIORITY[previousSource]) {
      return { state, outcome: 'noop', reason: 'lower-cancel-priority' };
    }
    let resolution = state.resolution;
    if (resolution === 'pending') {
      resolution = state.execution === 'completed' && state.verification === 'passed'
        ? 'completed' : 'failed';
    }
    return advance(state, event, {
      stage: resolution,
      resolution,
      ...(associationPatch ? { association: associationPatch } : {}),
      reason: cancel.reason,
    });
  }
  if (state.execution === 'not-started') {
    // 只有可证明未发出的动作才允许记 cancelled。
    return advance(state, event, {
      stage: 'result-expression',
      verification: 'skipped',
      resolution: 'cancelled',
      ...(associationPatch ? { association: associationPatch } : {}),
      reason: cancel.reason,
    });
  }
  // 已启动或已执行（含 verifying 中已收到 completed 回执但未通过复核）：
  // 不得声称未执行，保持 execution 原值并如实标记 outcome-unknown。
  return advance(state, event, {
    stage: 'result-expression',
    verification: 'skipped',
    resolution: 'outcome-unknown',
    ...(associationPatch ? { association: associationPatch } : {}),
    reason: cancel.reason,
  });
}
