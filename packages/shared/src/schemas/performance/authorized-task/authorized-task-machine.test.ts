import { describe, expect, it } from 'vitest';
import {
  applyPerformanceReport,
  applyTrustedEvent,
  cancelTaskPerformance,
  createTaskPerformanceState,
} from './machine';
import type { TaskPerformanceAssociation, TaskPerformanceState } from './types';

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
  it('完整路径：预动作 → 等待授权 → 执行 → 复核 → 结果表达 → completed', () => {
    const initial = createTaskPerformanceState(ASSOC);
    expect(initial).toMatchObject({
      stage: 'pre-action', execution: 'not-started', authorization: 'none', resolution: 'pending',
    });
    const w = awaiting();
    expect(w.stage).toBe('awaiting-authorization');
    const executing = applyTrustedEvent(w, APPROVED);
    expect(executing.outcome).toBe('applied');
    expect(executing.state).toMatchObject({
      stage: 'executing', execution: 'started', authorization: 'approved',
      grantRef: 'grant-real', ticketRef: 'ticket-real',
    });
    const verifying = applyTrustedEvent(executing.state, COMPLETED);
    expect(verifying.state).toMatchObject({
      stage: 'verifying', execution: 'completed', verification: 'pending',
    });
    const expressed = applyTrustedEvent(verifying.state, VERIFIED_OK);
    expect(expressed.state).toMatchObject({
      stage: 'result-expression', verification: 'passed', resolution: 'pending',
    });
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

  it('演出报告不能伪造 approved/grantId/ticket，也不能推进授权或执行', () => {
    const base = createTaskPerformanceState(ASSOC);
    const forged = applyPerformanceReport(base, {
      type: 'pre-action-finished', approved: true, grantId: 'grant-forged', ticketId: 'ticket-forged',
    });
    expect(forged).toMatchObject({ outcome: 'rejected', reason: 'forged-trusted-fields' });
    expect(forged.state).toBe(base);

    const w = awaiting();
    for (const report of [
      { type: 'authorization-approved', decision: 'approved', trusted: true },
      { type: 'executing' },
      { type: 'completed' },
      { type: 'execution-receipt', status: 'completed', trusted: true },
    ]) {
      const step = applyPerformanceReport(w, report);
      expect(step).toMatchObject({ outcome: 'rejected', reason: 'untrusted-report' });
      expect(step.state).toBe(w);
    }
    expect(applyPerformanceReport(w, { type: 'result-expressed' }))
      .toMatchObject({ outcome: 'rejected', reason: 'invalid-phase' });

    // 不可信事件/缺失身份/旧 call 一律拒绝，状态停留在等待授权，不会进入 executing。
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

  it('取消：未执行保持 not-started；已执行只能如实标记 outcome-unknown，绝不写成 completed', () => {
    const pre = createTaskPerformanceState(ASSOC);
    const c1 = cancelTaskPerformance(pre, {
      reason: 'user-cancel', source: 'user', runId: 'run-1', callId: 'call-1', generation: 2,
    });
    expect(c1.outcome).toBe('applied');
    expect(c1.state).toMatchObject({
      stage: 'result-expression', execution: 'not-started', resolution: 'cancelled',
      verification: 'skipped', reason: 'user-cancel',
    });
    // 取消后迟到的可信批准不能复活执行。
    expect(applyTrustedEvent(c1.state, APPROVED))
      .toMatchObject({ outcome: 'rejected', reason: 'invalid-phase' });
    const done1 = applyPerformanceReport(c1.state, { type: 'result-expressed' });
    expect(done1.state).toMatchObject({
      stage: 'cancelled', resolution: 'cancelled', execution: 'not-started',
    });

    // 终态不可变：迟到事件/报告/再次取消都不能改写。
    expect(applyTrustedEvent(done1.state, APPROVED))
      .toMatchObject({ outcome: 'rejected', reason: 'terminal-immutable' });
    expect(applyPerformanceReport(done1.state, { type: 'result-expressed' }))
      .toMatchObject({ outcome: 'rejected', reason: 'terminal-immutable' });
    expect(cancelTaskPerformance(done1.state, { reason: 'again' }))
      .toMatchObject({ outcome: 'rejected', reason: 'terminal-immutable' });

    // 等待授权阶段急停升 stopEpoch：未执行 cancelled，旧 epoch 事件失效。
    const w = awaiting();
    const c2 = cancelTaskPerformance(w, { reason: 'emergency', source: 'emergency-stop', stopEpoch: 2 });
    expect(c2.state.association.stopEpoch).toBe(2);
    expect(c2.state).toMatchObject({
      stage: 'result-expression', execution: 'not-started', resolution: 'cancelled',
    });
    expect(applyTrustedEvent(c2.state, APPROVED))
      .toMatchObject({ outcome: 'rejected', reason: 'stale-identity' });

    // 旧 stopEpoch 取消/空原因被拒绝。
    expect(cancelTaskPerformance(w, { reason: 'stale', stopEpoch: 0 }))
      .toMatchObject({ outcome: 'rejected', reason: 'stale-identity' });
    expect(cancelTaskPerformance(w, { reason: '   ' }))
      .toMatchObject({ outcome: 'rejected', reason: 'invalid-cancel' });
    expect(cancelTaskPerformance(w, { reason: 'other-run', runId: 'run-2' }))
      .toMatchObject({ outcome: 'rejected', reason: 'stale-identity' });

    // 已进入执行：取消只能标记 outcome-unknown。
    const started = applyTrustedEvent(w, APPROVED).state;
    const c3 = cancelTaskPerformance(started, { reason: 'run-cancelled', source: 'run-cancel' });
    expect(c3.state).toMatchObject({
      stage: 'result-expression', execution: 'outcome-unknown', resolution: 'outcome-unknown',
    });
    const done3 = applyPerformanceReport(c3.state, { type: 'result-expressed' });
    expect(done3.state.stage).toBe('outcome-unknown');
    expect(done3.state.execution).toBe('outcome-unknown');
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

    // 执行 completed 但只读复核失败：execution 保持 completed，终态必须是 failed。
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
});
