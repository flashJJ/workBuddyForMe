import { describe, expect, it } from 'vitest';
import { DesktopRunControlRegistry } from '../../../../services/action-tickets/run-control';
import { createTaskPerformanceOrchestrator } from '../orchestrator';
import type { PerformanceIntent } from '@wbfm/shared/schemas';
import type { TaskPerformanceRecordView, TaskPerformanceVerificationView } from '../types';

const GATE = {
  actionRequest: { runId: 'run-1', callId: 'call-1', target: { targetId: 'target-1', generation: 1 } },
};

/** 门禁 14：record.outcome × grantState × dispatched × verification 全组合不变量 */
describe('v7.71 U5-2：结果映射全笛卡尔积不变量（门禁 14）', () => {
  it('仅 succeeded+grantState succeeded+matched 可 completed；已发出永不 cancelled；mismatch 保留执行完成', () => {
    const outcomes: TaskPerformanceRecordView['outcome'][] = [
      'succeeded', 'failed', 'outcome_unknown', 'denied', 'unavailable', 'cancelled',
    ];
    const grantStates = [null, 'prepared', 'denied', 'failed', 'cancelled', 'dispatched', 'succeeded', 'outcome_unknown'];
    const verifications: Array<TaskPerformanceVerificationView | null> = [
      null,
      { status: 'matched', reasonCode: 'MATCHED' },
      { status: 'mismatch', reasonCode: 'MISMATCH' },
      { status: 'timeout', reasonCode: 'TIMEOUT' },
      { status: 'unknown', reasonCode: 'UNKNOWN' },
    ];
    let cases = 0;
    for (const outcome of outcomes) {
      for (const grantState of grantStates) {
        for (const dispatched of [false, true]) {
          for (const verification of verifications) {
            cases += 1;
            const runControl = new DesktopRunControlRegistry();
            const state = runControl.beginRun('run-1');
            const intents: PerformanceIntent[] = [];
            const orchestrator = createTaskPerformanceOrchestrator({
              port: { emit: (intent) => { intents.push(intent); } },
              runControl,
              now: () => 1,
            });
            const handle = orchestrator.begin({
              gate: GATE,
              scope: { runId: 'run-1', runGeneration: state.runGeneration, stopEpoch: state.stopEpoch },
              hasDispatch: true,
            });
            if (!handle) throw new Error('begin failed');
            const record: TaskPerformanceRecordView = {
              outcome, grantState, dispatched, ...(dispatched ? {} : { guardErrorCode: 'GUARD_DENIED' }),
            };
            handle.complete(record, verification);
            const snapshot = handle.snapshot();
            if (!snapshot) throw new Error('snapshot failed');
            const resultPayload = intents[1]?.payload as { outcome?: string } | undefined;
            const isCompleted = snapshot.stage === 'completed';
            if (isCompleted) {
              expect(record.dispatched).toBe(true);
              expect(record.outcome).toBe('succeeded');
              expect(record.grantState).toBe('succeeded');
              expect(verification?.status).toBe('matched');
              expect(resultPayload?.outcome).toBe('completed');
            }
            if (
              record.dispatched &&
              record.outcome === 'succeeded' &&
              record.grantState === 'succeeded' &&
              verification?.status === 'matched'
            ) {
              expect(isCompleted).toBe(true);
            }
            if (record.dispatched && record.outcome === 'cancelled') {
              expect(snapshot.stage).not.toBe('cancelled');
            }
            if (!record.dispatched && record.outcome === 'cancelled') {
              expect(snapshot.stage).toBe('cancelled');
            }
            if (
              record.dispatched &&
              verification?.status === 'mismatch' &&
              (record.outcome === 'succeeded' || record.outcome === 'failed')
            ) {
              expect(snapshot.stage).toBe('failed');
              expect(snapshot.execution).toBe('completed');
              expect(snapshot.verification).toBe('failed');
            }
            if (record.dispatched && record.outcome === 'outcome_unknown') {
              expect(snapshot.stage).toBe('outcome-unknown');
            }
            if (record.dispatched && record.outcome === 'succeeded' && verification === null) {
              expect(isCompleted).toBe(false);
              expect(snapshot.stage).toBe('outcome-unknown');
            }
            for (const intent of intents) {
              expect(intent.channels).not.toContain('desktop-write');
            }
          }
        }
      }
    }
    expect(cases).toBe(6 * 8 * 2 * 5);
  });
});
