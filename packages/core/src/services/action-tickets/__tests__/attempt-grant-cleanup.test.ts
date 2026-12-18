import { describe, expect, it } from 'vitest';
import { input, issueFor, issuedGrant, readyToCommit, setup } from './attempt-grant-fixtures';

describe('AttemptGrant 旧 run 清理', () => {
  it('cleanupRun 只匹配自身 runGeneration，不误伤新 runGeneration（含相同 attemptId）', () => {
    const ctx = setup();
    const oldId = readyToCommit(ctx, { attemptId: 'shared', runGeneration: 1 });
    const newId = readyToCommit(ctx, { attemptId: 'shared', runGeneration: 2 });
    const res = ctx.store.cleanupRun('run-1', 1);
    expect(res).toEqual({ cancelled: 1, grantIds: [oldId] });
    expect(ctx.store.get(oldId)?.state).toBe('cancelled');
    expect(ctx.store.get(oldId)?.reasonCode).toBe('RUN_CLEANUP');
    expect(ctx.store.get(newId)?.state).toBe('commit_started');
    expect(issueFor(ctx, newId).ok).toBe(true);
  });

  it('cleanupRun 不触碰 dispatched/终态；不传 runGeneration 匹配该 runId 全部代际', () => {
    const ctx = setup();
    const dispatched = issuedGrant(ctx, 'disp');
    ctx.store.markDispatched(dispatched);
    const done = issuedGrant(ctx, 'done');
    ctx.store.markDispatched(done);
    ctx.store.markSucceeded(done);
    expect(ctx.store.cleanupRun('run-1').cancelled).toBe(0);
    expect(ctx.store.get(dispatched)?.state).toBe('dispatched');
    expect(ctx.store.get(done)?.state).toBe('succeeded');

    const gen1 = ctx.store.prepare(input({ attemptId: 'g1', runGeneration: 1 }));
    const gen2 = ctx.store.prepare(input({ attemptId: 'g2', runGeneration: 2 }));
    expect(ctx.store.cleanupRun('run-1').grantIds.sort()).toEqual([gen1.grantId, gen2.grantId].sort());
    expect(ctx.store.get(gen1.grantId)?.state).toBe('cancelled');
    expect(ctx.store.get(gen2.grantId)?.state).toBe('cancelled');
  });
});
