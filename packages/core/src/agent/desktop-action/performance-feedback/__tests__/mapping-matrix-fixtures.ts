import { vi } from 'vitest';
import type { PerformanceIntent, TaskPerformanceState } from '@wbfm/shared/schemas';
import { DesktopRunControlRegistry } from '../../../../services/action-tickets/run-control';
import { createTaskPerformanceOrchestrator } from '../orchestrator';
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

export const OK_VERIFY: TaskPerformanceVerificationView = {
  status: 'matched',
  reasonCode: 'EXPECTATION_MATCHED',
};

export const SUCCEEDED: TaskPerformanceRecordView = {
  outcome: 'succeeded',
  grantState: 'succeeded',
  dispatched: true,
};

export function runMappingCase(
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
