import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import {
  parseRedeemResponse,
  redeemActionTicket,
} from '../redeem-client';

const TOKEN = 'k'.repeat(64);
const TICKET = 'A'.repeat(22);
const BODY_HASH = 'a'.repeat(64);

let server: http.Server | null = null;

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;
  }
});

async function startCore(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
): Promise<string> {
  server = http.createServer(handler);
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('listen failed');
  return `http://127.0.0.1:${addr.port}`;
}

describe('v7.10 Task 0：desktop 内部 redeem client 严格协议（TR-0.3）', () => {
  it('parseRedeemResponse 仅接受严格 allow/deny/409/404 信封，其余一律 unavailable', () => {
    expect(parseRedeemResponse(200, '{"decision":"allow","leaseUntil":1000}')).toEqual({
      kind: 'allow',
      leaseUntil: 1000,
    });
    expect(
      parseRedeemResponse(
        403,
        '{"decision":"deny","errorCode":"ticket_denied","reasonCode":"TICKET_EXPIRED"}',
      ),
    ).toEqual({ kind: 'deny', reasonCode: 'TICKET_EXPIRED' });
    expect(
      parseRedeemResponse(
        409,
        '{"errorCode":"ticket_in_use","reasonCode":"TICKET_ALREADY_REDEEMED"}',
      ),
    ).toEqual({ kind: 'in_use', reasonCode: 'TICKET_ALREADY_REDEEMED' });
    expect(parseRedeemResponse(404, '{"errorCode":"ticket_not_found"}')).toEqual({
      kind: 'not_found',
    });

    const bad: Array<[number, string]> = [
      [200, '{"decision":"allow","leaseUntil":1,"extra":true}'],
      [200, '{"decision":"allow","leaseUntil":0}'],
      [200, '{"decision":"allow","leaseUntil":1.5}'],
      [200, '{"decision":"allow","leaseUntil":"1"}'],
      [200, '{"decision":"deny"}'],
      [200, 'not json'],
      [200, '{"decision":"allow","leaseUntil":1,"decision":"allow"}'],
      [403, '{"decision":"deny","errorCode":"ticket_denied"}'],
      [403, '{"decision":"deny","errorCode":"other","reasonCode":"X"}'],
      [403, '{"decision":"deny","errorCode":"ticket_denied","reasonCode":"bad code"}'],
      [409, '{"errorCode":"ticket_in_use"}'],
      [404, '{"errorCode":"other"}'],
      [401, '{"errorCode":"internal_unauthorized"}'],
      [500, '{"errorCode":"internal_error"}'],
      [302, '{"decision":"allow","leaseUntil":1}'],
    ];
    for (const [status, body] of bad) {
      expect(parseRedeemResponse(status, body), `${status}:${body}`).toEqual({
        kind: 'unavailable',
        reasonCode: 'REDEEM_UNAVAILABLE',
      });
    }
  });

  it('回环 node:http 调用：正确路径/内部凭证头/信封，无公开 token/浏览器头', async () => {
    const captured: Array<{ headers: http.IncomingHttpHeaders; url?: string; body: string }> = [];
    const url = await startCore((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        captured.push({
          headers: req.headers,
          url: req.url,
          body: Buffer.concat(chunks).toString('utf8'),
        });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"decision":"allow","leaseUntil":5000}');
      });
    });
    const result = await redeemActionTicket({
      coreUrl: url,
      internalToken: TOKEN,
      envelope: { ticketId: TICKET, route: '/input/mouse-click', bodyHash: BODY_HASH },
    });
    expect(result).toEqual({ kind: 'allow', leaseUntil: 5000 });
    expect(captured).toHaveLength(1);
    expect(captured[0]!.url).toBe('/api/internal/v1/action-tickets/redeem');
    expect(captured[0]!.headers['x-wbfm-internal-token']).toBe(TOKEN);
    expect(captured[0]!.headers['x-wbfm-token']).toBeUndefined();
    expect(captured[0]!.headers['sec-fetch-mode']).toBeUndefined();
    expect(captured[0]!.headers.origin).toBeUndefined();
    expect(JSON.parse(captured[0]!.body)).toEqual({
      ticketId: TICKET,
      route: '/input/mouse-click',
      bodyHash: BODY_HASH,
    });
  });

  it('非回环 URL/弱凭证/非法信封直接 unavailable 且不发网络请求', async () => {
    const cases: Array<[string, string, { ticketId: string; route: string; bodyHash: string }]> = [
      ['http://192.168.1.15:4321', TOKEN, { ticketId: TICKET, route: '/r', bodyHash: BODY_HASH }],
      ['https://127.0.0.1:4321', TOKEN, { ticketId: TICKET, route: '/r', bodyHash: BODY_HASH }],
      ['http://127.0.0.1', TOKEN, { ticketId: TICKET, route: '/r', bodyHash: BODY_HASH }],
      ['http://127.0.0.1:4321/path', TOKEN, { ticketId: TICKET, route: '/r', bodyHash: BODY_HASH }],
      ['http://127.0.0.1:4321', 'short', { ticketId: TICKET, route: '/r', bodyHash: BODY_HASH }],
      ['http://127.0.0.1:4321', TOKEN, { ticketId: 'short', route: '/r', bodyHash: BODY_HASH }],
      ['http://127.0.0.1:4321', TOKEN, { ticketId: TICKET, route: 'r', bodyHash: BODY_HASH }],
      ['http://127.0.0.1:4321', TOKEN, { ticketId: TICKET, route: '/r', bodyHash: 'zz' }],
    ];
    for (const [coreUrl, internalToken, envelope] of cases) {
      const result = await redeemActionTicket({ coreUrl, internalToken, envelope });
      expect(result, coreUrl).toEqual({ kind: 'unavailable', reasonCode: 'REDEEM_UNAVAILABLE' });
    }
  });

  it('响应超限/超时/连接中断/非 JSON 均 unavailable（不重试、不泄露错误）', async () => {
    const bigUrl = await startCore((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(`{"decision":"allow","leaseUntil":1,"pad":"${'x'.repeat(9000)}"}`);
    });
    const big = await redeemActionTicket({
      coreUrl: bigUrl,
      internalToken: TOKEN,
      envelope: { ticketId: TICKET, route: '/r', bodyHash: BODY_HASH },
    });
    expect(big.kind).toBe('unavailable');
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;

    const slowUrl = await startCore((_req, res) => {
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"decision":"allow","leaseUntil":1}');
      }, 300);
    });
    const slow = await redeemActionTicket({
      coreUrl: slowUrl,
      internalToken: TOKEN,
      envelope: { ticketId: TICKET, route: '/r', bodyHash: BODY_HASH },
      timeoutMs: 50,
    });
    expect(slow.kind).toBe('unavailable');
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;

    const broken = await startCore((_req, res) => {
      res.writeHead(403, { 'content-type': 'application/json' });
      res.end('<html>oops</html>');
    });
    const brokenResult = await redeemActionTicket({
      coreUrl: broken,
      internalToken: TOKEN,
      envelope: { ticketId: TICKET, route: '/r', bodyHash: BODY_HASH },
    });
    expect(brokenResult.kind).toBe('unavailable');

    const dead = await redeemActionTicket({
      coreUrl: 'http://127.0.0.1:1',
      internalToken: TOKEN,
      envelope: { ticketId: TICKET, route: '/r', bodyHash: BODY_HASH },
      timeoutMs: 200,
    });
    expect(dead).toEqual({ kind: 'unavailable', reasonCode: 'REDEEM_UNAVAILABLE' });
  });
});
