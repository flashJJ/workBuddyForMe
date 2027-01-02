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
    expect(overview.attentionCount).toBe(0);
    expect(overview.failedCount).toBe(3);
    expect(overview.failedSignals.map((item) => item.runId)).toEqual(['f', 'i', 'b']);
    expect(deriveWorkOverview([])).toEqual({
      runningSignals: [],
      runningCount: 0,
      attentionCount: 0,
      failedSignals: [],
      failedCount: 0,
    });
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
    expect(overview.attentionCount).toBe(1);
    expect(overview.failedCount).toBe(0);
  });

  it('失败类终态按结束时间倒序（缺失回退 updatedAt、非法置后）；需输入数量只计运行中 attention=input', () => {
    const overview = deriveWorkOverview([
      signal('run', 'running', { updatedAt: '2027-01-02T05:00:00.000Z' }),
      signal('input', 'waiting', {
        attention: 'input',
        updatedAt: '2027-01-02T01:00:00.000Z',
      }),
      signal('new-fail', 'failed', {
        endedAt: '2027-01-02T04:00:00.000Z',
        updatedAt: '2027-01-02T04:00:00.000Z',
      }),
      signal('mid-fail', 'interrupted', {
        updatedAt: '2027-01-02T03:00:00.000Z',
      }),
      signal('old-fail', 'budget_exceeded', {
        endedAt: '2027-01-02T02:00:00.000Z',
        updatedAt: '2027-01-02T02:00:00.000Z',
      }),
      signal('bad-fail', 'failed', { endedAt: 'bad', updatedAt: 'bad' }),
      signal('ok', 'succeeded'),
      signal('cancel', 'cancelled'),
    ]);
    expect(overview.runningSignals.map((item) => item.runId)).toEqual(['input', 'run']);
    expect(overview.runningCount).toBe(2);
    expect(overview.attentionCount).toBe(1);
    expect(overview.failedSignals.map((item) => item.runId)).toEqual([
      'new-fail',
      'mid-fail',
      'old-fail',
      'bad-fail',
    ]);
    expect(overview.failedCount).toBe(4);
  });
});
