import { vi } from 'vitest';
import type { PerformanceIntent } from '@wbfm/shared/schemas';
import type { ServiceDeps } from '../../../../services/base/deps';
import { DesktopRunControlRegistry } from '../../../../services/action-tickets/run-control';
import { createTaskPerformanceOrchestrator } from '../orchestrator';
import type { TaskPerformanceFeedbackPort } from '../types';
import { makeDesktopRuntime, makeGateMeta, makeTool, makeToolCtx, NOW } from '../../__tests__/fixtures';

export interface AuditRecord {
  kind: string;
  reasonCode?: string;
  outcome?: string;
}

export function makeDeps() {
  const audits: AuditRecord[] = [];
  const deps = {
    audit: {
      safeAppend: (event: AuditRecord) => {
        audits.push(event);
        return true;
      },
    },
  } as unknown as ServiceDeps;
  return { deps, audits };
}

export function setupPerformance() {
  const runControl = new DesktopRunControlRegistry();
  const state = runControl.beginRun('run-1', { runGeneration: 1 });
  const intents: PerformanceIntent[] = [];
  const cancelledIds: string[] = [];
  const order: string[] = [];
  const port: TaskPerformanceFeedbackPort = {
    emit: vi.fn((intent: PerformanceIntent) => {
      intents.push(intent);
      order.push(`intent:${intent.kind}`);
    }),
    cancel: vi.fn((intentId: string) => {
      cancelledIds.push(intentId);
    }),
  };
  let seq = 0;
  const orchestrator = createTaskPerformanceOrchestrator({
    port,
    runControl,
    now: () => NOW,
    generateId: () => `opaque-${++seq}`,
  });
  orchestrator.attachRunControl(runControl);
  return { runControl, state, intents, cancelledIds, order, port, orchestrator };
}

export function baseInput(
  runtime: ReturnType<typeof makeDesktopRuntime>['runtime'],
  deps: ServiceDeps,
  overrides: Record<string, unknown> = {},
) {
  return {
    deps,
    entry: 'task_loop' as const,
    tool: makeTool('mouse_click'),
    rawArgs: { x: 5, y: 6 },
    toolCtx: makeToolCtx(),
    gate: makeGateMeta('mouse_click', { x: 5, y: 6 }),
    scope: { runId: 'run-1', runGeneration: 1, stopEpoch: 1, source: 'task_loop' },
    runtime,
    remainingSteps: 5,
    recoveryUsed: false,
    now: () => NOW,
    ...overrides,
  };
}

export function wirePerf(
  fixture: ReturnType<typeof makeDesktopRuntime>,
  perf: ReturnType<typeof setupPerformance>,
) {
  fixture.runtime.performance = perf.orchestrator;
  return fixture.runtime;
}
