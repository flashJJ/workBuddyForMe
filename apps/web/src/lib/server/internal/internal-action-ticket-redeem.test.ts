import { describe, expect, it, vi } from 'vitest';
import { INTERNAL_CONTROL_TOKEN_HEADER } from '@wbfm/shared/schemas';
import { TicketStore, type RedeemRecheck, type RedeemRecheckResult } from '@wbfm/core/services';
import {
  createActionTicketRedeemHandler,
  failClosedRedeemRecheck,
  type ActionTicketRedeemHandler,
} from './internal-action-ticket-redeem';

const INTERNAL_TOKEN = 't'.repeat(64);
const URL = 'http://127.0.0.1:42337/api/internal/v1/action-tickets/redeem';
const NOW = 1_700_000_000_000;
const HASH = 'a'.repeat(64);
const TICKET_ID = 'ticket-1';

function makeRequest(
  body: string,
  options: { method?: string; headers?: Record<string, string> } = {},
): Request {
  const method = options.method ?? 'POST';
  const hasBody = method !== 'GET' && method !== 'HEAD';
  return new Request(URL, {
    method,
    headers: {
      'content-type': 'application/json',
      [INTERNAL_CONTROL_TOKEN_HEADER]: INTERNAL_TOKEN,
      ...(options.headers ?? {}),
    },
    ...(hasBody ? { body } : {}),
  });
}

function envelope(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    ticketId: TICKET_ID,
    route: '/input/mouse-move',
    bodyHash: HASH,
    targetId: 'win-1',
    observationGeneration: 1,
    stopEpoch: 0,
    runGeneration: 1,
    ...overrides,
  });
}

function makeStore(): TicketStore {
  return new TicketStore({ now: () => NOW });
}

function issueTicket(
  store: TicketStore,
  overrides: Partial<Parameters<TicketStore['issue']>[0]> = {},
) {
  return store.issue({
    ticketId: TICKET_ID,
    grantId: 'grant-1',
    runId: 'run-1',
    callId: 'call-1',
    attemptId: 'attempt-1',
    route: '/input/mouse-move',
    bodyHash: HASH,
    targetId: 'win-1',
    observationGeneration: 1,
    stopEpoch: 0,
    runGeneration: 1,
    issuedAt: NOW,
    ttlMs: 10_000,
    ...overrides,
  });
}

function makeHandler(
  store: TicketStore,
  recheck: RedeemRecheck = () => ({ ok: true }),
): ActionTicketRedeemHandler {
  return createActionTicketRedeemHandler({
    store,
    recheck,
    getExpectedToken: () => INTERNAL_TOKEN,
  });
}

async function read(res: Response): Promise<{ status: number; json: Record<string, unknown>; cache: string | null }> {
  return {
    status: res.status,
    json: await res.json() as Record<string, unknown>,
    cache: res.headers.get('cache-control'),
  };
}

describe('POST /api/internal/v1/action-tickets/redeem（v7.10 Task 0）', () => {
  it('有效票据核销成功：200 {decision:allow, leaseUntil}、no-store、不回显 ticketId，重复请求 409', async () => {
    const store = makeStore();
    issueTicket(store);
    const handler = makeHandler(store);
    const first = await read(await handler(makeRequest(envelope())));
    expect(first.status).toBe(200);
    expect(first.json).toEqual({ decision: 'allow', leaseUntil: NOW + 1000 });
    expect(first.json).not.toHaveProperty('ticketId');
    expect(JSON.stringify(first.json)).not.toContain(TICKET_ID);
    expect(first.cache).toBe('no-store');
    expect(store.get(TICKET_ID)?.state).toBe('redeemed');

    const second = await read(await handler(makeRequest(envelope())));
    expect(second.status).toBe(409);
    expect(second.json).toEqual({ errorCode: 'ticket_in_use', reasonCode: 'TICKET_ALREADY_REDEEMED' });
  });

  it('预终态 cancelled/expired 首次及后续均 403 ticket_denied 且不写状态、不归 409', async () => {
    const cancelledStore = makeStore();
    issueTicket(cancelledStore);
    cancelledStore.cancel(TICKET_ID);
    const cancelledHandler = makeHandler(cancelledStore);
    for (const attempt of [0, 1]) {
      const res = await read(await cancelledHandler(makeRequest(envelope())));
      expect(res.status, `attempt ${attempt}`).toBe(403);
      expect(res.json).toEqual({
        decision: 'deny', errorCode: 'ticket_denied', reasonCode: 'TICKET_CANCELLED',
      });
      expect(cancelledStore.get(TICKET_ID)?.state).toBe('cancelled');
    }

    const expiredStore = makeStore();
    issueTicket(expiredStore, { issuedAt: NOW - 5_000, ttlMs: 1_000 });
    expiredStore.expire(TICKET_ID, NOW);
    const expiredHandler = makeHandler(expiredStore);
    for (const attempt of [0, 1]) {
      const res = await read(await expiredHandler(makeRequest(envelope())));
      expect(res.status, `attempt ${attempt}`).toBe(403);
      expect(res.json).toEqual({
        decision: 'deny', errorCode: 'ticket_denied', reasonCode: 'TICKET_EXPIRED',
      });
      expect(expiredStore.get(TICKET_ID)?.state).toBe('expired');
    }
  });

  it('票不存在 404；bodyHash 不一致/TTL 到期/复核拒绝均为 403 deny 且终态 denied', async () => {
    const missingStore = makeStore();
    const missing = await read(await makeHandler(missingStore)(makeRequest(envelope())));
    expect(missing.status).toBe(404);
    expect(missing.json).toEqual({ errorCode: 'ticket_not_found' });

    const hashStore = makeStore();
    issueTicket(hashStore);
    const mismatch = await read(await makeHandler(hashStore)(
      makeRequest(envelope({ bodyHash: 'b'.repeat(64) })),
    ));
    expect(mismatch.status).toBe(403);
    expect(mismatch.json).toEqual({
      decision: 'deny', errorCode: 'ticket_denied', reasonCode: 'BODY_HASH_MISMATCH',
    });
    expect(hashStore.get(TICKET_ID)?.state).toBe('denied');

    const ttlStore = makeStore();
    issueTicket(ttlStore, { issuedAt: NOW - 5_000, ttlMs: 1_000 });
    const ttl = await read(await makeHandler(ttlStore)(makeRequest(envelope())));
    expect(ttl.status).toBe(403);
    expect(ttl.json).toEqual({
      decision: 'deny', errorCode: 'ticket_denied', reasonCode: 'TICKET_EXPIRED',
    });
    expect(ttlStore.get(TICKET_ID)?.state).toBe('denied');

    const recheckStore = makeStore();
    issueTicket(recheckStore);
    const denier = makeHandler(recheckStore, () => ({ ok: false, reasonCode: 'TARGET_STALE' }));
    const denied = await read(await denier(makeRequest(envelope())));
    expect(denied.status).toBe(403);
    expect(denied.json).toEqual({
      decision: 'deny', errorCode: 'ticket_denied', reasonCode: 'TARGET_STALE',
    });
    expect(recheckStore.get(TICKET_ID)?.state).toBe('denied');
  });

  it('redeeming 进行中并发第二请求 409 TICKET_IN_USE，首个完成后 allow', async () => {
    const store = makeStore();
    issueTicket(store);
    let release!: (result: RedeemRecheckResult) => void;
    const gate = new Promise<RedeemRecheckResult>((resolve) => { release = resolve; });
    const recheck = vi.fn(() => gate);
    const handler = createActionTicketRedeemHandler({
      store, recheck, getExpectedToken: () => INTERNAL_TOKEN,
    });
    const firstPromise = handler(makeRequest(envelope()));
    await vi.waitFor(() => expect(recheck).toHaveBeenCalledTimes(1));
    const concurrent = await read(await handler(makeRequest(envelope())));
    expect(concurrent.status).toBe(409);
    expect(concurrent.json).toEqual({ errorCode: 'ticket_in_use', reasonCode: 'TICKET_IN_USE' });
    release({ ok: true });
    const first = await read(await firstPromise);
    expect(first.status).toBe(200);
    expect(first.json.decision).toBe('allow');
  });

  it('严格 JSON/信封校验：invalid_json/duplicate_json_key/invalid_args/trusted_field_injected', async () => {
    const store = makeStore();
    issueTicket(store);
    const handler = makeHandler(store);
    const cases: Array<[string, string]> = [
      ['{', 'invalid_json'],
      ['{"ticketId":"a","ticketId":"b"}', 'duplicate_json_key'],
      [envelope({ extra: true }), 'invalid_args'],
      [envelope({ bodyHash: 'not-a-hash' }), 'invalid_args'],
      [envelope({ ticketId: '' }), 'invalid_args'],
      [envelope({ observationGeneration: 1.5 }), 'invalid_args'],
      [JSON.stringify({ ticketId: TICKET_ID, approved: true }), 'trusted_field_injected'],
      [JSON.stringify({ ticketId: TICKET_ID, grantId: 'forged' }), 'trusted_field_injected'],
    ];
    for (const [body, errorCode] of cases) {
      const res = await read(await handler(makeRequest(body)));
      expect(res.status, body).toBe(422);
      expect(res.json, body).toEqual({ errorCode });
    }
    expect(store.get(TICKET_ID)?.state).toBe('issued');
  });

  it('公开 token/浏览器头 403、缺/错凭证 401，即使 store 有票也不核销', async () => {
    const store = makeStore();
    issueTicket(store);
    const handler = makeHandler(store);
    const forbidden = await read(await handler(makeRequest(envelope(), {
      headers: { 'x-wbfm-token': INTERNAL_TOKEN },
    })));
    expect(forbidden.status).toBe(403);
    expect(forbidden.json).toEqual({ errorCode: 'internal_forbidden_context' });

    const noToken = await handler(new Request(URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: envelope(),
    }));
    expect(noToken.status).toBe(401);
    expect(await noToken.json()).toEqual({ errorCode: 'internal_unauthorized' });

    const wrongToken = await read(await handler(makeRequest(envelope(), {
      headers: { [INTERNAL_CONTROL_TOKEN_HEADER]: 'wrong' },
    })));
    expect(wrongToken.status).toBe(401);
    expect(store.get(TICKET_ID)?.state).toBe('issued');
  });

  it('未注入复核时默认 fail-closed 拒绝 allow（Task 0 不开放真实写）', async () => {
    const store = makeStore();
    issueTicket(store);
    const handler = createActionTicketRedeemHandler({
      store, getExpectedToken: () => INTERNAL_TOKEN,
    });
    const res = await read(await handler(makeRequest(envelope())));
    expect(res.status).toBe(403);
    expect(res.json).toEqual({
      decision: 'deny', errorCode: 'ticket_denied', reasonCode: 'RECHECK_FAILED',
    });
    expect(failClosedRedeemRecheck({} as never)).toEqual({ ok: false, reasonCode: 'RECHECK_FAILED' });
  });
});
