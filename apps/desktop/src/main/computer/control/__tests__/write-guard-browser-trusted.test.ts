import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canonicalJson, normalizeDesktopAction } from '@wbfm/shared/schemas';
import {
  startComputerChannel,
  type ComputerChannel,
  type ComputerChannelHandlers,
} from '../../control-channel';

const INTERNAL = 'i'.repeat(64);
const TICKET = 'ticket-browser-trusted-01';

let channel: ComputerChannel | null = null;
let core: http.Server | null = null;

afterEach(async () => {
  await channel?.close();
  channel = null;
  await new Promise<void>((resolve) => {
    if (!core) return resolve();
    core.close(() => resolve());
  });
  core = null;
});

async function startAllowCore(): Promise<{ url: string; requests: string[] }> {
  const requests: string[] = [];
  core = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      requests.push(Buffer.concat(chunks).toString('utf8'));
      const body = JSON.stringify({ decision: 'allow', leaseUntil: Date.now() + 5_000 });
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
      res.end(body);
    });
  });
  await new Promise<void>((resolve) => core!.listen(0, '127.0.0.1', () => resolve()));
  const addr = core.address();
  if (!addr || typeof addr === 'string') throw new Error('core bind failed');
  return { url: `http://127.0.0.1:${addr.port}`, requests };
}

async function post(
  route: string,
  body: string,
): Promise<{ status: number; json: unknown }> {
  const res = await fetch(`${channel!.url}${route}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${channel!.token}`,
      'x-wbfm-action-ticket': TICKET,
    },
    body,
  });
  return { status: res.status, json: await res.json() };
}

describe('v7.10 Task 7：browser 写路由 canonical 受信任字段白名单', () => {
  it('browser_open 合法受信任字段放行；嵌套字段与其他路由注入仍拒绝', async () => {
    const coreInfo = await startAllowCore();
    const browserOpen = vi.fn(async () => ({ ok: true as const }));
    channel = await startComputerChannel({
      handlers: { browserOpen } as unknown as ComputerChannelHandlers,
      internalToken: INTERNAL,
      writeChannelPolicy: { state: 'dispatch_enabled', coreUrl: coreInfo.url },
    });
    const normalized = normalizeDesktopAction(
      'browser_open',
      { url: 'http://127.0.0.1:1/p' },
      { runId: 'run-b', policyDomains: { allow: ['127.0.0.1'], deny: [] } },
    );
    if (!normalized.ok) throw new Error(normalized.message);
    const accepted = await post(normalized.route, normalized.canonical);
    expect(accepted.status).toBe(200);
    expect(browserOpen).toHaveBeenCalledWith(expect.objectContaining({
      runId: 'run-b', url: 'http://127.0.0.1:1/p',
    }));

    const forged = canonicalJson({ x: 1, y: 2, button: 'left', double: false, runId: 'injected' });
    const rejected = await post('/input/mouse-click', forged);
    expect(rejected.status).toBe(422);
    expect(rejected.json).toMatchObject({
      errorCode: 'trusted_field_injected', phase: 'pre_execution',
    });

    const nested = canonicalJson({
      url: 'http://127.0.0.1:1/p', runId: 'run-b', allowDomains: [], denyDomains: [],
      meta: { ticketId: 'x' },
    });
    const nestedRejected = await post('/browser/open', nested);
    expect(nestedRejected.status).toBe(422);
    expect(nestedRejected.json).toMatchObject({ errorCode: 'trusted_field_injected' });
    expect(coreInfo.requests).toHaveLength(1);
  });
});
