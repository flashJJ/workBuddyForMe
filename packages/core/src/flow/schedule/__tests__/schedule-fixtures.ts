import {
  createDatabase,
  createWorkflowRepository,
  createWorkflowRunRepository,
  createWorkflowScheduleRepository,
} from '@wbfm/database';
import { vi } from 'vitest';
import type { CreateRunParams } from '../../run/run-service-types';
import { createFlowScheduleScheduler } from '../scheduler';

export function setup() {
  const db = createDatabase(':memory:');
  const workflows = createWorkflowRepository(db);
  const runs = createWorkflowRunRepository(db);
  const schedules = createWorkflowScheduleRepository(db);
  const wf = workflows.createWorkflow({ name: '定时流程' });
  workflows.addVersion(wf.id, {
    nodes: [
      { id: 'start', type: 'start', position: { x: 0, y: 0 }, config: {} },
      { id: 'end', type: 'end', position: { x: 100, y: 0 }, config: { output: 'DONE' } },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'end' }],
  });
  workflows.publishVersion(wf.id);
  return { workflows, runs, schedules, wf };
}

export const AT = new Date('2026-11-23T02:30:00.000Z'); // 上海 10:30

export function buildScheduler(
  options: { schedulers?: Array<{ cron: string; enabled?: boolean; timezone?: string }> } = {},
) {
  const ctx = setup();
  const createRun = vi.fn((params: CreateRunParams) => {
    const run = ctx.runs.createRun({
      workflowId: params.workflowId,
      version: 1,
      trigger: params.trigger ?? 'schedule',
      input: params.input,
    });
    return run.id;
  });
  const scheduler = createFlowScheduleScheduler({
    schedules: ctx.schedules,
    workflows: ctx.workflows,
    runs: ctx.runs,
    flowRunner: { createRun },
    now: () => AT,
    catchUpOnStart: false,
  });
  const items = options.schedulers ?? [{ cron: '*/5 * * * *' }];
  for (const item of items) {
    ctx.schedules.create({
      workflowId: ctx.wf.id,
      name: '',
      cron: item.cron,
      timezone: item.timezone ?? 'Asia/Shanghai',
      enabled: item.enabled ?? true,
      input: { topic: '资讯' },
      nextRunAt: '2026-11-23T02:29:00.000Z',
    });
  }
  return { ...ctx, scheduler, createRun };
}
