import { afterEach, describe, expect, it } from 'vitest';
import { INTERNAL_CONTROL_TOKEN_HEADER } from '@wbfm/shared/schemas';
import type { RedeemRecheckResult } from '@wbfm/core/services';
import {
  createActionTicketRedeemHandler,
  setActionTicketAuditSinkForTest,
} from './index';
import {
  HASH,
  INTERNAL_TOKEN,
  PREFIX,
  TICKET_ID,
  URL,
  envelope,
  issueTicket,
  makeAudit,
  makeHandler,
  makeRequest,
  makeStore,
} from './__tests__/action-ticket-redeem-audit-fixtures';

describe('v7.10 Task 0：内部 redeem 脱敏审计与错误映射（TR-0.10）', () => {
  afterEach(() => {
    setActionTicketAuditSinkForTest(null);
  });

  it('allow：写 action_ticket_redeemed，绑定与 outcome 脱敏且不含 ticket 明文', async () => {
    const store = makeStore();
    issueTicket(store);
    const { sink, calls } = makeAudit();
    const res = await makeHandler(store, sink)(makeRequest(envelope()));
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(1);
    const event = calls[0]!;
    expect(event.kind).toBe('action_ticket_redeemed');
    expect(event.actor).toBe('system');
    expect(event.decision).toBe('allow');
    expect(event.reasonCode).toBe('TICKET_REDEEMED');
    expect(event.runId).toBe('run-1');
    expect(event.tool).toBe('/input/mouse-move');
    expect(event.binding).toEqual({
      tool: '/input/mouse-move',
      argsHash: HASH,
      target: { windowId: 'win-1' },
    });
    expect(event.outcome).toBe(
      `attempt:attempt-1;ticket:${PREFIX};lease:1000;route:/input/mouse-move`,
    );
    expect(JSON.stringify(event)).not.toContain(TICKET_ID);
    expect(JSON.stringify(event)).not.toContain(INTERNAL_TOKEN);
  });

  it('403 deny（复核拒绝/哈希不符/预终态取消）写 action_ticket_denied 并透传 reasonCode', async () => {
    const mismatchStore = makeStore();
    issueTicket(mismatchStore);
    const mismatchAudit = makeAudit();
    const mismatch = await makeHandler(mismatchStore, mismatchAudit.sink)(
      makeRequest(envelope({ bodyHash: 'b'.repeat(64) })),
    );
    expect(mismatch.status).toBe(403);
    expect(mismatchAudit.calls).toHaveLength(1);
    expect(mismatchAudit.calls[0]).toMatchObject({
      kind: 'action_ticket_denied',
      actor: 'system',
      decision: 'deny',
      reasonCode: 'BODY_HASH_MISMATCH',
      runId: 'run-1',
    });
    expect(mismatchAudit.calls[0]!.outcome).toContain(`ticket:${PREFIX}`);
    expect(mismatchAudit.calls[0]!.outcome).toContain('target:win-1');
    expect(JSON.stringify(mismatchAudit.calls)).not.toContain(TICKET_ID);

    const cancelledStore = makeStore();
    issueTicket(cancelledStore);
    cancelledStore.cancel(TICKET_ID);
    const cancelledAudit = makeAudit();
    for (const attempt of [0, 1]) {
      const res = await makeHandler(cancelledStore, cancelledAudit.sink)(makeRequest(envelope()));
      expect(res.status, `attempt ${attempt}`).toBe(403);
    }
    expect(cancelledAudit.calls.map((item) => item.reasonCode)).toEqual([
      'TICKET_CANCELLED',
      'TICKET_CANCELLED',
    ]);
    expect(cancelledStore.get(TICKET_ID)?.state).toBe('cancelled');

    const ttlStore = makeStore();
    issueTicket(ttlStore);
    const ttlAudit = makeAudit();
    const ttl = await makeHandler(ttlStore, ttlAudit.sink, () => ({
      ok: false,
      reasonCode: 'TARGET_STALE',
    }))(makeRequest(envelope()));
    expect(ttl.status).toBe(403);
    expect(ttlAudit.calls[0]?.reasonCode).toBe('TARGET_STALE');
  });

  it('409 重复/并发核销写 action_ticket_denied 并按终态区分 reasonCode', async () => {
    const store = makeStore();
    issueTicket(store);
    const { sink, calls } = makeAudit();
    const handler = makeHandler(store, sink);
    expect((await handler(makeRequest(envelope()))).status).toBe(200);
    expect((await handler(makeRequest(envelope()))).status).toBe(409);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.kind).toBe('action_ticket_redeemed');
    expect(calls[1]).toMatchObject({
      kind: 'action_ticket_denied',
      decision: 'deny',
      reasonCode: 'TICKET_ALREADY_REDEEMED',
    });
    expect(calls[1]!.outcome).toContain('attempt:attempt-1');
    expect(JSON.stringify(calls)).not.toContain(TICKET_ID);

    // 进行中并发第二请求：TICKET_IN_USE，首个完成后 allow
    const concurrentStore = makeStore();
    issueTicket(concurrentStore);
    let release!: (result: RedeemRecheckResult) => void;
    const gate = new Promise<RedeemRecheckResult>((resolve) => {
      release = resolve;
    });
    const concurrentAudit = makeAudit();
    const concurrentHandler = makeHandler(concurrentStore, concurrentAudit.sink, () => gate);
    const firstPromise = concurrentHandler(makeRequest(envelope()));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect((await concurrentHandler(makeRequest(envelope()))).status).toBe(409);
    release({ ok: true });
    expect((await firstPromise).status).toBe(200);
    expect(concurrentAudit.calls.map((item) => item.reasonCode)).toEqual([
      'TICKET_IN_USE',
      'TICKET_REDEEMED',
    ]);
  });

  it('404 票不存在写 action_ticket_denied TICKET_NOT_FOUND；未过守卫的请求不写审计', async () => {
    const missingStore = makeStore();
    const missingAudit = makeAudit();
    const missing = await makeHandler(missingStore, missingAudit.sink)(makeRequest(envelope()));
    expect(missing.status).toBe(404);
    expect(missingAudit.calls).toHaveLength(1);
    expect(missingAudit.calls[0]).toMatchObject({
      kind: 'action_ticket_denied',
      decision: 'deny',
      reasonCode: 'TICKET_NOT_FOUND',
      runId: null,
    });
    expect(missingAudit.calls[0]!.outcome).toBe(
      `route:/input/mouse-move;ticket:${PREFIX};reason:TICKET_NOT_FOUND`,
    );

    // 405/401/403 forbidden/422 均在守卫/校验阶段失败：不写 ticket 审计
    const store = makeStore();
    issueTicket(store);
    const audit = makeAudit();
    const handler = makeHandler(store, audit.sink);
    const methodRes = await handler(
      new Request(URL, { method: 'GET', headers: { [INTERNAL_CONTROL_TOKEN_HEADER]: INTERNAL_TOKEN } }),
    );
    expect(methodRes.status).toBe(405);
    expect((await handler(makeRequest(envelope(), { [INTERNAL_CONTROL_TOKEN_HEADER]: 'wrong' }))).status).toBe(401);
    expect((await handler(makeRequest(envelope(), { 'x-wbfm-token': 'public' }))).status).toBe(403);
    expect((await handler(makeRequest('{bad json'))).status).toBe(422);
    expect(audit.calls).toHaveLength(0);
    expect(store.get(TICKET_ID)?.state).toBe('issued');
  });

  it('全局 sink 动态生效；审计 sink 抛错不影响已确定的核销响应', async () => {
    const store = makeStore();
    issueTicket(store);
    const { sink, calls } = makeAudit();
    setActionTicketAuditSinkForTest(sink);
    const handler = createActionTicketRedeemHandler({
      store,
      recheck: () => ({ ok: true }),
      getExpectedToken: () => INTERNAL_TOKEN,
    });
    const res = await handler(makeRequest(envelope()));
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.kind).toBe('action_ticket_redeemed');

    const throwingStore = makeStore();
    issueTicket(throwingStore);
    const throwingHandler = createActionTicketRedeemHandler({
      store: throwingStore,
      recheck: () => ({ ok: true }),
      audit: {
        safeAppend: () => {
          throw new Error('audit sqlite busy');
        },
      },
      getExpectedToken: () => INTERNAL_TOKEN,
    });
    const ok = await throwingHandler(makeRequest(envelope()));
    expect(ok.status).toBe(200);
    expect(throwingStore.get(TICKET_ID)?.state).toBe('redeemed');
    expect(JSON.stringify(await ok.json())).not.toContain(TICKET_ID);
  });
});
