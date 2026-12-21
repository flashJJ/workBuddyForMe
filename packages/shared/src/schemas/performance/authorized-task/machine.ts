/**
 * v7.71 U5-1：授权任务角色反馈的纯状态机 mock（安全门前）。
 * 演出侧只能上报 pre-action-finished / result-expressed；授权、执行回执、只读复核与过期
 * 只能由独立的可信事件入口推进。本模块不接桌面写路由、input handler，也不签发票据。
 */
import { findTrustedFieldPath } from '../../agent/desktop-action-json';
import {
  TASK_CANCEL_SOURCES, TASK_CANCEL_SOURCE_PRIORITY, TASK_PERFORMANCE_FORGERY_FIELDS,
  TASK_PERFORMANCE_MAX_HISTORY, identityFromAssociation, isTaskPerformanceTerminal,
  lastTaskCancelSource, validTrustedIdentity, type TaskPerformanceAssociation,
  type TaskPerformanceCancel, type TaskPerformanceIdentity, type TaskPerformanceStage,
  type TaskPerformanceState, type TaskPerformanceStepResult, type TaskPerformanceTrustedEvent,
} from './types';

const FORBIDDEN_EVENT_FIELDS: ReadonlySet<string> = new Set<string>(TASK_PERFORMANCE_FORGERY_FIELDS);

function reject(state: TaskPerformanceState, reason: string): TaskPerformanceStepResult {
  return { state, outcome: 'rejected', reason };
}

type StatePatch = Partial<Omit<TaskPerformanceState, 'history' | 'association' | 'stage'>> & {
  stage: TaskPerformanceStage;
  association?: TaskPerformanceAssociation;
};

function advance(state: TaskPerformanceState, event: string, patch: StatePatch): TaskPerformanceStepResult {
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

export function createTaskPerformanceState(association: TaskPerformanceAssociation): TaskPerformanceState {
  return {
    association: { ...association },
    stage: 'pre-action',
    execution: 'not-started',
    authorization: 'none',
    verification: 'pending',
    resolution: 'pending',
    history: [],
  };
}

/**
 * 演出侧上报入口（不可信）：只接受预动作完成与结果表达完成两种报告；
 * payload 中出现任何可信字段即视为伪造并拒绝，绝不推进授权/执行。
 */
export function applyPerformanceReport(
  state: TaskPerformanceState,
  report: unknown,
): TaskPerformanceStepResult {
  if (isTaskPerformanceTerminal(state.stage)) return reject(state, 'terminal-immutable');
  if (!report || typeof report !== 'object' || Array.isArray(report)) return reject(state, 'invalid-report');
  if (findTrustedFieldPath(report, FORBIDDEN_EVENT_FIELDS) !== null) return reject(state, 'forged-trusted-fields');
  const recordReport = report as Record<string, unknown>;
  const type = recordReport.type;
  if (type !== 'pre-action-finished' && type !== 'result-expressed') return reject(state, 'untrusted-report');
  if (Object.keys(recordReport).some((key) => key !== 'type')) return reject(state, 'forged-trusted-fields');
  if (type === 'pre-action-finished') {
    if (state.stage !== 'pre-action') return reject(state, 'invalid-phase');
    return advance(state, 'report:pre-action-finished', { stage: 'awaiting-authorization' });
  }
  if (type === 'result-expressed') {
    if (state.stage !== 'result-expression') return reject(state, 'invalid-phase');
    if (state.resolution !== 'pending') {
      return advance(state, 'report:result-expressed', {
        stage: state.resolution,
        resolution: state.resolution,
      });
    }
    if (state.execution === 'completed' && state.verification === 'passed') {
      return advance(state, 'report:result-expressed', { stage: 'completed', resolution: 'completed' });
    }
    return advance(state, 'report:result-expressed', {
      stage: 'failed',
      resolution: 'failed',
      reason: 'verification-not-passed',
    });
  }
  return reject(state, 'untrusted-report');
}

/**
 * 可信事件入口：模拟 v7.10 授权/执行/只读复核/超时结果。
 * 事件必须携带 trusted:true 且身份与当前关联完全一致；演出侧无法通过此入口伪造状态。
 */
export function applyTrustedEvent(
  state: TaskPerformanceState,
  event: unknown,
): TaskPerformanceStepResult {
  if (isTaskPerformanceTerminal(state.stage)) return reject(state, 'terminal-immutable');
  if (!event || typeof event !== 'object' || Array.isArray(event)) return reject(state, 'invalid-event');
  const record = event as Record<string, unknown>;
  if (record.trusted !== true) return reject(state, 'untrusted-event');
  const type = record.type;
  if (type !== 'authorization' && type !== 'execution-receipt' &&
      type !== 'verification' && type !== 'expired') {
    return reject(state, 'unknown-trusted-event');
  }
  if (!validTrustedIdentity(record.identity)) return reject(state, 'invalid-identity');
  const identity: TaskPerformanceIdentity = record.identity;
  const expected = identityFromAssociation(state.association);
  if (identity.runId !== expected.runId || identity.callId !== expected.callId ||
      identity.generation !== expected.generation || identity.stopEpoch !== expected.stopEpoch) {
    return reject(state, 'stale-identity');
  }
  const trusted = event as TaskPerformanceTrustedEvent;

  switch (trusted.type) {
    case 'authorization': {
      if (trusted.decision !== 'approved' && trusted.decision !== 'denied') {
        return reject(state, 'invalid-event');
      }
      if (state.stage !== 'awaiting-authorization') return reject(state, 'invalid-phase');
      if (trusted.decision === 'denied') {
        return advance(state, 'trusted:authorization:denied', {
          stage: 'result-expression',
          authorization: 'denied',
          execution: 'not-started',
          verification: 'skipped',
          resolution: 'denied',
          reason: trusted.reason ?? 'authorization-denied',
        });
      }
      return advance(state, 'trusted:authorization:approved', {
        stage: 'executing',
        authorization: 'approved',
        execution: 'started',
      });
    }
    case 'execution-receipt': {
      if (state.stage !== 'executing' || state.authorization !== 'approved' ||
          state.execution !== 'started') {
        return reject(state, 'invalid-phase');
      }
      if (trusted.status === 'completed') {
        return advance(state, 'trusted:execution:completed', {
          stage: 'verifying',
          execution: 'completed',
          verification: 'pending',
        });
      }
      if (trusted.status === 'failed') {
        return advance(state, 'trusted:execution:failed', {
          stage: 'result-expression',
          execution: 'failed',
          verification: 'skipped',
          resolution: 'failed',
          reason: trusted.reason ?? 'execution-failed',
        });
      }
      if (trusted.status === 'cancelled') {
        return advance(state, 'trusted:execution:cancelled', {
          stage: 'result-expression',
          execution: 'cancelled',
          verification: 'skipped',
          resolution: 'cancelled',
          reason: trusted.reason ?? 'execution-cancelled',
        });
      }
      if (trusted.status === 'outcome_unknown') {
        return advance(state, 'trusted:execution:outcome-unknown', {
          stage: 'result-expression',
          execution: 'outcome-unknown',
          verification: 'skipped',
          resolution: 'outcome-unknown',
          reason: trusted.reason ?? 'execution-outcome-unknown',
        });
      }
      return reject(state, 'invalid-event');
    }
    case 'verification': {
      if (state.stage !== 'verifying') return reject(state, 'invalid-phase');
      if (trusted.readonly !== true) return reject(state, 'verification-not-readonly');
      if (trusted.unresolved === true) return advance(state, 'trusted:verification:unresolved', { stage: 'result-expression', verification: 'skipped', resolution: 'outcome-unknown', reason: trusted.reason ?? 'verification-unresolved' });
      if (typeof trusted.ok !== 'boolean') return reject(state, 'invalid-event');
      if (trusted.ok) {
        return advance(state, 'trusted:verification:passed', {
          stage: 'result-expression',
          verification: 'passed',
          resolution: 'pending',
        });
      }
      return advance(state, 'trusted:verification:failed', {
        stage: 'result-expression',
        verification: 'failed',
        resolution: 'failed',
        reason: trusted.reason ?? 'verification-failed',
      });
    }
    case 'expired': {
      if (state.stage !== 'pre-action' && state.stage !== 'awaiting-authorization') {
        return reject(state, 'invalid-phase');
      }
      return advance(state, 'trusted:expired', {
        stage: 'result-expression',
        execution: 'not-started',
        verification: 'skipped',
        resolution: 'expired',
        reason: trusted.reason ?? 'authorization-expired',
      });
    }
  }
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
