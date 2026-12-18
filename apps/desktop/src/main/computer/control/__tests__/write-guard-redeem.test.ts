import { createHash } from 'node:crypto';
import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  startComputerChannel,
  type ComputerChannel,
  type ComputerChannelHandlers,
} from '../../control-channel';

const INTERNAL_TOKEN = 'i'.repeat(64);
const TICKET = 'T'.repeat(22);

interface FakeCore {
  url: string;
  requests: Array<{
    headers: http.IncomingHttpHeaders;
    body: Record<string, unknown>;
  }>;
  close(): Promise<void>;
  respond(status: number, body: string): void;
}

async function startFakeCore(
  initial: { status: number; body: string } = { status: 403, body: '{}' },
): Promise<FakeCore> {
  let reply = initial;
  const requests: FakeCore['requests'] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      try {
        requests.push({
          headers: req.headers,
          body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>,
        });
      } catch {
        requests.push({ headers: req.headers, body: {} });
      }
      res.writeHead(reply.status, { 'content-type': 'application/json' });
      res.end(reply.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('fake core listen failed');
  return {
    url: `http://127.0.0.1:${addr.port}`,
    requests,
    respond: (status, body) => {
      reply = { status, body };
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

let channel: ComputerChannel | null = null;
let core: FakeCore | null = null;

afterEach(async () => {
  await channel?.close();
  channel = null;
  await core?.close();
  core = null;
});

async function start(options: {
  coreUrl: string;
  internalToken?: string;
  tickets?: Set<string>;
}) {
  const mouseClick = vi.fn(async () => ({ ok: true as const }));
  const snapshot = vi.fn(async () => ({}));
  channel = await startComputerChannel({
    handlers: { mouseClick, snapshot } as unknown as ComputerChannelHandlers,
    internalToken: options.internalToken,
    writeChannelPolicy: { state: 'e2e_redeem_only', coreUrl: options.coreUrl },
  });
  return { mouseClick };
}

async function postWrite(
  path: string,
  body: string,
  ticket?: string,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(`${channel!.url}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${channel!.token}`,
      ...(ticket ? { 'x-wbfm-action-ticket': ticket } : {}),
    },
    body,
  });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

const CANONICAL = '{"button":"left","double":false,"x":1,"y":2}';
const CANONICAL_HASH = createHash('sha256').update(Buffer.from(CANONICAL, 'utf8')).digest('hex');

describe('v7.10 Task 0：desktop writeGuard 在线 redeem 预检（Dispatch 仍关闭）', () => {
  it('缺票头/非法票头/非 canonical/重复键/受信任字段注入均在本地拒绝且不触达 core', async () => {
    core = await startFakeCore();
    const { mouseClick } = await start({ coreUrl: core.url, internalToken: INTERNAL_TOKEN });

    const missing = await postWrite('/input/mouse-click', CANONICAL);
    expect(missing.status).toBe(403);
    expect(missing.json.errorCode).toBe('ticket_required');

    const badTicket = await postWrite('/input/mouse-click', CANONICAL, 'bad ticket');
    expect(badTicket.status).toBe(403);
    expect(badTicket.json.errorCode).toBe('ticket_required');

    const nonCanonical = await postWrite('/input/mouse-click', '{"y":2,"x":1}', TICKET);
    expect(nonCanonical.status).toBe(422);
    expect(nonCanonical.json).toMatchObject({
      ok: false,
      phase: 'pre_execution',
      errorCode: 'non_canonical_body',
      reasonCode: 'NON_CANONICAL_BODY',
    });

    const duplicate = await postWrite('/input/mouse-click', '{"x":1,"x":2}', TICKET);
    expect(duplicate.status).toBe(422);
    expect(duplicate.json.errorCode).toBe('duplicate_json_key');

    const trailing = await postWrite('/input/mouse-click', `${CANONICAL} `, TICKET);
    expect(trailing.status).toBe(422);
    expect(trailing.json.errorCode).toBe('non_canonical_body');

    const invalidJson = await postWrite('/input/mouse-click', '{not-json', TICKET);
    expect(invalidJson.status).toBe(422);
    expect(invalidJson.json.errorCode).toBe('invalid_json');

    const injected = await postWrite(
      '/input/mouse-click',
      '{"approved":true,"ticketId":"x","x":1,"y":2}',
      TICKET,
    );
    expect(injected.status).toBe(422);
    expect(injected.json.errorCode).toBe('trusted_field_injected');

    expect(core.requests).toHaveLength(0);
    expect(mouseClick).not.toHaveBeenCalled();
  });

  it('合法 canonical 请求调用 core 内部 redeem：deny 映射 403 ticket_denied 且不回显票/内部凭证', async () => {
    core = await startFakeCore({
      status: 403,
      body: JSON.stringify({
        decision: 'deny',
        errorCode: 'ticket_denied',
        reasonCode: 'TICKET_EXPIRED',
      }),
    });
    const { mouseClick } = await start({ coreUrl: core.url, internalToken: INTERNAL_TOKEN });
    const res = await postWrite('/input/mouse-click', CANONICAL, TICKET);
    expect(res.status).toBe(403);
    expect(res.json).toEqual({
      ok: false,
      phase: 'pre_execution',
      errorCode: 'ticket_denied',
      reasonCode: 'TICKET_EXPIRED',
    });
    expect(core.requests).toHaveLength(1);
    expect(core.requests[0]!.headers['x-wbfm-internal-token']).toBe(INTERNAL_TOKEN);
    expect(core.requests[0]!.headers['x-wbfm-token']).toBeUndefined();
    expect(core.requests[0]!.headers['sec-fetch-mode']).toBeUndefined();
    expect(core.requests[0]!.body).toEqual({
      ticketId: TICKET,
      route: '/input/mouse-click',
      bodyHash: CANONICAL_HASH,
    });
    expect(JSON.stringify(res.json)).not.toContain(TICKET);
    expect(JSON.stringify(res.json)).not.toContain(INTERNAL_TOKEN);
    expect(mouseClick).not.toHaveBeenCalled();
  });

  it('core 返回 allow 也不调用写 handler：503 E2E_WRITE_DISPATCH_DISABLED_TASK0（Task 0 不开放真实写）', async () => {
    core = await startFakeCore({
      status: 200,
      body: JSON.stringify({ decision: 'allow', leaseUntil: 1234567890 }),
    });
    const { mouseClick } = await start({ coreUrl: core.url, internalToken: INTERNAL_TOKEN });
    const res = await postWrite('/input/mouse-click', CANONICAL, TICKET);
    expect(res.status).toBe(503);
    expect(res.json).toEqual({
      ok: false,
      phase: 'pre_execution',
      errorCode: 'write_channel_unavailable',
      reasonCode: 'E2E_WRITE_DISPATCH_DISABLED_TASK0',
    });
    expect(core.requests).toHaveLength(1);
    expect(mouseClick).not.toHaveBeenCalled();
  });

  it('409/404/不可达/非法响应/缺内部凭证全部 fail-closed 且 handler 0', async () => {
    core = await startFakeCore({
      status: 409,
      body: JSON.stringify({ errorCode: 'ticket_in_use', reasonCode: 'TICKET_ALREADY_REDEEMED' }),
    });
    let started = await start({ coreUrl: core.url, internalToken: INTERNAL_TOKEN });
    const conflict = await postWrite('/input/mouse-click', CANONICAL, TICKET);
    expect(conflict.status).toBe(409);
    expect(conflict.json).toMatchObject({ errorCode: 'ticket_in_use', reasonCode: 'TICKET_ALREADY_REDEEMED' });
    expect(started.mouseClick).not.toHaveBeenCalled();
    await channel!.close();
    channel = null;

    core.respond(404, JSON.stringify({ errorCode: 'ticket_not_found' }));
    started = await start({ coreUrl: core.url, internalToken: INTERNAL_TOKEN });
    const notFound = await postWrite('/input/mouse-click', CANONICAL, TICKET);
    expect(notFound.status).toBe(403);
    expect(notFound.json).toMatchObject({ errorCode: 'ticket_denied', reasonCode: 'TICKET_NOT_FOUND' });
    await channel!.close();
    channel = null;

    core.respond(200, JSON.stringify({ decision: 'allow', leaseUntil: 'bad' }));
    started = await start({ coreUrl: core.url, internalToken: INTERNAL_TOKEN });
    const malformed = await postWrite('/input/mouse-click', CANONICAL, TICKET);
    expect(malformed.status).toBe(503);
    expect(malformed.json).toMatchObject({
      errorCode: 'write_channel_unavailable',
      reasonCode: 'REDEEM_UNAVAILABLE',
    });

    // 不可达 core
    await channel!.close();
    channel = null;
    started = await start({ coreUrl: 'http://127.0.0.1:1', internalToken: INTERNAL_TOKEN });
    const unreachable = await postWrite('/input/mouse-click', CANONICAL, TICKET);
    expect(unreachable.status).toBe(503);
    expect(unreachable.json.reasonCode).toBe('REDEEM_UNAVAILABLE');

    // 缺内部凭证：不触达 core
    await channel!.close();
    channel = null;
    const before = core.requests.length;
    started = await start({ coreUrl: core.url });
    const noToken = await postWrite('/input/mouse-click', CANONICAL, TICKET);
    expect(noToken.status).toBe(503);
    expect(noToken.json.reasonCode).toBe('REDEEM_UNAVAILABLE');
    expect(core.requests.length).toBe(before);
    expect(started.mouseClick).not.toHaveBeenCalled();
  });

  it('同票重复请求由本地 seenTickets 拒绝 409 TICKET_IN_USE，不重复调用 core', async () => {
    core = await startFakeCore({
      status: 403,
      body: JSON.stringify({
        decision: 'deny',
        errorCode: 'ticket_denied',
        reasonCode: 'TICKET_CANCELLED',
      }),
    });
    const { mouseClick } = await start({ coreUrl: core.url, internalToken: INTERNAL_TOKEN });
    const first = await postWrite('/input/mouse-click', CANONICAL, TICKET);
    expect(first.status).toBe(403);
    expect(first.json.reasonCode).toBe('TICKET_CANCELLED');
    const second = await postWrite('/input/mouse-click', CANONICAL, TICKET);
    expect(second.status).toBe(409);
    expect(second.json).toMatchObject({ errorCode: 'ticket_in_use', reasonCode: 'TICKET_IN_USE' });
    expect(core.requests).toHaveLength(1);
    expect(mouseClick).not.toHaveBeenCalled();
  });
});
