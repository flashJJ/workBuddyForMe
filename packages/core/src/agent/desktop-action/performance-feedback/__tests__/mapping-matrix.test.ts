import { describe, expect, it, vi } from 'vitest';
import {
  TASK_PERFORMANCE_OUTCOME_WIRE_MAP,
  toTaskExecutionReceipt,
  toTaskPerformanceOutcomeWire,
  type PerformanceIntent,
  type TaskPerformanceState,
} from '@wbfm/shared/schemas';
import { DesktopRunControlRegistry } from '../../../../services/action-tickets/run-control';
import { createTaskPerformanceOrchestrator } from '../orchestrator';
import { mapDesktopLifecycleToPerformancePlan } from '../mapping';
import type {
  TaskPerformanceFeedbackPort,
  TaskPerformanceRecordView,
  TaskPerformanceVerificationView,
} from '../types';

function makeHarness() {
  const runControl = new DesktopRunControlRegistry();
  const state = runControl.beginRun('run-1', { runGeneration: 1 });
  const intents: PerformanceIntent[] = [];
  const cancelled: string[] = [];
  const port: TaskPerformanceFeedbackPort = {
    emit: vi.fn((intent: PerformanceIntent) => {
      intents.push(intent);
    }),
    cancel: vi.fn((intentId: string) => {
      cancelled.push(intentId);
    }),
  };
  let seq = 0;
  const orchestrator = createTaskPerformanceOrchestrator({
    port,
    runControl,
    now: () => 1000,
    generateId: () => `opaque-${++seq}`,
  });
  orchestrator.attachRunControl(runControl);
  const gate = {
    actionRequest: {
      runId: 'run-1',
      callId: 'call-1',
      target: { targetId: 'target-1', generation: 3 },
    },
  };
  const scope = {
    runId: 'run-1',
    runGeneration: state.runGeneration,
    stopEpoch: state.stopEpoch,
  };
  return { runControl, state, intents, cancelled, port, orchestrator, gate, scope };
}

const OK_VERIFY: TaskPerformanceVerificationView = {
  status: 'matched',
  reasonCode: 'EXPECTATION_MATCHED',
};

const SUCCEEDED: TaskPerformanceRecordView = {
  outcome: 'succeeded',
  grantState: 'succeeded',
  dispatched: true,
};

function runMappingCase(
  record: TaskPerformanceRecordView,
  verification: TaskPerformanceVerificationView | null,
  options: { verifying?: boolean } = {},
): { state: TaskPerformanceState; resultIntent: PerformanceIntent | undefined; intents: PerformanceIntent[] } {
  const h = makeHarness();
  const handle = h.orchestrator.begin({ gate: h.gate, scope: h.scope, hasDispatch: true });
  if (!handle) throw new Error('begin failed');
  if (options.verifying) {
    handle.beginAttempt();
    handle.beginVerifying({ ...SUCCEEDED });
  }
  handle.complete(record, verification);
  return {
    state: handle.snapshot() as TaskPerformanceState,
    resultIntent: h.intents[1],
    intents: h.intents,
  };
}

describe('v7.71 U5-2：v7.10 结果 → U5-2 状态/结果表达完整映射（P1-5 / 门禁 14）', () => {
  it('未 dispatch：仅 cancelled 为 cancelled；denied/unavailable/failed/未知/矛盾 succeeded 均不写 completed', () => {
    const cancelled = runMappingCase(
      { outcome: 'cancelled', grantState: null, dispatched: false, guardErrorCode: 'STOP_SIGNAL' },
      null,
    );
    expect(cancelled.state).toMatchObject({
      stage: 'cancelled', execution: 'not-started', resolution: 'cancelled', verification: 'skipped',
    });
    expect(cancelled.resultIntent?.payload).toEqual({ outcome: 'cancelled', tone: 'neutral' });

    for (const outcome of ['denied', 'unavailable'] as const) {
      const denied = runMappingCase(
        { outcome, grantState: null, dispatched: false, guardErrorCode: 'desktop_write_unavailable' },
        null,
      );
      expect(denied.state).toMatchObject({
        stage: 'denied', execution: 'not-started', resolution: 'denied', authorization: 'denied',
      });
      expect(denied.resultIntent?.payload).toEqual({ outcome: 'denied', tone: 'failure' });
    }

    const failed = runMappingCase(
      { outcome: 'failed', grantState: null, dispatched: false, guardErrorCode: 'desktop_dispatch_blocked' },
      null,
    );
    expect(failed.state).toMatchObject({
      stage: 'failed', execution: 'failed', resolution: 'failed', verification: 'skipped',
    });
    expect(failed.resultIntent?.payload).toEqual({ outcome: 'failed', tone: 'failure' });
    expect(failed.state.reason).toBe('desktop_dispatch_blocked');

    const unknown = runMappingCase(
      { outcome: 'outcome_unknown', grantState: null, dispatched: false },
      null,
    );
    expect(unknown.state).toMatchObject({ stage: 'outcome-unknown', resolution: 'outcome-unknown' });
    expect(unknown.resultIntent?.payload).toEqual({ outcome: 'outcome-unknown', tone: 'neutral' });

    const contradictory = runMappingCase(
      { outcome: 'succeeded', grantState: null, dispatched: false },
      OK_VERIFY,
    );
    expect(contradictory.state.stage).toBe('outcome-unknown');
    expect(contradictory.resultIntent?.payload).toEqual({ outcome: 'outcome-unknown', tone: 'neutral' });
  });

  it('已 dispatch：仅 succeeded+grantState succeeded+matched 为 completed；其余如实 failed/outcome-unknown', () => {
    const completed = runMappingCase(SUCCEEDED, OK_VERIFY);
    expect(completed.state).toMatchObject({
      stage: 'completed', execution: 'completed', verification: 'passed', resolution: 'completed',
    });
    expect(completed.resultIntent).toMatchObject({
      kind: 'task.result-expression',
      channels: ['subtitle', 'face'],
      payload: { outcome: 'completed', tone: 'success' },
    });

    const mismatch = runMappingCase(
      { ...SUCCEEDED, outcome: 'failed' },
      { status: 'mismatch', reasonCode: 'WINDOW_TITLE_MISMATCH' },
    );
    expect(mismatch.state).toMatchObject({
      stage: 'failed', execution: 'completed', verification: 'failed', resolution: 'failed',
    });
    expect(mismatch.state.reason).toBe('WINDOW_TITLE_MISMATCH');
    expect(mismatch.resultIntent?.payload).toEqual({ outcome: 'failed', tone: 'failure' });

    const noVerifier = runMappingCase(SUCCEEDED, null);
    expect(noVerifier.state).toMatchObject({
      stage: 'outcome-unknown', execution: 'outcome-unknown', resolution: 'outcome-unknown',
    });
    expect(noVerifier.resultIntent?.payload).toEqual({ outcome: 'outcome-unknown', tone: 'neutral' });

    for (const status of ['timeout', 'unknown'] as const) {
      const timedOut = runMappingCase(SUCCEEDED, { status, reasonCode: 'VERIFY_TIMEOUT' });
      expect(timedOut.state.stage).toBe('outcome-unknown');
      expect(timedOut.resultIntent?.payload).toEqual({ outcome: 'outcome-unknown', tone: 'neutral' });
    }

    // P0-4：grantState 不是 succeeded 时即使 record succeeded + matched 也不得 completed。
    const badGrant = runMappingCase({ ...SUCCEEDED, grantState: 'failed' }, OK_VERIFY);
    expect(badGrant.state.stage).toBe('outcome-unknown');
    expect(badGrant.resultIntent?.payload).toEqual({ outcome: 'outcome-unknown', tone: 'neutral' });

    const dispatchedUnknown = runMappingCase(
      { ...SUCCEEDED, outcome: 'outcome_unknown', grantState: 'outcome_unknown' },
      { status: 'timeout', reasonCode: 'VERIFY_TIMEOUT' },
    );
    expect(dispatchedUnknown.state.stage).toBe('outcome-unknown');

    const dispatchFailed = runMappingCase(
      { ...SUCCEEDED, outcome: 'failed', grantState: 'failed' },
      null,
    );
    expect(dispatchFailed.state).toMatchObject({
      stage: 'failed', execution: 'failed', resolution: 'failed',
    });

    for (const outcome of ['cancelled', 'denied', 'unavailable'] as const) {
      const contradictory = runMappingCase({ ...SUCCEEDED, outcome }, OK_VERIFY);
      expect(contradictory.state.stage).toBe('outcome-unknown');
      expect(contradictory.resultIntent?.payload).toEqual({ outcome: 'outcome-unknown', tone: 'neutral' });
    }
  });

  it('verifying 阶段收尾：matched→completed、mismatch→failed(保留 execution completed)、缺失/未知→outcome-unknown', () => {
    const matched = runMappingCase(SUCCEEDED, OK_VERIFY, { verifying: true });
    expect(matched.state).toMatchObject({
      stage: 'completed', execution: 'completed', verification: 'passed', resolution: 'completed',
    });
    const mismatch = runMappingCase(
      { ...SUCCEEDED, outcome: 'failed' },
      { status: 'mismatch', reasonCode: 'WEB_TEXT_MISMATCH' },
      { verifying: true },
    );
    expect(mismatch.state).toMatchObject({
      stage: 'failed', execution: 'completed', verification: 'failed', resolution: 'failed',
    });
    for (const verification of [
      null,
      { status: 'timeout', reasonCode: 'VERIFY_TIMEOUT' } as const,
      { status: 'unknown', reasonCode: 'VERIFIER_ERROR' } as const,
    ]) {
      const unresolved = runMappingCase(
        { ...SUCCEEDED, outcome: 'outcome_unknown' },
        verification,
        { verifying: true },
      );
      expect(unresolved.state).toMatchObject({
        stage: 'outcome-unknown', execution: 'completed', verification: 'skipped',
        resolution: 'outcome-unknown',
      });
      expect(unresolved.resultIntent?.payload).toEqual({ outcome: 'outcome-unknown', tone: 'neutral' });
    }
  });

  it('P0-4：result-expression 发送/渲染失败不改写执行事实，不自动重试', () => {
    const runControl = new DesktopRunControlRegistry();
    const state = runControl.beginRun('run-1');
    const emits: PerformanceIntent[] = [];
    const port: TaskPerformanceFeedbackPort = {
      emit: vi.fn(async (intent: PerformanceIntent) => {
        emits.push(intent);
        if (intent.kind === 'task.result-expression') throw new Error('pet channel offline');
      }),
    };
    const orchestrator = createTaskPerformanceOrchestrator({ port, runControl, now: () => 1 });
    const handle = orchestrator.begin({
      gate: { actionRequest: { runId: 'run-1', callId: 'c1', target: { targetId: 't1', generation: 1 } } },
      scope: { runId: 'run-1', runGeneration: state.runGeneration, stopEpoch: state.stopEpoch },
      hasDispatch: true,
    });
    if (!handle) throw new Error('begin failed');
    handle.complete(SUCCEEDED, OK_VERIFY);
    expect(emits.map((intent) => intent.kind)).toEqual(['task.pre-action', 'task.result-expression']);
    expect(handle.snapshot()).toMatchObject({
      stage: 'completed', execution: 'completed', verification: 'passed', resolution: 'completed',
    });
    expect(port.emit).toHaveBeenCalledTimes(2);
  });

  it('P2-1 命名映射与统一回执表：outcome-unknown ↔ outcome_unknown；终态回执不伪造 completed', () => {
    expect(TASK_PERFORMANCE_OUTCOME_WIRE_MAP).toEqual({
      completed: 'completed', cancelled: 'cancelled', denied: 'denied', expired: 'expired',
      failed: 'failed', 'outcome-unknown': 'outcome_unknown',
    });
    expect(toTaskPerformanceOutcomeWire('outcome-unknown')).toBe('outcome_unknown');
    expect(toTaskPerformanceOutcomeWire('completed')).toBe('completed');
    const terminalStates: Array<[TaskPerformanceState['stage'], string]> = [
      ['completed', 'completed'],
      ['cancelled', 'aborted'],
      ['denied', 'rejected'],
      ['expired', 'rejected'],
      ['failed', 'failed'],
      ['outcome-unknown', 'outcome_unknown'],
    ];
    for (const [stage, receiptStatus] of terminalStates) {
      const state: TaskPerformanceState = {
        association: {
          runId: 'run-1', callId: 'call-1', intentId: 'intent-1', activityId: 'activity-1',
          targetId: 'target-1', observationGeneration: 1, generation: 1, stopEpoch: 1,
        },
        stage: stage as TaskPerformanceState['stage'],
        execution: 'not-started',
        authorization: 'none',
        verification: 'skipped',
        resolution: stage === 'completed' ? 'completed' : (stage as TaskPerformanceState['resolution']),
        history: [],
      };
      const receipt = toTaskExecutionReceipt(state);
      expect(receipt.status).toBe(receiptStatus);
      expect(receipt.requestId).toBe('call-1');
      if (stage !== 'completed') expect(receipt.status).not.toBe('completed');
    }
  });

  it('映射纯函数只返回事件计划/取消，不含凭证或写通道', () => {
    const plan = mapDesktopLifecycleToPerformancePlan({ record: SUCCEEDED, verification: OK_VERIFY });
    expect(plan).toEqual({
      kind: 'events',
      events: [
        { type: 'authorization', decision: 'approved' },
        { type: 'execution-receipt', status: 'completed' },
        { type: 'verification', ok: true, readonly: true },
      ],
    });
    const text = JSON.stringify(plan);
    for (const forbidden of ['ticket', 'grantId', 'desktop-write', 'window-bounds', 'approved: true']) {
      expect(text).not.toContain(forbidden);
    }
  });
});
