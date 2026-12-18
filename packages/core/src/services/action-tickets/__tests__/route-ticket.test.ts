import { describe, expect, it, vi } from 'vitest';
import { TicketStore } from '../route-ticket';
import {
  LEASE_UNTIL_MS,
  ROUTE_TICKET_TTL_MS,
  type RedeemInput,
  type RedeemRecheck,
  type RouteTicketIssueInput,
} from '../types';

function setup(start = 1_000) {
  let now = start;
  let seq = 0;
  const store = new TicketStore({
    now: () => now,
    generateTicketId: () => `ticket-${++seq}`,
  });
  return {
    store,
    setNow: (value: number) => {
      now = value;
    },
  };
}

type Ctx = ReturnType<typeof setup>;

function issueInput(overrides: Partial<RouteTicketIssueInput> = {}): RouteTicketIssueInput {
  return {
    grantId: 'grant-1',
    runId: 'run-1',
    callId: 'call-1',
    attemptId: 'attempt-1',
    route: '/input/mouse-click',
    bodyHash: 'hash-1',
    targetId: 'target-1',
    observationGeneration: 1,
    stopEpoch: 1,
    runGeneration: 1,
    ...overrides,
  };
}

function issue(ctx: Ctx, overrides: Partial<RouteTicketIssueInput> = {}) {
  return ctx.store.issue(issueInput(overrides));
}

function redeemInput(
  ticket: { ticketId: string; route: string; bodyHash: string },
  overrides: Partial<RedeemInput> = {},
): RedeemInput {
  return { ticketId: ticket.ticketId, route: ticket.route, bodyHash: ticket.bodyHash, ...overrides };
}

function expectNoTicketIdEcho(result: object) {
  expect(Object.prototype.hasOwnProperty.call(result, 'ticketId')).toBe(false);
}

describe('RouteTicket / TicketStore', () => {
  it('issue：默认 TTL 10s、随机 ticketId、校验必填与 expiresAt>issuedAt', () => {
    expect(ROUTE_TICKET_TTL_MS).toBe(10_000);
    expect(LEASE_UNTIL_MS).toBe(1_000);
    const randomStore = new TicketStore();
    const a = randomStore.issue(issueInput());
    const b = randomStore.issue(issueInput({ attemptId: 'attempt-2' }));
    expect(a.ticketId).not.toBe(b.ticketId);
    expect(a.ticketId).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(a.expiresAt - a.issuedAt).toBe(10_000);

    const ctx = setup();
    const ticket = issue(ctx);
    expect(ticket).toMatchObject({ ticketId: 'ticket-1', issuedAt: 1_000, expiresAt: 11_000, state: 'issued' });
    expect(() => issue(ctx, { grantId: '' })).toThrow(/grantId/);
    expect(() => issue(ctx, { route: '' })).toThrow(/route/);
    expect(() => issue(ctx, { observationGeneration: 1.5 })).toThrow(/observationGeneration/);
    expect(() => issue(ctx, { expiresAt: 1_000 })).toThrow(/expiresAt/);
    expect(() => issue(ctx, { ticketId: 'ticket-1' })).toThrow(/已存在/);
  });
  it('redeem allow：200 {decision:allow, leaseUntil: now+1000}，状态 redeemed，不回显 ticketId', async () => {
    const ctx = setup();
    const ticket = issue(ctx);
    ctx.setNow(2_000);
    const res = await ctx.store.redeem(redeemInput(ticket));
    expect(res).toEqual({ status: 200, decision: 'allow', leaseUntil: 3_000 });
    expectNoTicketIdEcho(res);
    expect(ctx.store.get(ticket.ticketId)).toMatchObject({ state: 'redeemed', leaseUntil: 3_000 });

    const ctx2 = setup();
    const t2 = issue(ctx2);
    const res2 = await ctx2.store.redeem(
      redeemInput(t2, { now: 4_000, targetId: 'target-1', observationGeneration: 1, stopEpoch: 1, runGeneration: 1 }),
    );
    expect(res2).toEqual({ status: 200, decision: 'allow', leaseUntil: 5_000 });
    expectNoTicketIdEcho(res2);
  });

  it('票不存在 → 404 ticket_not_found', async () => {
    const ctx = setup();
    const res = await ctx.store.redeem({ ticketId: 'missing', route: '/r', bodyHash: 'h' });
    expect(res).toEqual({ status: 404, errorCode: 'ticket_not_found' });
    expectNoTicketIdEcho(res);
  });

  it('并发第二请求（await recheck 挂起期间）→ 409 TICKET_IN_USE；不重复调用 recheck；结论后重复 409 ALREADY_*', async () => {
    const ctx = setup();
    const ticket = issue(ctx);
    let resolveRecheck: ((value: { ok: true }) => void) | undefined;
    const recheck = vi.fn(
      () => new Promise<{ ok: true }>((resolve) => { resolveRecheck = resolve; }),
    ) as unknown as RedeemRecheck;
    const first = ctx.store.redeem(redeemInput(ticket), { recheck });
    expect(ctx.store.get(ticket.ticketId)?.state).toBe('redeeming');
    expect(recheck).toHaveBeenCalledTimes(1);
    const concurrent = await ctx.store.redeem(redeemInput(ticket), { recheck });
    expect(concurrent).toEqual({ status: 409, errorCode: 'ticket_in_use', reasonCode: 'TICKET_IN_USE' });
    expectNoTicketIdEcho(concurrent);
    expect(recheck).toHaveBeenCalledTimes(1);
    expect(ctx.store.get(ticket.ticketId)?.state).toBe('redeeming');
    resolveRecheck?.({ ok: true });
    expect(await first).toEqual({ status: 200, decision: 'allow', leaseUntil: 2_000 });
    const repeat = await ctx.store.redeem(redeemInput(ticket), { recheck });
    expect(repeat).toEqual({ status: 409, errorCode: 'ticket_in_use', reasonCode: 'TICKET_ALREADY_REDEEMED' });
    expect(recheck).toHaveBeenCalledTimes(1);
    expect(ctx.store.get(ticket.ticketId)?.state).toBe('redeemed');
  });

  it('redeem 等待期间 cancel/cancelRun 不改写 redeeming；停止变化由 recheck 返回 denied', async () => {
    const ctx = setup();
    const ticket = issue(ctx);
    let resolveRecheck: ((value: { ok: false; reasonCode: string }) => void) | undefined;
    const recheck: RedeemRecheck = () =>
      new Promise((resolve) => { resolveRecheck = resolve; });
    const pending = ctx.store.redeem(redeemInput(ticket), { recheck });
    expect(ctx.store.cancel(ticket.ticketId)).toMatchObject({
      ok: false,
      changed: false,
      errorCode: 'illegal_transition',
    });
    expect(ctx.store.cancelRun('run-1', 1).cancelled).toBe(0);
    expect(ctx.store.get(ticket.ticketId)?.state).toBe('redeeming');
    resolveRecheck?.({ ok: false, reasonCode: 'STOP_EPOCH_CHANGED' });
    const res = await pending;
    expect(res).toEqual({ status: 403, decision: 'deny', errorCode: 'ticket_denied', reasonCode: 'STOP_EPOCH_CHANGED' });
    expect(ctx.store.get(ticket.ticketId)?.state).toBe('denied');
    const repeat = await ctx.store.redeem(redeemInput(ticket));
    expect(repeat).toEqual({ status: 409, errorCode: 'ticket_in_use', reasonCode: 'TICKET_ALREADY_DENIED' });
  });

  it('redeeming 中 markOutcomeUnknown 后不返回 allow，重复请求 409 TICKET_OUTCOME_UNKNOWN', async () => {
    const ctx = setup();
    const ticket = issue(ctx);
    let resolveRecheck: ((value: { ok: true }) => void) | undefined;
    const recheck: RedeemRecheck = () =>
      new Promise((resolve) => { resolveRecheck = resolve; });
    const pending = ctx.store.redeem(redeemInput(ticket), { recheck });
    expect(ctx.store.markOutcomeUnknown(ticket.ticketId).ticket?.state).toBe('outcome_unknown');
    resolveRecheck?.({ ok: true });
    const res = await pending;
    expect(res).toEqual({ status: 409, errorCode: 'ticket_in_use', reasonCode: 'TICKET_OUTCOME_UNKNOWN' });
    expectNoTicketIdEcho(res);
    expect(ctx.store.get(ticket.ticketId)?.state).toBe('outcome_unknown');
  });

  it('预终态 cancelled/expired：首次及后续均 403 ticket_denied，状态不变，不调用 recheck，不归 409', async () => {
    const ctx = setup();
    const cancelled = issue(ctx);
    expect(ctx.store.cancel(cancelled.ticketId, 'TICKET_CANCELLED').ticket?.state).toBe('cancelled');
    const recheck = vi.fn(() => ({ ok: true } as const));
    for (let i = 0; i < 2; i += 1) {
      const res = await ctx.store.redeem(redeemInput(cancelled, { recheck }));
      expect(res).toEqual({ status: 403, decision: 'deny', errorCode: 'ticket_denied', reasonCode: 'TICKET_CANCELLED' });
      expectNoTicketIdEcho(res);
    }
    expect(recheck).not.toHaveBeenCalled();
    expect(ctx.store.get(cancelled.ticketId)).toMatchObject({ state: 'cancelled', reasonCode: 'TICKET_CANCELLED' });

    const expiring = issue(ctx, { attemptId: 'attempt-2' });
    expect(ctx.store.expire(expiring.ticketId)).toMatchObject({ ok: false, errorCode: 'ticket_not_expired' });
    ctx.setNow(11_000);
    expect(ctx.store.expire(expiring.ticketId).ticket?.state).toBe('expired');
    for (let i = 0; i < 2; i += 1) {
      const res = await ctx.store.redeem(redeemInput(expiring, { recheck, now: 12_000 }));
      expect(res).toEqual({ status: 403, decision: 'deny', errorCode: 'ticket_denied', reasonCode: 'TICKET_EXPIRED' });
    }
    expect(recheck).not.toHaveBeenCalled();
    expect(ctx.store.get(expiring.ticketId)?.state).toBe('expired');
  });

  it('cancelRun 只取消匹配 runId+runGeneration 的 issued 票，不触碰新 runGeneration', async () => {
    const ctx = setup();
    const oldTicket = issue(ctx, { runGeneration: 1 });
    const newTicket = issue(ctx, { runGeneration: 2, attemptId: 'attempt-2' });
    expect(ctx.store.cancelRun('run-1', 1)).toEqual({ cancelled: 1, ticketIds: [oldTicket.ticketId] });
    expect(ctx.store.get(oldTicket.ticketId)?.state).toBe('cancelled');
    expect(ctx.store.get(newTicket.ticketId)?.state).toBe('issued');
    expect((await ctx.store.redeem(redeemInput(oldTicket))).reasonCode).toBe('TICKET_CANCELLED');
    expect(await ctx.store.redeem(redeemInput(newTicket, { runGeneration: 2 }))).toMatchObject({
      status: 200,
      decision: 'allow',
    });
  });

  const mismatchCases: Array<[string, Partial<RedeemInput>, string]> = [
    ['route', { route: '/input/keyboard-type' }, 'ROUTE_MISMATCH'],
    ['bodyHash', { bodyHash: 'other' }, 'BODY_HASH_MISMATCH'],
    ['targetId', { targetId: 'target-2' }, 'TARGET_STALE'],
    ['observationGeneration', { observationGeneration: 2 }, 'GENERATION_MISMATCH'],
    ['runGeneration', { runGeneration: 2 }, 'GENERATION_MISMATCH'],
    ['stopEpoch', { stopEpoch: 2 }, 'STOP_EPOCH_CHANGED'],
  ];
  it.each(mismatchCases)(
    '绑定不一致（%s）→ 403 denied 对应 reasonCode，不调用 recheck；重复 409 ALREADY_DENIED',
    async (_name, override, reason) => {
      const ctx = setup();
      const ticket = issue(ctx);
      const recheck = vi.fn(() => ({ ok: true } as const));
      const res = await ctx.store.redeem(redeemInput(ticket, { ...override, recheck }));
      expect(res).toEqual({ status: 403, decision: 'deny', errorCode: 'ticket_denied', reasonCode: reason });
      expectNoTicketIdEcho(res);
      expect(recheck).not.toHaveBeenCalled();
      expect(ctx.store.get(ticket.ticketId)?.state).toBe('denied');
      const repeat = await ctx.store.redeem(redeemInput(ticket));
      expect(repeat).toEqual({ status: 409, errorCode: 'ticket_in_use', reasonCode: 'TICKET_ALREADY_DENIED' });
    },
  );

  it('issued 票 redeem 时 TTL 到期 → denied 403 TICKET_EXPIRED；重复 → 409 TICKET_ALREADY_DENIED', async () => {
    const ctx = setup();
    const ticket = issue(ctx);
    const first = await ctx.store.redeem(redeemInput(ticket, { now: 11_000 }));
    expect(first).toEqual({ status: 403, decision: 'deny', errorCode: 'ticket_denied', reasonCode: 'TICKET_EXPIRED' });
    expect(ctx.store.get(ticket.ticketId)).toMatchObject({ state: 'denied', reasonCode: 'TICKET_EXPIRED' });
    const second = await ctx.store.redeem(redeemInput(ticket, { now: 11_000 }));
    expect(second).toEqual({ status: 409, errorCode: 'ticket_in_use', reasonCode: 'TICKET_ALREADY_DENIED' });
    expect(ctx.store.get(ticket.ticketId)?.state).toBe('denied');
  });

  it('recheck 拒绝/抛错 → 403 denied；recheck 挂起期间过期 → TICKET_EXPIRED', async () => {
    const ctx = setup();
    const rejectedTicket = issue(ctx);
    const rejected = await ctx.store.redeem(redeemInput(rejectedTicket), {
      recheck: () => ({ ok: false, reasonCode: 'TARGET_STALE' }),
    });
    expect(rejected).toEqual({ status: 403, decision: 'deny', errorCode: 'ticket_denied', reasonCode: 'TARGET_STALE' });
    expect(ctx.store.get(rejectedTicket.ticketId)).toMatchObject({ state: 'denied', reasonCode: 'TARGET_STALE' });
    expect(await ctx.store.redeem(redeemInput(rejectedTicket))).toEqual({
      status: 409,
      errorCode: 'ticket_in_use',
      reasonCode: 'TICKET_ALREADY_DENIED',
    });

    const throwingTicket = issue(ctx, { attemptId: 'attempt-2' });
    const thrown = await ctx.store.redeem(redeemInput(throwingTicket), {
      recheck: () => {
        throw new Error('recheck failed');
      },
    });
    expect(thrown).toEqual({ status: 403, decision: 'deny', errorCode: 'ticket_denied', reasonCode: 'RECHECK_FAILED' });
    expect(ctx.store.get(throwingTicket.ticketId)?.state).toBe('denied');

    const asyncTicket = issue(ctx, { attemptId: 'attempt-3' });
    let resolveRecheck: ((value: { ok: true }) => void) | undefined;
    const pending = ctx.store.redeem(redeemInput(asyncTicket), {
      recheck: () => new Promise((resolve) => { resolveRecheck = resolve; }),
    });
    ctx.setNow(11_000);
    resolveRecheck?.({ ok: true });
    const expiredRes = await pending;
    expect(expiredRes).toEqual({ status: 403, decision: 'deny', errorCode: 'ticket_denied', reasonCode: 'TICKET_EXPIRED' });
    expect(ctx.store.get(asyncTicket.ticketId)).toMatchObject({ state: 'denied', reasonCode: 'TICKET_EXPIRED' });
  });
  it('redeemed 后 markOutcomeUnknown → 重复 409 TICKET_ALREADY_OUTCOME_UNKNOWN；不得重回 issued', async () => {
    const ctx = setup();
    const ticket = issue(ctx);
    expect(await ctx.store.redeem(redeemInput(ticket))).toMatchObject({ status: 200, decision: 'allow' });
    const marked = ctx.store.markOutcomeUnknown(ticket.ticketId);
    expect(marked).toMatchObject({ ok: true, changed: true, reasonCode: 'TICKET_OUTCOME_UNKNOWN' });
    expect(marked.ticket?.state).toBe('outcome_unknown');
    const repeat = await ctx.store.redeem(redeemInput(ticket));
    expect(repeat).toEqual({ status: 409, errorCode: 'ticket_in_use', reasonCode: 'TICKET_OUTCOME_UNKNOWN' });
    expect(repeat).not.toHaveProperty('decision');
    expectNoTicketIdEcho(repeat);
    expect(ctx.store.get(ticket.ticketId)?.state).toBe('outcome_unknown');

    const deniedTicket = issue(ctx, { attemptId: 'attempt-2' });
    await ctx.store.redeem(redeemInput(deniedTicket, { bodyHash: 'bad' }));
    expect(ctx.store.markOutcomeUnknown(deniedTicket.ticketId).ticket?.state).toBe('outcome_unknown');
    expect((await ctx.store.redeem(redeemInput(deniedTicket))).reasonCode).toBe('TICKET_OUTCOME_UNKNOWN');

    const issuedTicket = issue(ctx, { attemptId: 'attempt-3' });
    expect(ctx.store.markOutcomeUnknown(issuedTicket.ticketId)).toMatchObject({
      ok: false,
      errorCode: 'illegal_transition',
    });
    expect(ctx.store.get(issuedTicket.ticketId)?.state).toBe('issued');
    expect(ctx.store.cancel(ticket.ticketId).ok).toBe(false);
    expect(ctx.store.expire(ticket.ticketId).ok).toBe(false);
  });
});
