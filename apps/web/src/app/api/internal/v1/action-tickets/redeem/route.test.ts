import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { INTERNAL_CONTROL_TOKEN_HEADER } from '@wbfm/shared/schemas';
import { TicketStore } from '@wbfm/core/services';
import { captureInternalControlTokenFromEnv } from '@wbfm/core/computer';
import { setActionTicketAuditSinkForTest, setActionTicketStoreForTest } from '@/lib/server/internal';
import { POST } from './route';

const TOKEN = 'r'.repeat(64);
const NOW = 1_700_000_000_000;
const HASH = 'a'.repeat(64);

function makeRequest(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request('http://127.0.0.1:42337/api/internal/v1/action-tickets/redeem', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

describe('内部 redeem 路由接线（v7.10 Task 0）', () => {
  beforeEach(() => {
    captureInternalControlTokenFromEnv({ NODE_ENV: 'test', WBFM_INTERNAL_CONTROL_TOKEN: TOKEN });
    const store = new TicketStore({ now: () => NOW });
    store.issue({
      ticketId: 'route-ticket',
      grantId: 'g1',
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
    });
    setActionTicketStoreForTest(store);
  });

  afterEach(() => {
    setActionTicketStoreForTest(null);
    setActionTicketAuditSinkForTest(null);
    captureInternalControlTokenFromEnv({ NODE_ENV: 'test' });
  });

  const body = {
    ticketId: 'route-ticket',
    route: '/input/mouse-move',
    bodyHash: HASH,
    targetId: 'win-1',
    observationGeneration: 1,
    stopEpoch: 0,
    runGeneration: 1,
  };

  it('持有内部凭证的请求到达共享 TicketStore，默认 fail-closed 拒绝 allow 并写全局审计', async () => {
    const events: Array<Record<string, unknown>> = [];
    setActionTicketAuditSinkForTest({
      safeAppend: (input) => {
        events.push(input as unknown as Record<string, unknown>);
        return null;
      },
    });
    const res = await POST(makeRequest(body, { [INTERNAL_CONTROL_TOKEN_HEADER]: TOKEN }));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      decision: 'deny', errorCode: 'ticket_denied', reasonCode: 'RECHECK_FAILED',
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: 'action_ticket_denied',
      decision: 'deny',
      reasonCode: 'RECHECK_FAILED',
    });
    expect(JSON.stringify(events[0])).not.toContain('route-ticket');
  });

  it('仅持公开 token 或浏览器头无法调用内部 redeem 路由', async () => {
    const publicOnly = await POST(makeRequest(body, { 'x-wbfm-token': 'public-token' }));
    expect(publicOnly.status).toBe(403);
    expect(await publicOnly.json()).toEqual({ errorCode: 'internal_forbidden_context' });
    const browser = await POST(makeRequest(body, {
      [INTERNAL_CONTROL_TOKEN_HEADER]: TOKEN,
      origin: 'http://127.0.0.1:42337',
    }));
    expect(browser.status).toBe(403);
    expect(await browser.json()).toEqual({ errorCode: 'internal_forbidden_context' });
  });

  it('非 POST GET 路由返回统一 405 method_not_allowed', async () => {
    const res = await POST(new Request('http://127.0.0.1:42337/api/internal/v1/action-tickets/redeem', {
      method: 'GET',
    }));
    expect(res.status).toBe(405);
    expect(await res.json()).toEqual({ errorCode: 'method_not_allowed' });
  });
});
