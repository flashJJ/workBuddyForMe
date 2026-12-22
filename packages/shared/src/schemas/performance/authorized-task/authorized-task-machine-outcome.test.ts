import { describe, expect, it } from 'vitest';
import {
  applyPerformanceReport,
  applyTrustedEvent,
  cancelTaskPerformance,
  createTaskPerformanceState,
} from './machine';
import { resolveTaskPerformanceOutcome } from './resolve';
import { TASK_CANCEL_SOURCE_PRIORITY } from './types';
import { APPROVED, ASSOC, COMPLETED, ID, VERIFIED_OK, awaiting } from './authorized-task-machine-fixtures';

describe('v7.71 U5-1：授权任务反馈状态机（终态与优先级）', () => {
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
