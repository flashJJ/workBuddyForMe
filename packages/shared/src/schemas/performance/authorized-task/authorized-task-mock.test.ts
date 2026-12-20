import { describe, expect, it } from 'vitest';
import {
  checkTaskPerformanceSubmission,
  createTaskPreActionIntent,
  createTaskResultExpressionIntent,
} from './mock';
import {
  simulateTaskPerformance,
  TASK_PERFORMANCE_MOCK_SIDE_EFFECTS,
  toTaskExecutionReceipt,
  type TaskPerformanceMockResult,
  type TaskPerformanceMockScenario,
} from './simulate';
import { createTaskPerformanceState } from './machine';
import type { TaskPerformanceAssociation, TaskPerformanceState } from './types';

const ASSOC: TaskPerformanceAssociation = {
  runId: 'run-1', callId: 'call-1', intentId: 'intent-1', activityId: 'activity-1',
  targetId: 'target-1', observationGeneration: 3, generation: 2, stopEpoch: 1,
};
const ID = { runId: 'run-1', callId: 'call-1', generation: 2, stopEpoch: 1 };
const CTX = { actorId: 'actor:pet', createdAt: 1000, ttlMs: 8000 };
const PRE = { kind: 'pre-action', channels: ['gaze'], payload: { lookAt: 'target-1' } } as const;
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

function scenario(overrides: Partial<TaskPerformanceMockScenario> = {}): TaskPerformanceMockScenario {
  return {
    association: ASSOC,
    context: CTX,
    submission: PRE,
    trustedEvents: [APPROVED, COMPLETED, VERIFIED_OK],
    ...overrides,
  };
}

function stateOf(result: TaskPerformanceMockResult): TaskPerformanceState {
  if (!result.state) throw new Error(`missing state: ${result.reason ?? 'unknown'}`);
  return result.state;
}

describe('v7.71 U5-1：授权任务反馈契约 mock（无桌面写/无票据签发）', () => {
  it('run/call/intent/target/activity 关联到预动作与结果表达 Intent，非法关联 fail-closed', () => {
    const pre = createTaskPreActionIntent(ASSOC, CTX, { lookAt: 'target-1' });
    expect(pre).toMatchObject({
      intentId: 'intent-1:pre-action', runId: 'run-1', callId: 'call-1', activityId: 'activity-1',
      targetId: 'target-1', observationGeneration: 3, generation: 2, kind: 'task.pre-action',
      channels: ['gaze', 'face'], payload: { lookAt: 'target-1', phase: 'pre-action' },
    });
    const result = createTaskResultExpressionIntent(ASSOC, CTX, 'completed');
    expect(result).toMatchObject({
      intentId: 'intent-1:result-expression', runId: 'run-1', callId: 'call-1',
      activityId: 'activity-1', targetId: 'target-1', observationGeneration: 3, generation: 2,
      kind: 'task.result-expression', channels: ['subtitle', 'face'],
      payload: { outcome: 'completed', tone: 'success' },
    });
    expect(createTaskResultExpressionIntent(ASSOC, CTX, 'bogus' as never)).toBeNull();
    for (const bad of [
      { ...ASSOC, callId: '' }, { ...ASSOC, targetId: ' ' }, { ...ASSOC, activityId: '' },
      { ...ASSOC, observationGeneration: -1 }, { ...ASSOC, generation: 1.5 }, { ...ASSOC, stopEpoch: -2 },
    ]) {
      expect(createTaskPreActionIntent(bad, CTX, {})).toBeNull();
      expect(createTaskResultExpressionIntent(bad, CTX, 'completed')).toBeNull();
    }
    expect(createTaskPreActionIntent(ASSOC, { createdAt: Number.NaN }, {})).toBeNull();
    const invalid = simulateTaskPerformance(scenario({ association: { ...ASSOC, runId: '' } }));
    expect(invalid).toMatchObject({
      ok: false, reason: 'invalid-association', state: null, intents: [], receipts: [],
      sideEffects: TASK_PERFORMANCE_MOCK_SIDE_EFFECTS,
    });
  });

  it('完整模拟：预动作 → 等待授权 → 执行 → 复核 → 结果表达 → completed，且零副作用', () => {
    const result = simulateTaskPerformance(scenario());
    expect(result.ok).toBe(true);
    expect(result.forgedFields).toEqual([]);
    expect(result.state).toMatchObject({
      stage: 'completed', execution: 'completed', authorization: 'approved',
      verification: 'passed', resolution: 'completed', grantRef: 'grant-real',
      ticketRef: 'ticket-real',
    });
    expect(result.intents.map((intent) => intent.kind))
      .toEqual(['task.pre-action', 'task.result-expression']);
    expect(result.intents[1]?.payload).toEqual({ outcome: 'completed', tone: 'success' });
    expect(result.receipts.map((receipt) => receipt.status)).toEqual(['accepted', 'completed']);
    expect(result.receipts[1]).toMatchObject({
      intentId: 'intent-1:result-expression', activityId: 'activity-1',
      requestId: 'call-1', generation: 2, status: 'completed',
    });
    expect(result.sideEffects).toEqual({
      desktopWrites: 0, inputDispatches: 0, ticketsIssued: 0, grantsIssued: 0,
    });
    // 审批/票据引用只回显在可信状态中，绝不出现在演出 Intent。
    const serialized = JSON.stringify(result.intents);
    expect(serialized).not.toContain('grant-real');
    expect(serialized).not.toContain('ticket-real');
    expect(serialized).not.toContain('grant-forged');
    expect(serialized).not.toContain('ticket-forged');
    for (const intent of result.intents) {
      expect(intent.channels).not.toContain('desktop-write');
    }
  });

  it('演出不能伪造 approved/grantId/ticket：payload/通道/伪造报告全部拒绝', () => {
    const forgedPayload = {
      kind: 'pre-action',
      payload: { approved: true, grantId: 'grant-forged', ticketId: 'ticket-forged' },
    };
    const check = checkTaskPerformanceSubmission(forgedPayload);
    expect(check).toMatchObject({ accepted: false, reason: 'forged-trusted-fields' });
    expect(check.forgedFields).toEqual(
      expect.arrayContaining(['payload.approved', 'payload.grantId', 'payload.ticketId']),
    );
    const nested = checkTaskPerformanceSubmission({
      kind: 'result-expression', payload: { meta: [{ ticketRef: 'ticket-forged' }] },
    });
    expect(nested).toMatchObject({ accepted: false, reason: 'forged-trusted-fields' });
    expect(nested.forgedFields).toEqual(['payload.meta[0].ticketRef']);
    expect(checkTaskPerformanceSubmission({ ...PRE, payload: { runId: 'run-1' } }))
      .toMatchObject({ accepted: false, reason: 'forged-trusted-fields' });
    expect(checkTaskPerformanceSubmission({ kind: 'pre-action', channels: ['desktop-write'] }))
      .toMatchObject({ accepted: false, reason: 'write-channel-forbidden' });
    expect(checkTaskPerformanceSubmission({ kind: 'pre-action', channels: ['window-bounds'] }))
      .toMatchObject({ accepted: false, reason: 'channel-not-allowed' });
    expect(checkTaskPerformanceSubmission({ kind: 'task.execute' }))
      .toMatchObject({ accepted: false, reason: 'kind-not-allowed' });
    expect(checkTaskPerformanceSubmission({ kind: 'pre-action', payload: 'raw' }))
      .toMatchObject({ accepted: false, reason: 'invalid-payload' });

    const forgedSim = simulateTaskPerformance(scenario({ submission: forgedPayload }));
    expect(forgedSim).toMatchObject({
      ok: false, reason: 'forged-trusted-fields', state: {
        stage: 'pre-action', execution: 'not-started', authorization: 'none',
      },
      intents: [], receipts: [], sideEffects: TASK_PERFORMANCE_MOCK_SIDE_EFFECTS,
    });
    expect(forgedSim.forgedFields).toHaveLength(3);

    // 直接伪造"批准/执行完成"的演出提交或提前结果表达均被拒绝。
    const wrongKind = simulateTaskPerformance(scenario({
      submission: { kind: 'result-expression', payload: { outcome: 'completed' } },
    }));
    expect(wrongKind).toMatchObject({ ok: false, reason: 'submission-kind-mismatch' });
    const fakeWrite = simulateTaskPerformance(scenario({
      submission: { kind: 'pre-action', channels: ['desktop-write'], payload: {} },
    }));
    expect(fakeWrite).toMatchObject({ ok: false, reason: 'write-channel-forbidden' });
    const noTrusted = simulateTaskPerformance(scenario({ trustedEvents: [] }));
    expect(noTrusted.ok).toBe(true);
    expect(noTrusted.state).toMatchObject({
      stage: 'awaiting-authorization', authorization: 'none', execution: 'not-started',
    });
    expect(noTrusted.intents.map((intent) => intent.kind)).toEqual(['task.pre-action']);
    expect(noTrusted.receipts.map((receipt) => receipt.status)).toEqual(['accepted']);
    const forgedTrusted = simulateTaskPerformance(scenario({
      trustedEvents: [{ ...APPROVED, trusted: false }],
    }));
    expect(forgedTrusted).toMatchObject({ ok: false, reason: 'trusted-event-rejected:untrusted-event' });
  });

  it('取消/拒绝/超时/失败/复核失败回执都不把未执行写成 completed', () => {
    const cancelled = simulateTaskPerformance(scenario({
      trustedEvents: [], cancel: { reason: 'user-cancel', source: 'user' },
    }));
    expect(cancelled.ok).toBe(true);
    expect(cancelled.state).toMatchObject({
      stage: 'cancelled', execution: 'not-started', verification: 'skipped', resolution: 'cancelled',
    });
    expect(cancelled.intents[1]?.payload).toEqual({ outcome: 'cancelled', tone: 'neutral' });
    expect(cancelled.receipts[1]).toMatchObject({ status: 'aborted', reason: 'user-cancel' });
    expect(cancelled.receipts.every((receipt) => receipt.status !== 'completed')).toBe(true);

    const cancelRunning = simulateTaskPerformance(scenario({
      trustedEvents: [APPROVED], cancel: { reason: 'run-cancelled', source: 'run-cancel' },
    }));
    expect(cancelRunning.state).toMatchObject({
      stage: 'outcome-unknown', execution: 'outcome-unknown', resolution: 'outcome-unknown',
    });
    expect(cancelRunning.intents[1]?.payload).toEqual({ outcome: 'outcome-unknown', tone: 'neutral' });
    expect(cancelRunning.receipts.map((receipt) => receipt.status)).toEqual(['accepted', 'outcome_unknown']);

    const failed = simulateTaskPerformance(scenario({
      trustedEvents: [APPROVED, {
        type: 'execution-receipt', trusted: true, identity: ID, status: 'failed', reason: 'boom',
      }],
    }));
    expect(failed.state).toMatchObject({ stage: 'failed', execution: 'failed', resolution: 'failed' });
    expect(failed.intents[1]?.payload).toEqual({ outcome: 'failed', tone: 'failure' });
    expect(failed.receipts[1]?.status).toBe('failed');

    const verifyFailed = simulateTaskPerformance(scenario({
      trustedEvents: [APPROVED, COMPLETED, {
        type: 'verification', trusted: true, identity: ID, ok: false, readonly: true,
      }],
    }));
    expect(verifyFailed.state).toMatchObject({
      stage: 'failed', execution: 'completed', verification: 'failed',
    });
    expect(verifyFailed.receipts[1]?.status).toBe('failed');
    expect(verifyFailed.receipts.every((receipt) => receipt.status !== 'completed')).toBe(true);

    const denied = simulateTaskPerformance(scenario({
      trustedEvents: [{
        type: 'authorization', trusted: true, identity: ID, decision: 'denied', reason: 'user-denied',
      }],
    }));
    expect(denied.state).toMatchObject({
      stage: 'denied', execution: 'not-started', authorization: 'denied', reason: 'user-denied',
    });
    expect(denied.receipts[1]).toMatchObject({ status: 'rejected', reason: 'user-denied' });
    expect(denied.intents[1]?.payload).toEqual({ outcome: 'denied', tone: 'failure' });

    const expired = simulateTaskPerformance(scenario({
      trustedEvents: [{ type: 'expired', trusted: true, identity: ID }],
    }));
    expect(expired.state).toMatchObject({
      stage: 'expired', execution: 'not-started', resolution: 'expired',
    });
    expect(expired.receipts[1]?.status).toBe('rejected');
    for (const item of [cancelled, cancelRunning, failed, verifyFailed, denied, expired]) {
      expect(item.sideEffects).toEqual(TASK_PERFORMANCE_MOCK_SIDE_EFFECTS);
    }
  });

  it('未结束状态与结果回执映射：进行中/已取消/拒绝均不为 completed', () => {
    const pre = createTaskPerformanceState(ASSOC);
    expect(toTaskExecutionReceipt(pre).status).toBe('accepted');
    const partial = simulateTaskPerformance(scenario({ trustedEvents: [], expressResult: false }));
    expect(partial.state).toMatchObject({ stage: 'awaiting-authorization', resolution: 'pending' });
    expect(partial.receipts[0]?.status).toBe('accepted');
    expect(partial.receipts[0]).toMatchObject({
      intentId: 'intent-1:pre-action', activityId: 'activity-1', requestId: 'call-1', generation: 2,
    });
    const verifying = simulateTaskPerformance(scenario({
      trustedEvents: [APPROVED, COMPLETED], expressResult: false,
    }));
    const verifyingState = stateOf(verifying);
    expect(verifyingState.stage).toBe('verifying');
    expect(toTaskExecutionReceipt(verifyingState).status).toBe('started');
    expect(verifying.intents).toHaveLength(1);
    expect(verifying.receipts.every((receipt) => receipt.status !== 'completed')).toBe(true);
  });
});
