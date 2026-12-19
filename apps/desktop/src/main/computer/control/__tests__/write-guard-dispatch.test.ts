import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeDesktopAction } from '@wbfm/shared/schemas';
import {
  startComputerChannel,
  type ComputerChannel,
  type ComputerChannelHandlers,
} from '../../control-channel';

const INTERNAL = 'i'.repeat(64);
const TICKET = 'ticket-dispatch-0001';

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

async function startFakeCore(status: number, body: unknown) {
  const requests: Array<{ url: string; body: string; token: string | undefined }> = [];
  core = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      requests.push({
        url: req.url ?? '',
        body: Buffer.concat(chunks).toString('utf8'),
        token: req.headers['x-wbfm-internal-token'] as string | undefined,
      });
      const payload = Buffer.from(JSON.stringify(body), 'utf8');
      res.writeHead(status, { 'content-type': 'application/json', 'content-length': payload.length });
      res.end(payload);
    });
  });
  await new Promise<void>((resolve) => core!.listen(0, '127.0.0.1', () => resolve()));
  const addr = core.address();
  if (!addr || typeof addr === 'string') throw new Error('core bind failed');
  return { url: `http://127.0.0.1:${addr.port}`, requests };
}

function normalizedClick() {
  const normalized = normalizeDesktopAction('mouse_click', { x: 1, y: 2 });
  if (!normalized.ok) throw new Error(normalized.message);
  return normalized;
}

async function startChannel(coreUrl: string, handlers: Record<string, unknown>) {
  channel = await startComputerChannel({
    handlers: handlers as unknown as ComputerChannelHandlers,
    internalToken: INTERNAL,
    writeChannelPolicy: { state: 'dispatch_enabled', coreUrl },
  });
  return channel;
}

describe('v7.10 Task 4：dispatch_enabled 写路由在线 redeem 后执行真实 handler', () => {
  it('在线 redeem allow 且 lease 有效：执行 handler 并 200 {ok:true}；票头/内部令牌/信封正确', async () => {
    const fakeCore = await startFakeCore(200, { decision: 'allow', leaseUntil: Date.now() + 5_000 });
    const mouseClick = vi.fn(async () => ({ ok: true as const }));
    const started = await startChannel(fakeCore.url, { mouseClick });
    const normalized = normalizedClick();
    const res = await fetch(`${started.url}${normalized.route}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${started.token}`,
        'x-wbfm-action-ticket': TICKET,
      },
      body: normalized.canonical,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(mouseClick).toHaveBeenCalledTimes(1);
    expect(mouseClick).toHaveBeenCalledWith(
      expect.objectContaining({ button: 'left', double: false, x: 1, y: 2 }),
    );
    expect(fakeCore.requests).toHaveLength(1);
    expect(fakeCore.requests[0]!.url).toBe('/api/internal/v1/action-tickets/redeem');
    expect(fakeCore.requests[0]!.token).toBe(INTERNAL);
    const envelope = JSON.parse(fakeCore.requests[0]!.body) as Record<string, unknown>;
    expect(envelope).toEqual({
      ticketId: TICKET,
      route: normalized.route,
      bodyHash: normalized.argsHash,
    });
  });

  it('handler 抛错返回 500 post_dispatch（core 保守归 outcome_unknown）；redeem deny/lease 过期不调用 handler', async () => {
    const throwingCore = await startFakeCore(200, { decision: 'allow', leaseUntil: Date.now() + 5_000 });
    const failing = vi.fn(async () => { throw new Error('side effect failed'); });
    const started = await startChannel(throwingCore.url, { mouseClick: failing });
    const normalized = normalizedClick();
    const res500 = await fetch(`${started.url}${normalized.route}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${started.token}`,
        'x-wbfm-action-ticket': TICKET,
      },
      body: normalized.canonical,
    });
    expect(res500.status).toBe(500);
    expect(await res500.json()).toEqual({
      ok: false,
      phase: 'post_dispatch',
      errorCode: 'write_post_dispatch_failed',
      reasonCode: 'WRITE_POST_DISPATCH_FAILED',
    });
    expect(failing).toHaveBeenCalledTimes(1);

    await channel?.close();
    const denyCore = await startFakeCore(403, {
      decision: 'deny',
      errorCode: 'ticket_denied',
      reasonCode: 'TARGET_STALE',
    });
    const never = vi.fn(async () => ({ ok: true as const }));
    const denyChannel = await startChannel(denyCore.url, { mouseClick: never });
    const denied = await fetch(`${denyChannel.url}${normalized.route}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${denyChannel.token}`,
        'x-wbfm-action-ticket': TICKET,
      },
      body: normalized.canonical,
    });
    expect(denied.status).toBe(403);
    expect(await denied.json()).toEqual({
      ok: false,
      phase: 'pre_execution',
      errorCode: 'ticket_denied',
      reasonCode: 'TARGET_STALE',
    });
    expect(never).not.toHaveBeenCalled();

    await channel?.close();
    const expiredCore = await startFakeCore(200, { decision: 'allow', leaseUntil: Date.now() - 1 });
    const expired = await startChannel(expiredCore.url, { mouseClick: never });
    const resExpired = await fetch(`${expired.url}${normalized.route}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${expired.token}`,
        'x-wbfm-action-ticket': TICKET,
      },
      body: normalized.canonical,
    });
    expect(resExpired.status).toBe(503);
    expect(await resExpired.json()).toEqual({
      ok: false,
      phase: 'pre_execution',
      errorCode: 'write_channel_unavailable',
      reasonCode: 'LEASE_EXPIRED',
    });
    expect(never).not.toHaveBeenCalled();
  });

  it('缺票头/非 canonical 在 redeem 前拒绝，零 handler、零 core 请求', async () => {
    const fakeCore = await startFakeCore(200, { decision: 'allow', leaseUntil: Date.now() + 5_000 });
    const mouseClick = vi.fn(async () => ({ ok: true as const }));
    const started = await startChannel(fakeCore.url, { mouseClick });
    const normalized = normalizedClick();
    const missing = await fetch(`${started.url}${normalized.route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${started.token}` },
      body: normalized.canonical,
    });
    expect(missing.status).toBe(403);
    expect(await missing.json()).toMatchObject({ errorCode: 'ticket_required', phase: 'pre_execution' });

    const nonCanonical = await fetch(`${started.url}${normalized.route}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${started.token}`,
        'x-wbfm-action-ticket': TICKET,
      },
      body: JSON.stringify({ y: 2, x: 1 }),
    });
    expect(nonCanonical.status).toBe(422);
    expect(await nonCanonical.json()).toMatchObject({
      errorCode: 'non_canonical_body',
      phase: 'pre_execution',
    });
    expect(fakeCore.requests).toHaveLength(0);
    expect(mouseClick).not.toHaveBeenCalled();
  });

  it('v7.10 Task 5：本地急停 stop epoch 在 redeem 窗口内变化 → 403 ticket_denied pre_execution，不调用 handler', async () => {
    const fakeCore = await startFakeCore(200, { decision: 'allow', leaseUntil: Date.now() + 5_000 });
    const handler = vi.fn(async () => ({ ok: true as const }));
    let calls = 0;
    channel = await startComputerChannel({
      handlers: { mouseClick: handler } as unknown as ComputerChannelHandlers,
      internalToken: INTERNAL,
      writeChannelPolicy: { state: 'dispatch_enabled', coreUrl: fakeCore.url },
      localStopEpoch: () => (++calls === 1 ? 0 : 1),
    });
    const normalized = normalizedClick();
    const res = await fetch(`${channel.url}${normalized.route}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${channel.token}`,
        'x-wbfm-action-ticket': TICKET,
      },
      body: normalized.canonical,
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      ok: false,
      phase: 'pre_execution',
      errorCode: 'ticket_denied',
      reasonCode: 'STOP_EPOCH_CHANGED',
    });
    expect(handler).not.toHaveBeenCalled();
    expect(calls).toBe(2);
  });

  it('v7.10 Task 5：输入队列在 nut-js 前拒绝（停止/超租约）→ pre_execution 而非 post_dispatch', async () => {
    const fakeCore = await startFakeCore(200, { decision: 'allow', leaseUntil: Date.now() + 5_000 });
    const aborted = vi.fn(async () => {
      const error = new Error('input_aborted') as Error & { status?: number; code?: string };
      error.status = 409;
      error.code = 'input_aborted';
      throw error;
    });
    const started = await startChannel(fakeCore.url, { mouseClick: aborted });
    const normalized = normalizedClick();
    const res = await fetch(`${started.url}${normalized.route}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${started.token}`,
        'x-wbfm-action-ticket': TICKET,
      },
      body: normalized.canonical,
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      ok: false,
      phase: 'pre_execution',
      errorCode: 'write_channel_unavailable',
      reasonCode: 'INPUT_ABORTED',
    });
  });

  it('v7.10 Task 5：onWriteLease 在 handler 调用前收到 redeem leaseUntil（输入队列 deadline 同源）', async () => {
    const leaseUntil = Date.now() + 5_000;
    const fakeCore = await startFakeCore(200, { decision: 'allow', leaseUntil });
    const leases: number[] = [];
    const handler = vi.fn(async () => ({ ok: true as const }));
    channel = await startComputerChannel({
      handlers: { mouseClick: handler } as unknown as ComputerChannelHandlers,
      internalToken: INTERNAL,
      writeChannelPolicy: { state: 'dispatch_enabled', coreUrl: fakeCore.url },
      onWriteLease: (until) => leases.push(until),
    });
    const normalized = normalizedClick();
    const res = await fetch(`${channel.url}${normalized.route}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${channel.token}`,
        'x-wbfm-action-ticket': TICKET,
      },
      body: normalized.canonical,
    });
    expect(res.status).toBe(200);
    expect(leases).toEqual([leaseUntil]);
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
