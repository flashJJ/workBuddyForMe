import { vi } from 'vitest';
import type { PerformanceIntent } from '@wbfm/shared/schemas';
import { DesktopRunControlRegistry } from '../../../../services/action-tickets/run-control';
import { createTaskPerformanceOrchestrator } from '../orchestrator';
import type { TaskPerformanceFeedbackPort, TaskPerformanceHandle } from '../types';

export const GATE = {
  actionRequest: {
    runId: 'run-1',
    callId: 'call-1',
    target: { targetId: 'target-opaque-1', generation: 3 },
  },
};

export function setup() {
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
    now: () => 2000,
    generateId: () => `opaque-${++seq}`,
  });
  orchestrator.attachRunControl(runControl);
  const scope = { runId: 'run-1', runGeneration: state.runGeneration, stopEpoch: state.stopEpoch };
  return { runControl, state, intents, cancelled, port, orchestrator, scope };
}

export function beginOrThrow(h: ReturnType<typeof setup>): TaskPerformanceHandle {
  const handle = h.orchestrator.begin({ gate: GATE, scope: h.scope, hasDispatch: true });
  if (!handle) throw new Error('begin failed');
  return handle;
}
