import { describe, expect, it } from 'vitest';
import type { WorkSignal } from '@wbfm/shared';
import { deriveWorkOverview } from './use-work-overview';

function signal(id: string, outcome: WorkSignal['outcome']): WorkSignal {
  return {
    key: `task:${id}`,
    source: 'task',
    runId: id,
    title: `任务 ${id}`,
    outcome,
    attention: 'none',
    activity: 'thinking',
    stepLabel: null,
    completedSteps: 0,
    totalSteps: null,
    startedAt: '2027-01-02T00:00:00.000Z',
    updatedAt: '2027-01-02T00:00:00.000Z',
    endedAt: null,
    errorReason: null,
    deepLink: `/tasks?run=${id}`,
  };
}

describe('deriveWorkOverview（工作台运行态聚合）', () => {
  it('queued / running / waiting 计入运行中；succeeded / failed / cancelled 等终态不计', () => {
    const overview = deriveWorkOverview([
      signal('q', 'queued'),
      signal('r', 'running'),
      signal('w', 'waiting'),
      signal('s', 'succeeded'),
      signal('f', 'failed'),
      signal('c', 'cancelled'),
      signal('i', 'interrupted'),
      signal('b', 'budget_exceeded'),
    ]);
    expect(overview.runningCount).toBe(3);
    expect(overview.runningSignals.map((item) => item.runId)).toEqual(['q', 'r', 'w']);
    expect(deriveWorkOverview([])).toEqual({ runningSignals: [], runningCount: 0 });
  });
});
