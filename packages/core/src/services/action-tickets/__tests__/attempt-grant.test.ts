import { describe, expect, it, vi } from 'vitest';
import {
  input,
  issueFor,
  issuedGrant,
  readyToCommit,
  setup,
} from './attempt-grant-fixtures';

describe('AttemptGrant 状态机', () => {
  it('正向完整链路 prepared→approved→commit_started→ticket_issued→dispatched→succeeded', () => {
    const ctx = setup();
    const g = ctx.store.prepare(input());
    expect(g.state).toBe('prepared');
    expect(g.issuedAt).toBe(1_000);
    expect(g.expiresAt).toBe(11_000);
    expect(ctx.store.approve(g.grantId).state).toBe('approved');
    expect(ctx.store.commitStarted(g.grantId).state).toBe('commit_started');
    const issued = issueFor(ctx, g.grantId);
    expect(issued).toMatchObject({ ok: true, state: 'ticket_issued' });
    const ticketId = issued.grant?.ticketId;
    expect(ticketId).toBeTruthy();
    const ticket = ctx.tickets.get(ticketId!)!;
    expect(ticket).toMatchObject({
      grantId: g.grantId,
      runId: 'run-1',
      callId: 'call-1',
      attemptId: 'attempt-1',
      route: '/input/mouse-click',
      bodyHash: 'hash-1',
      targetId: 'target-1',
      observationGeneration: 1,
      stopEpoch: 1,
      runGeneration: 1,
      issuedAt: 1_000,
      expiresAt: 11_000,
      state: 'issued',
    });
    expect(ctx.store.get(g.grantId)?.ticketId).toBe(ticketId);
    expect(ctx.store.markDispatched(g.grantId).state).toBe('dispatched');
    expect(ctx.store.markSucceeded(g.grantId).state).toBe('succeeded');
  });

  it('提交前退出迁移：prepared→cancelled/expired/failed，approved→cancelled/expired', () => {
    const ctx = setup();
    const p1 = ctx.store.prepare(input({ attemptId: 'p1' }));
    expect(ctx.store.cancel(p1.grantId).state).toBe('cancelled');
    const p2 = ctx.store.prepare(input({ attemptId: 'p2' }));
    ctx.advance(10_000);
    expect(ctx.store.expire(p2.grantId).state).toBe('expired');
    const p3 = ctx.store.prepare(input({ attemptId: 'p3' }));
    expect(ctx.store.fail(p3.grantId, 'BAD_CONTEXT').state).toBe('failed');

    const a1 = ctx.store.prepare(input({ attemptId: 'a1' }));
    ctx.store.approve(a1.grantId);
    expect(ctx.store.cancel(a1.grantId).state).toBe('cancelled');
    const a2 = ctx.store.prepare(input({ attemptId: 'a2' }));
    ctx.store.approve(a2.grantId);
    ctx.advance(10_000);
    expect(ctx.store.expire(a2.grantId).state).toBe('expired');

    const c1 = readyToCommit(ctx, { attemptId: 'c1' });
    expect(ctx.store.cancel(c1).state).toBe('cancelled');
    const c2 = readyToCommit(ctx, { attemptId: 'c2' });
    expect(ctx.store.fail(c2, 'BAD_ARGS').state).toBe('failed');
  });

  it('ticket_issued→cancelled/expired/failed/dispatched 与 dispatched→failed/outcome_unknown', () => {
    const ctx = setup();
    expect(ctx.store.cancel(issuedGrant(ctx, 't1')).state).toBe('cancelled');
    expect(ctx.store.fail(issuedGrant(ctx, 't2'), 'X').state).toBe('failed');
    const t3 = issuedGrant(ctx, 't3');
    ctx.advance(10_000);
    expect(ctx.store.expire(t3).state).toBe('expired');
    expect(ctx.store.markDispatched(issuedGrant(ctx, 't4')).state).toBe('dispatched');

    const d1 = issuedGrant(ctx, 'd1');
    ctx.store.markDispatched(d1);
    expect(ctx.store.markFailed(d1, 'PRE_EXECUTION').state).toBe('failed');
    const d2 = issuedGrant(ctx, 'd2');
    ctx.store.markDispatched(d2);
    expect(ctx.store.markOutcomeUnknown(d2).state).toBe('outcome_unknown');
    expect(ctx.store.markOutcomeUnknown(d2)).toMatchObject({ ok: false, errorCode: 'illegal_transition' });
  });

  it('非法迁移与终态回退返回明确错误且状态不变', () => {
    const ctx = setup();
    expect(ctx.store.approve('missing')).toMatchObject({
      ok: false,
      errorCode: 'grant_not_found',
      state: null,
      grant: null,
    });
    const g = ctx.store.prepare(input());
    expect(ctx.store.commitStarted(g.grantId)).toMatchObject({
      ok: false,
      errorCode: 'illegal_transition',
      state: 'prepared',
    });
    expect(ctx.store.markDispatched(g.grantId).errorCode).toBe('illegal_transition');
    expect(ctx.store.markSucceeded(g.grantId).errorCode).toBe('illegal_transition');
    expect(ctx.store.expire(g.grantId)).toMatchObject({
      ok: false,
      errorCode: 'grant_not_expired',
      state: 'prepared',
    });
    expect(ctx.store.fail(g.grantId).state).toBe('failed');
    expect(ctx.store.approve(g.grantId)).toMatchObject({
      ok: false,
      errorCode: 'illegal_transition',
      state: 'failed',
    });
    expect(ctx.store.cancel(g.grantId).ok).toBe(false);
    expect(ctx.store.fail(g.grantId).ok).toBe(false);

    const approved = ctx.store.prepare(input({ attemptId: 'ap' }));
    ctx.store.approve(approved.grantId);
    expect(ctx.store.fail(approved.grantId).ok).toBe(false);
    expect(ctx.store.expire(approved.grantId).errorCode).toBe('grant_not_expired');

    const issuedOnly = issuedGrant(ctx, 'issued-only');
    expect(ctx.store.markSucceeded(issuedOnly).ok).toBe(false);
    expect(ctx.store.markFailed(issuedOnly).ok).toBe(false);
    expect(ctx.store.markOutcomeUnknown(issuedOnly).ok).toBe(false);

    expect(() => ctx.store.prepare(input({ attemptId: 'dup', grantId: 'dup' }))).not.toThrow();
    expect(() => ctx.store.prepare(input({ attemptId: 'dup2', grantId: 'dup' }))).toThrow(/已存在/);
  });

  it('commitStarted 同一 attempt 仅一次 CAS（同 grant 与跨 grant 复用均失败）', () => {
    const ctx = setup();
    const g = ctx.store.prepare(input({ attemptId: 'same' }));
    ctx.store.approve(g.grantId);
    expect(ctx.store.commitStarted(g.grantId).ok).toBe(true);
    expect(ctx.store.commitStarted(g.grantId)).toMatchObject({
      ok: false,
      errorCode: 'attempt_already_consumed',
      state: 'commit_started',
    });
    const g2 = ctx.store.prepare(input({ attemptId: 'same', callId: 'call-2' }));
    ctx.store.approve(g2.grantId);
    expect(ctx.store.commitStarted(g2.grantId)).toMatchObject({
      ok: false,
      errorCode: 'attempt_already_consumed',
      state: 'approved',
    });
  });

  it('签发守卫：stop/撤销/急停/旧 run 清理信号优先 cancelled（即使 TTL 到期且参数失败）', () => {
    const ctx = setup();
    const g = readyToCommit(ctx, { attemptId: 'stop-1' });
    ctx.advance(20_000);
    const issuer = { issue: vi.fn() };
    const res = issueFor(ctx, g, {
      bodyHash: 'wrong-hash',
      targetId: 'wrong-target',
      stopSignal: true,
      issuer,
    });
    expect(res).toMatchObject({
      ok: false,
      errorCode: 'issue_stopped',
      state: 'cancelled',
      reasonCode: 'STOP_SIGNAL',
    });
    expect(issuer.issue).not.toHaveBeenCalled();
    expect(ctx.store.get(g)?.state).toBe('cancelled');

    const g2 = readyToCommit(ctx, { attemptId: 'stop-2' });
    const custom = issueFor(ctx, g2, { stopSignal: 'EMERGENCY_STOP' });
    expect(custom).toMatchObject({ state: 'cancelled', reasonCode: 'EMERGENCY_STOP' });
  });

  it('签发守卫无 stop 信号时：TTL/argsHash/targetId/签发异常→failed，非 commit_started→非法迁移', () => {
    const ctx = setup();
    const ttl = readyToCommit(ctx, { attemptId: 'ttl' });
    ctx.advance(10_000);
    expect(issueFor(ctx, ttl)).toMatchObject({
      ok: false,
      errorCode: 'issue_failed',
      state: 'failed',
      reasonCode: 'GRANT_EXPIRED',
    });

    const hash = readyToCommit(ctx, { attemptId: 'hash' });
    expect(issueFor(ctx, hash, { bodyHash: 'other' })).toMatchObject({
      state: 'failed',
      reasonCode: 'ARGS_HASH_MISMATCH',
    });

    const target = readyToCommit(ctx, { attemptId: 'target' });
    expect(issueFor(ctx, target, { targetId: 'other' })).toMatchObject({
      state: 'failed',
      reasonCode: 'TARGET_MISMATCH',
    });

    const boom = readyToCommit(ctx, { attemptId: 'boom' });
    const throwing = {
      issue: () => {
        throw new Error('store down');
      },
    };
    expect(issueFor(ctx, boom, { issuer: throwing })).toMatchObject({
      ok: false,
      state: 'failed',
      reasonCode: 'TICKET_ISSUE_FAILED',
    });

    const prepared = ctx.store.prepare(input({ attemptId: 'prepared' }));
    const spy = { issue: vi.fn() };
    expect(
      ctx.store.issueTicket(prepared.grantId, {
        bodyHash: 'hash-1',
        targetId: 'target-1',
        issuer: spy,
      }),
    ).toMatchObject({ ok: false, errorCode: 'illegal_transition', state: 'prepared' });
    expect(spy.issue).not.toHaveBeenCalled();
  });
});
