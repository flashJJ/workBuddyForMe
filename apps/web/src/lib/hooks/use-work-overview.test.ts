import { describe, expect, it } from 'vitest';
import type { WorkSignal } from '@wbfm/shared';
import { deriveWorkOverview } from './use-work-overview';

function signal(
  id: string,
  outcome: WorkSignal['outcome'],
  overrides: Partial<WorkSignal> = {},
): WorkSignal {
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
    ...overrides,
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

  it('需输入优先，其次按最近更新倒序；非法更新时间排在后面', () => {
    const overview = deriveWorkOverview([
      signal('old', 'running', { updatedAt: '2027-01-02T01:00:00.000Z' }),
      signal('new', 'running', { updatedAt: '2027-01-02T03:00:00.000Z' }),
      signal('input', 'waiting', { attention: 'input', updatedAt: '2027-01-02T00:00:00.000Z' }),
      signal('bad', 'queued', { updatedAt: 'bad' }),
      signal('done', 'succeeded', { updatedAt: '2027-01-02T04:00:00.000Z' }),
    ]);
    expect(overview.runningSignals.map((item) => item.runId)).toEqual([
      'input',
      'new',
      'old',
      'bad',
    ]);
    expect(overview.runningCount).toBe(4);
  });
});
