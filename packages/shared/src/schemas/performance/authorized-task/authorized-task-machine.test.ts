import { describe, expect, it } from 'vitest';
import {
  applyPerformanceReport,
  applyTrustedEvent,
  cancelTaskPerformance,
  createTaskPerformanceState,
} from './machine';
import { resolveTaskPerformanceOutcome } from './resolve';
import { TASK_CANCEL_SOURCE_PRIORITY, type TaskPerformanceAssociation, type TaskPerformanceState } from './types';

const ASSOC: TaskPerformanceAssociation = {
  runId: 'run-1', callId: 'call-1', intentId: 'intent-1', activityId: 'activity-1',
  targetId: 'target-1', observationGeneration: 3, generation: 2, stopEpoch: 1,
};
const ID = { runId: 'run-1', callId: 'call-1', generation: 2, stopEpoch: 1 };
const APPROVED = {
  type: 'authorization', trusted: true, identity: ID, decision: 'approved',
  grantRef: 'grant-real', ticketRef: 'ticket-real',
} as const;
const COMPLETED = {
  type: 'execution-receipt', trusted: true, identity: ID, status: 'completed',
} as const;
const VERIFIED_OK = {
  type: 'verification', trusted: true, identity: ID, ok: true, readonly: true,
} as const;

function awaiting(): TaskPerformanceState {
  const step = applyPerformanceReport(createTaskPerformanceState(ASSOC), { type: 'pre-action-finished' });
  expect(step.outcome).toBe('applied');
  return step.state;
}

describe('v7.71 U5-1：授权任务反馈状态机（安全门前 mock）', () => {
  it('完整路径：预动作 → 等待授权 → 执行 → 复核 → 结果表达 → completed；不存票据/授权引用', () => {
    const initial = createTaskPerformanceState(ASSOC);
    expect(initial).toMatchObject({
      stage: 'pre-action', execution: 'not-started', authorization: 'none', resolution: 'pending',
    });
    expect(resolveTaskPerformanceOutcome(initial)).toBeNull();
    const w = awaiting();
    expect(w.stage).toBe('awaiting-authorization');
    const executing = applyTrustedEvent(w, APPROVED);
    expect(executing.outcome).toBe('applied');
    expect(executing.state).toMatchObject({
      stage: 'executing', execution: 'started', authorization: 'approved',
    });
    // P0-6/P1-2：可信事件中的审批/票据引用不得进入状态/快照（不持有明文凭证）。
    expect(JSON.stringify(executing.state)).not.toContain('grant-real');
    expect(JSON.stringify(executing.state)).not.toContain('ticket-real');
    const verifying = applyTrustedEvent(executing.state, COMPLETED);
    expect(verifying.state).toMatchObject({
      stage: 'verifying', execution: 'completed', verification: 'pending',
    });
    const expressed = applyTrustedEvent(verifying.state, VERIFIED_OK);
    expect(expressed.state).toMatchObject({
      stage: 'result-expression', verification: 'passed', resolution: 'pending',
    });
    expect(resolveTaskPerformanceOutcome(expressed.state)).toBe('completed');
    const done = applyPerformanceReport(expressed.state, { type: 'result-expressed' });
    expect(done.outcome).toBe('applied');
    expect(done.state).toMatchObject({
      stage: 'completed', execution: 'completed', verification: 'passed', resolution: 'completed',
    });
    expect(done.state.history.map((item) => item.event)).toEqual([
      'report:pre-action-finished', 'trusted:authorization:approved',
      'trusted:execution:completed', 'trusted:verification:passed', 'report:result-expressed',
    ]);
  });

  it('演出报告不能伪造 approved/grantId/ticket 或服务端字段，也不能推进授权或执行', () => {
    const base = createTaskPerformanceState(ASSOC);
    const forged = applyPerformanceReport(base, {
      type: 'pre-action-finished', approved: true, grantId: 'grant-forged', ticketId: 'ticket-forged',
    });
    expect(forged).toMatchObject({ outcome: 'rejected', reason: 'forged-trusted-fields' });
    expect(forged.state).toBe(base);
    const forgedServer = applyPerformanceReport(base, {
      type: 'pre-action-finished', trusted: true, identity: ID, decision: 'approved',
    });
    expect(forgedServer).toMatchObject({ outcome: 'rejected', reason: 'forged-trusted-fields' });

    const w = awaiting();
    expect(applyPerformanceReport(w, {
      type: 'authorization-approved', decision: 'approved', trusted: true,
    })).toMatchObject({ outcome: 'rejected', reason: 'forged-trusted-fields' });
    for (const report of [
      { type: 'executing' },
      { type: 'completed' },
      { type: 'execution-receipt', status: 'completed' },
    ]) {
      const step = applyPerformanceReport(w, report);
      expect(step).toMatchObject({ outcome: 'rejected', reason: 'untrusted-report' });
      expect(step.state).toBe(w);
    }
    expect(applyPerformanceReport(w, { type: 'result-expressed' }))
      .toMatchObject({ outcome: 'rejected', reason: 'invalid-phase' });

    expect(applyTrustedEvent(w, { type: 'authorization', decision: 'approved' }))
      .toMatchObject({ outcome: 'rejected', reason: 'untrusted-event' });
    expect(applyTrustedEvent(w, { type: 'authorization', trusted: true, decision: 'approved' }))
      .toMatchObject({ outcome: 'rejected', reason: 'invalid-identity' });
    expect(applyTrustedEvent(w, { ...APPROVED, identity: { ...ID, callId: 'call-old' } }))
      .toMatchObject({ outcome: 'rejected', reason: 'stale-identity' });
    expect(applyTrustedEvent(w, { ...APPROVED, identity: { ...ID, generation: 9 } }))
      .toMatchObject({ outcome: 'rejected', reason: 'stale-identity' });
    expect(applyTrustedEvent(w, { ...APPROVED, identity: { ...ID, stopEpoch: 0 } }))
      .toMatchObject({ outcome: 'rejected', reason: 'stale-identity' });
    expect(applyTrustedEvent(w, { type: 'grant-issued', trusted: true, identity: ID }))
      .toMatchObject({ outcome: 'rejected', reason: 'unknown-trusted-event' });
    expect(applyTrustedEvent(w, { ...APPROVED, decision: 'auto-approved' }))
      .toMatchObject({ outcome: 'rejected', reason: 'invalid-event' });
    expect(w.stage).toBe('awaiting-authorization');
  });

  it('取消诚实性：仅未执行可 cancelled；executing/verifying 取消必须 outcome-unknown', () => {
    const pre = createTaskPerformanceState(ASSOC);
    const c1 = cancelTaskPerformance(pre, {
      reason: 'user-cancel', source: 'user', runId: 'run-1', callId: 'call-1', generation: 2,
    });
    expect(c1.outcome).toBe('applied');
    expect(c1.state).toMatchObject({
      stage: 'result-expression', execution: 'not-started', resolution: 'cancelled',
      verification: 'skipped', reason: 'user-cancel',
    });
    expect(applyTrustedEvent(c1.state, APPROVED))
      .toMatchObject({ outcome: 'rejected', reason: 'invalid-phase' });
    const done1 = applyPerformanceReport(c1.state, { type: 'result-expressed' });
    expect(done1.state).toMatchObject({
      stage: 'cancelled', resolution: 'cancelled', execution: 'not-started',
    });

    expect(applyTrustedEvent(done1.state, APPROVED))
      .toMatchObject({ outcome: 'rejected', reason: 'terminal-immutable' });
    expect(applyPerformanceReport(done1.state, { type: 'result-expressed' }))
      .toMatchObject({ outcome: 'rejected', reason: 'terminal-immutable' });
    expect(cancelTaskPerformance(done1.state, { reason: 'again' }))
      .toMatchObject({ outcome: 'rejected', reason: 'terminal-immutable' });

    const w = awaiting();
    const c2 = cancelTaskPerformance(w, { reason: 'emergency', source: 'emergency-stop', stopEpoch: 2 });
    expect(c2.state.association.stopEpoch).toBe(2);
    expect(c2.state).toMatchObject({
      stage: 'result-expression', execution: 'not-started', resolution: 'cancelled',
    });
    expect(applyTrustedEvent(c2.state, APPROVED))
      .toMatchObject({ outcome: 'rejected', reason: 'stale-identity' });

    expect(cancelTaskPerformance(w, { reason: 'stale', stopEpoch: 0 }))
      .toMatchObject({ outcome: 'rejected', reason: 'stale-identity' });
    expect(cancelTaskPerformance(w, { reason: '   ' }))
      .toMatchObject({ outcome: 'rejected', reason: 'invalid-cancel' });
    expect(cancelTaskPerformance(w, { reason: 'x', source: 'bogus' as never }))
      .toMatchObject({ outcome: 'rejected', reason: 'invalid-cancel-source' });
    expect(cancelTaskPerformance(w, { reason: 'other-run', runId: 'run-2' }))
      .toMatchObject({ outcome: 'rejected', reason: 'stale-identity' });

    // 已进入执行：取消不得声称未执行；保持 execution 原值并 outcome-unknown。
    const started = applyTrustedEvent(w, APPROVED).state;
    const c3 = cancelTaskPerformance(started, { reason: 'run-cancelled', source: 'run-cancel' });
    expect(c3.state).toMatchObject({
      stage: 'result-expression', execution: 'started', verification: 'skipped',
      resolution: 'outcome-unknown',
    });
    const done3 = applyPerformanceReport(c3.state, { type: 'result-expressed' });
    expect(done3.state.stage).toBe('outcome-unknown');
    expect(done3.state.execution).toBe('started');

    // 已收到 completed 回执但仍在复核（verifying）时取消：不得落 cancelled，必须 outcome-unknown。
    const verifying = applyTrustedEvent(started, COMPLETED).state;
    const c4 = cancelTaskPerformance(verifying, { reason: 'user-cancel', source: 'user' });
    expect(c4.state).toMatchObject({
      stage: 'result-expression', execution: 'completed', verification: 'skipped',
      resolution: 'outcome-unknown',
    });
    const done4 = applyPerformanceReport(c4.state, { type: 'result-expressed' });
    expect(done4.state).toMatchObject({
      stage: 'outcome-unknown', execution: 'completed', resolution: 'outcome-unknown',
    });

    // 已完成只读复核（verification=passed）仅待结果表达时取消：按已验证结果完成，不伪装未执行。
    const expressed = applyTrustedEvent(verifying, VERIFIED_OK).state;
    const c5 = cancelTaskPerformance(expressed, { reason: 'close', source: 'close' });
    expect(c5.state).toMatchObject({
      stage: 'completed', resolution: 'completed', execution: 'completed', verification: 'passed',
    });
  });

  it('失败/未知回执不写成 completed；复核失败与不可信只读校验', () => {
    const started = applyTrustedEvent(awaiting(), APPROVED).state;
    const failed = applyTrustedEvent(started, {
      type: 'execution-receipt', trusted: true, identity: ID, status: 'failed', reason: 'boom',
    });
    expect(failed.state).toMatchObject({
      stage: 'result-expression', execution: 'failed', verification: 'skipped',
      resolution: 'failed', reason: 'boom',
    });
    expect(resolveTaskPerformanceOutcome(failed.state)).toBe('failed');
    const doneFailed = applyPerformanceReport(failed.state, { type: 'result-expressed' });
    expect(doneFailed.state).toMatchObject({ stage: 'failed', resolution: 'failed' });
    expect(applyTrustedEvent(doneFailed.state, VERIFIED_OK))
      .toMatchObject({ outcome: 'rejected', reason: 'terminal-immutable' });

    const unknown = applyTrustedEvent(started, {
      type: 'execution-receipt', trusted: true, identity: ID, status: 'outcome_unknown',
    });
    expect(unknown.state).toMatchObject({
      stage: 'result-expression', execution: 'outcome-unknown', resolution: 'outcome-unknown',
    });
    expect(applyPerformanceReport(unknown.state, { type: 'result-expressed' }).state.stage)
      .toBe('outcome-unknown');

    const verifying = applyTrustedEvent(started, COMPLETED).state;
    expect(applyTrustedEvent(verifying, {
      type: 'verification', trusted: true, identity: ID, ok: true, readonly: false,
    })).toMatchObject({ outcome: 'rejected', reason: 'verification-not-readonly' });
    const verifyFailed = applyTrustedEvent(verifying, {
      type: 'verification', trusted: true, identity: ID, ok: false, readonly: true,
    });
    expect(verifyFailed.state).toMatchObject({
      stage: 'result-expression', verification: 'failed', resolution: 'failed', execution: 'completed',
    });
    const doneVf = applyPerformanceReport(verifyFailed.state, { type: 'result-expressed' });
    expect(doneVf.state).toMatchObject({ stage: 'failed', execution: 'completed' });
  });

  it('拒绝/超时（未执行）不写成 completed；重复事件与阶段校验', () => {
    const w = awaiting();
    expect(applyPerformanceReport(w, { type: 'pre-action-finished' }))
      .toMatchObject({ outcome: 'rejected', reason: 'invalid-phase' });
    const denied = applyTrustedEvent(w, {
      type: 'authorization', trusted: true, identity: ID, decision: 'denied',
    });
    expect(denied.state).toMatchObject({
      stage: 'result-expression', authorization: 'denied', execution: 'not-started',
      resolution: 'denied', verification: 'skipped',
    });
    expect(applyPerformanceReport(denied.state, { type: 'result-expressed' }).state.stage)
      .toBe('denied');

    const expired = applyTrustedEvent(w, { type: 'expired', trusted: true, identity: ID });
    expect(expired.state).toMatchObject({
      stage: 'result-expression', execution: 'not-started', resolution: 'expired',
    });
    expect(applyPerformanceReport(expired.state, { type: 'result-expressed' }).state.stage)
      .toBe('expired');

    const started = applyTrustedEvent(w, APPROVED).state;
    expect(applyTrustedEvent(started, APPROVED))
      .toMatchObject({ outcome: 'rejected', reason: 'invalid-phase' });
    expect(applyTrustedEvent(started, { type: 'expired', trusted: true, identity: ID }))
      .toMatchObject({ outcome: 'rejected', reason: 'invalid-phase' });
    expect(applyTrustedEvent(started, {
      type: 'verification', trusted: true, identity: ID, ok: true, readonly: true,
    })).toMatchObject({ outcome: 'rejected', reason: 'invalid-phase' });
    expect(applyPerformanceReport(createTaskPerformanceState(ASSOC), null))
      .toMatchObject({ outcome: 'rejected', reason: 'invalid-report' });
    expect(applyTrustedEvent(createTaskPerformanceState(ASSOC), null))
      .toMatchObject({ outcome: 'rejected', reason: 'invalid-event' });
  });

  it('演出报告拒绝结果字段伪造；停止来源优先级为 用户/急停 > 关窗/stage-mutex > run/activity', () => {
    const base = createTaskPerformanceState(ASSOC);
    for (const report of [
      { type: 'pre-action-finished', outcome: 'completed' },
      { type: 'pre-action-finished', resolution: 'completed' },
      { type: 'pre-action-finished', verification: 'passed' },
      { type: 'result-expressed', outcome: 'completed' },
    ]) {
      expect(applyPerformanceReport(base, report))
        .toMatchObject({ outcome: 'rejected', reason: 'forged-trusted-fields' });
    }
    expect(TASK_CANCEL_SOURCE_PRIORITY['emergency-stop']).toBeGreaterThan(TASK_CANCEL_SOURCE_PRIORITY['stage-mutex']);
    expect(TASK_CANCEL_SOURCE_PRIORITY.user).toBeGreaterThan(TASK_CANCEL_SOURCE_PRIORITY.close);
    expect(TASK_CANCEL_SOURCE_PRIORITY.close).toBeGreaterThan(TASK_CANCEL_SOURCE_PRIORITY['run-cancel']);
    expect(TASK_CANCEL_SOURCE_PRIORITY['stage-mutex']).toBeGreaterThan(TASK_CANCEL_SOURCE_PRIORITY['activity-cancel']);

    // P2 清理：result-expression 非终态阶段，迟到低优先级停止不得降级覆盖高优先级取消原因。
    const firstUser = cancelTaskPerformance(awaiting(), { reason: 'user-stop', source: 'user' });
    expect(firstUser.state.stage).toBe('result-expression');
    const downgraded = cancelTaskPerformance(firstUser.state, { reason: 'late-run', source: 'run-cancel' });
    expect(downgraded).toMatchObject({ outcome: 'noop', reason: 'lower-cancel-priority' });
    expect(downgraded.state.reason).toBe('user-stop');
    const equalPriority = cancelTaskPerformance(firstUser.state, { reason: 'emergency-stop', source: 'emergency-stop' });
    expect(equalPriority.outcome).toBe('applied');
    expect(equalPriority.state).toMatchObject({
      stage: 'cancelled', resolution: 'cancelled', reason: 'emergency-stop',
    });
    // 终态仍不可变（首停定案，迟到的更高优先级停止也不回改写终态）。
    expect(cancelTaskPerformance(equalPriority.state, { reason: 'late-user', source: 'user' }))
      .toMatchObject({ outcome: 'rejected', reason: 'terminal-immutable' });
  });
});
