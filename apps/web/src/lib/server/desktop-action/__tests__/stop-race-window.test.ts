import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import {
  INTERNAL_CONTROL_TOKEN_HEADER,
  normalizeDesktopAction,
  SpatialTargetRegistry,
  type SpatialTarget,
} from '@wbfm/shared/schemas';
import { createDesktopActionDispatch } from '@wbfm/core/tools';
import { DesktopRunControlRegistry, TicketStore } from '@wbfm/core/services';
import { createActionTicketRedeemHandler } from '../../internal/internal-action-ticket-redeem';
import { createDesktopActionRedeemRecheck } from '../index';

const TOKEN = 'i'.repeat(64);
const servers: Server[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

function listen(server: Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve(typeof address === 'object' && address ? address.port : 0);
    });
  });
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let raw = '';
    request.on('data', (chunk) => { raw += String(chunk); });
    request.on('end', () => resolve(raw));
  });
}

function verifiedTarget(now: number): SpatialTarget {
  return {
    targetId: 'uia:100', observationGeneration: 1,
    providerIdentity: { provider: 'uia', windowHandle: '100', processId: 42, uiaPath: 'window' },
    kind: 'window', verificationState: 'verified', actionable: false, confidence: 0.8,
    targetRect: {
      space: 'physicalGlobal', x: 0, y: 0, width: 800, height: 600,
      displayId: 'main', scaleFactor: 1, geometryVersion: 1, observedAt: now,
    },
    approachAnchor: null, observedAt: now, expiresAt: now + 60_000,
  };
}

/** v7.10 Task 5：真实 HTTP 链路（core dispatch → desktop 写端点 → core 内部 redeem）竞态注入 */
describe('v7.10 Task 5：远端 stop 在 redeem allow 后 ≤1000ms 窗口内注入（真机 HTTP 链路）', () => {
  it('allow 后注入 stopAll：在租约窗口内如实执行并记录成功；stop 后新 redeem 被 STOP_EPOCH_CHANGED 拒绝；post_dispatch 失败记 outcome_unknown', async () => {
    const now = Date.now();
    const registry = new SpatialTargetRegistry();
    expect(registry.upsert(verifiedTarget(now), now).ok).toBe(true);
    const store = new TicketStore();
    const runControl = new DesktopRunControlRegistry();
    const recheck = createDesktopActionRedeemRecheck({
      registry, runControl, now: () => Date.now(),
    });
    const redeemHandler = createActionTicketRedeemHandler({
      store, recheck, getExpectedToken: () => TOKEN, audit: null,
    });
    const redeemServer = createServer(async (request, response) => {
      const raw = await readBody(request);
      const webRequest = new Request('http://127.0.0.1/api/internal/v1/action-tickets/redeem', {
        method: 'POST',
        headers: { 'content-type': 'application/json', [INTERNAL_CONTROL_TOKEN_HEADER]: TOKEN },
        body: raw,
      });
      const webResponse = await redeemHandler(webRequest);
      response.writeHead(webResponse.status, { 'content-type': 'application/json' });
      response.end(await webResponse.text());
    });
    servers.push(redeemServer);
    const redeemPort = await listen(redeemServer);
    const redeemUrl = `http://127.0.0.1:${redeemPort}/api/internal/v1/action-tickets/redeem`;

    // 场景参数：mode=ok 执行成功；mode=post_dispatch_500 已派发后服务端抛错（结果未知）
    let mode: 'ok' | 'post_dispatch_500' = 'ok';
    const race: Array<{
      allowAt: number; stopAt: number; handlerAt: number; leaseUntil: number; bodyHash: string;
    }> = [];
    let desktopCalls = 0;
    const desktopServer = createServer(async (request: IncomingMessage, response: ServerResponse) => {
      desktopCalls += 1;
      const raw = await readBody(request);
      const ticketId = String(request.headers['x-wbfm-action-ticket'] ?? '');
      const route = request.url ?? '/';
      const bodyHash = createHash('sha256').update(raw, 'utf8').digest('hex');
      const redeem = await fetch(redeemUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', [INTERNAL_CONTROL_TOKEN_HEADER]: TOKEN },
        body: JSON.stringify({ ticketId, route, bodyHash }),
      });
      const redeemJson = (await redeem.json()) as { decision?: string; leaseUntil?: number };
      if (redeem.status !== 200 || redeemJson.decision !== 'allow') {
        response.writeHead(403, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ ok: false, phase: 'pre_execution', errorCode: 'ticket_denied' }));
        return;
      }
      const allowAt = Date.now();
      const leaseUntil = redeemJson.leaseUntil ?? 0;
      // 关键注入点：redeem 已 allow、nut-js handler 尚未调用 → 远端 /api/tasks/stop-all 到达
      runControl.stopAll();
      const stopAt = Date.now();
      const handlerAt = Date.now();
      race.push({ allowAt, stopAt, handlerAt, leaseUntil, bodyHash });
      if (mode === 'post_dispatch_500') {
        response.writeHead(500, { 'content-type': 'application/json' });
        response.end(JSON.stringify({
          ok: false, phase: 'post_dispatch', errorCode: 'write_channel_unavailable',
          reasonCode: 'TOOL_EXECUTION_FAILED',
        }));
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ ok: true }));
    });
    servers.push(desktopServer);
    const desktopPort = await listen(desktopServer);
    const desktopUrl = `http://127.0.0.1:${desktopPort}`;

    const normalized = normalizeDesktopAction('mouse_click', { x: 10, y: 20 });
    expect(normalized.ok).toBe(true);
    if (!normalized.ok) return;
    const dispatch = createDesktopActionDispatch({
      channel: {
        dispatchWrite: async ({ route, canonicalBody, ticketId }) => {
          const res = await fetch(`${desktopUrl}${route}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-wbfm-action-ticket': ticketId },
            body: canonicalBody,
          });
          return { status: res.status, bodyText: await res.text() };
        },
      },
    });

    // 场景一：窗口内 stop 已到达，但请求已在 allow 后 → 如实执行成功（残余 ≤1000ms 登记，不谎称未执行）
    const state1 = runControl.beginRun('chat-race-1');
    const ticket1 = store.issue({
      ticketId: 'tk-race-1', grantId: 'g-race-1', runId: 'chat-race-1', callId: 'c-race-1',
      attemptId: 'a-race-1', route: normalized.route, bodyHash: normalized.argsHash,
      targetId: 'uia:100', observationGeneration: 1,
      stopEpoch: state1.stopEpoch, runGeneration: state1.runGeneration,
    });
    const result1 = await dispatch({
      normalized,
      ticket: ticket1,
      context: { runId: 'chat-race-1', callId: 'c-race-1', attemptId: 'a-race-1', grantId: 'g-race-1' } as never,
    });
    expect(result1).toMatchObject({ ok: true, summary: '已执行' });
    expect(desktopCalls).toBe(1);
    expect(race).toHaveLength(1);
    expect(race[0]!.bodyHash).toBe(normalized.argsHash);
    expect(race[0]!.stopAt - race[0]!.allowAt).toBeLessThanOrEqual(1_000);
    expect(race[0]!.handlerAt - race[0]!.allowAt).toBeLessThanOrEqual(1_000);
    expect(race[0]!.leaseUntil - race[0]!.allowAt).toBeLessThanOrEqual(1_000);
    expect(race[0]!.leaseUntil).toBeGreaterThanOrEqual(race[0]!.stopAt);
    expect(store.get('tk-race-1')?.state).toBe('redeemed');
    expect(runControl.get('chat-race-1')).toMatchObject({ stopped: true, stopEpoch: 2 });

    // stop 之后的新 redeem 必须被拒绝（只有窗口内那张已 allow 的票是接受残余）
    const laterTicket = store.issue({
      ticketId: 'tk-race-late', grantId: 'g-late', runId: 'chat-race-1', callId: 'c-late',
      attemptId: 'a-late', route: normalized.route, bodyHash: normalized.argsHash,
      targetId: 'uia:100', observationGeneration: 1,
      stopEpoch: 1, runGeneration: 1,
    });
    const late = await fetch(redeemUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [INTERNAL_CONTROL_TOKEN_HEADER]: TOKEN },
      body: JSON.stringify({
        ticketId: laterTicket.ticketId, route: normalized.route, bodyHash: normalized.argsHash,
      }),
    });
    expect(late.status).toBe(403);
    expect(await late.json()).toMatchObject({
      decision: 'deny', errorCode: 'ticket_denied', reasonCode: 'STOP_EPOCH_CHANGED',
    });

    // 场景二：窗口内 stop 后 handler 执行失败（post_dispatch 500）→ 结果未知，不谎称取消/未执行且不自动重试
    mode = 'post_dispatch_500';
    const state2 = runControl.beginRun('chat-race-2');
    const ticket2 = store.issue({
      ticketId: 'tk-race-2', grantId: 'g-race-2', runId: 'chat-race-2', callId: 'c-race-2',
      attemptId: 'a-race-2', route: normalized.route, bodyHash: normalized.argsHash,
      targetId: 'uia:100', observationGeneration: 1,
      stopEpoch: state2.stopEpoch, runGeneration: state2.runGeneration,
    });
    await expect(dispatch({
      normalized,
      ticket: ticket2,
      context: { runId: 'chat-race-2', callId: 'c-race-2', attemptId: 'a-race-2', grantId: 'g-race-2' } as never,
    })).rejects.toThrow(/结果未知/);
    expect(desktopCalls).toBe(2); // 不自动重试
    expect(race[1]!.stopAt - race[1]!.allowAt).toBeLessThanOrEqual(1_000);
    const outcome = store.markOutcomeUnknown('tk-race-2');
    expect(outcome.ok).toBe(true);
    expect(store.get('tk-race-2')?.state).toBe('outcome_unknown');
    expect(runControl.get('chat-race-2')).toMatchObject({ stopped: true, stopEpoch: 2 });
  }, 15_000);
});
