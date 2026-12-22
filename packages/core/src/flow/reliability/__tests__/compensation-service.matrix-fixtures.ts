import { vi } from 'vitest';
import {
  createDatabase,
  createFlowRunCompensationRepository,
  createWorkflowRepository,
  createWorkflowRunRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import type { FlowTrigger } from '@wbfm/shared/types';
import type { AuditService } from '../../../governance/audit';
import type { FlowRunReplayService } from '../run-replay-service';
import { createFlowCompensationService } from '../compensation-service';

export const T0 = new Date('2026-11-24T00:00:00.000Z');

function createClock() {
  let current = new Date(T0);
  return {
    now: () => new Date(current),
    advance(ms: number) {
      current = new Date(current.getTime() + ms);
    },
  };
}

type Runs = ReturnType<typeof createWorkflowRunRepository>;
type GetRun = Runs['getRun'];

interface HarnessOptions {
  /** 模拟记录在库但读取不到（例如已被外部删除）的 run */
  getRunOverride?: (id: string, base: Runs) => ReturnType<GetRun>;
}

export function createHarness(options: HarnessOptions = {}) {
  const db: DatabaseInstance = createDatabase(':memory:');
  const workflows = createWorkflowRepository(db);
  const runs = createWorkflowRunRepository(db);
  const compensations = createFlowRunCompensationRepository(db);
  const wf = workflows.createWorkflow({ name: '矩阵' });
  const clock = createClock();
  const audit = { safeAppend: vi.fn(() => null) } as unknown as AuditService;
  const replayOne = vi.fn((input: Parameters<FlowRunReplayService['replayOne']>[0]) => {
    const run = runs.createRun({
      workflowId: wf.id,
      version: 1,
      trigger: input.trigger ?? 'manual',
    });
    return { runId: run.id, parentRunId: 'parent' };
  });
  const replay: FlowRunReplayService = { replayOne, replayBatch: vi.fn() };

  let runsForService: Runs = runs;
  if (options.getRunOverride) {
    runsForService = Object.create(runs) as Runs;
    runsForService.getRun = (id) => options.getRunOverride!(id, runs);
  }
  const service = createFlowCompensationService({
    runs: runsForService,
    compensations,
    workflows,
    replay,
    audit,
    now: clock.now,
  });
  return { workflows, runs, compensations, wf, clock, audit, replay, replayOne, service };
}

export function failRun(runs: Runs, wfId: string, code = 'network', trigger: FlowTrigger = 'schedule') {
  const run = runs.createRun({ workflowId: wfId, version: 1, trigger });
  runs.finishRun(run.id, 'failed', { error: { code, message: code } });
  return runs.getRun(run.id)!;
}
