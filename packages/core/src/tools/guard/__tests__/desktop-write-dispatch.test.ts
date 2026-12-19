import { describe, expect, it, vi } from 'vitest';
import { normalizeDesktopAction } from '@wbfm/shared/schemas';
import { TicketStore } from '../../../services/action-tickets/index';
import { createActionContext } from '../action-context';
import { createDesktopActionDispatch } from '../desktop-write-dispatch';
import type { GuardedToolDispatchInput } from '../guarded-tool-executor';
import { executeGatedDesktopAction } from '../../../agent/desktop-action/gated-desktop-execution';
import {
  NOW,
  makeDesktopRuntime,
  makeGateMeta,
  makeTool,
  makeToolCtx,
} from '../../../agent/desktop-action/__tests__/fixtures';

function setupDispatchInput(): GuardedToolDispatchInput {
  const normalized = normalizeDesktopAction('mouse_click', { x: 1, y: 2 });
  if (!normalized.ok) throw new Error(normalized.message);
  const context = createActionContext({
    runId: 'run-1', parentRunId: null, callId: 'call-1', attemptId: 'attempt-1', grantId: 'grant-1',
    toolName: 'mouse_click', source: 'task_loop', server: 'builtin',
    args: normalized.normalized, argsHash: normalized.argsHash, targetId: 'target-1',
    observationGeneration: 1, providerIdentity: { kind: 'window' },
    action: 'mouse_click', mode: 'default', risk: 'high', origin: 'desktop', pathRoots: [],
    policyVersion: 'v7.10-policy-1', policyHash: 'p'.repeat(64),
    issuedAt: NOW - 1_000, expiresAt: NOW + 1_000, runGeneration: 1, stopEpoch: 1, approval: null,
  });
  const store = new TicketStore({
    now: () => NOW,
    generateTicketId: () => `ticket-dispatch-${Math.random().toString(36).slice(2, 12)}`,
  });
  const ticket = store.issue({
    grantId: 'grant-1', runId: 'run-1', callId: 'call-1', attemptId: 'attempt-1',
    route: normalized.route, bodyHash: normalized.argsHash, targetId: 'target-1',
    observationGeneration: 1, stopEpoch: 1, runGeneration: 1,
    issuedAt: NOW, expiresAt: NOW + 10_000,
  });
  return { normalized, ticket, context };
}

describe('v7.10 Task 4：真实写 dispatch 传输/归类（不重试、保守 outcome_unknown）', () => {
  it('成功：经 canonical body + 票头发送并归类 succeeded', async () => {
    const dispatchWrite = vi.fn(async () => ({ status: 200, bodyText: JSON.stringify({ ok: true }) }));
    const dispatch = createDesktopActionDispatch({ channel: { dispatchWrite }, now: () => NOW });
    const input = setupDispatchInput();
    const result = await dispatch(input);
    expect(result).toMatchObject({ ok: true, summary: '已执行' });
    expect(dispatchWrite).toHaveBeenCalledTimes(1);
    expect(dispatchWrite).toHaveBeenCalledWith({
      route: input.normalized.route,
      canonicalBody: input.normalized.canonical,
      ticketId: input.ticket.ticketId,
    });
  });

  it('pre_execution 错误/连接拒绝/参数漂移返回未执行；连接中断或 200 非 ok 抛 outcome_unknown', async () => {
    const pre = createDesktopActionDispatch({
      channel: {
        dispatchWrite: async () => ({
          status: 403,
          bodyText: JSON.stringify({ ok: false, phase: 'pre_execution', errorCode: 'ticket_denied', reasonCode: 'TARGET_STALE' }),
        }),
      },
      now: () => NOW,
    });
    expect(await pre(setupDispatchInput())).toMatchObject({ ok: false, summary: '未执行：ticket_denied' });

    const refused = createDesktopActionDispatch({
      channel: { dispatchWrite: async () => ({ connectionRefused: true }) },
      now: () => NOW,
    });
    expect(await refused(setupDispatchInput())).toMatchObject({
      ok: false,
      summary: '未执行：WRITE_CONNECTION_REFUSED',
    });

    const unknown = createDesktopActionDispatch({
      channel: { dispatchWrite: async () => ({ status: 200, bodyText: JSON.stringify({ ok: false }) }) },
      now: () => NOW,
    });
    await expect(unknown(setupDispatchInput())).rejects.toThrow('结果未知');

    const transportLost = createDesktopActionDispatch({
      channel: { dispatchWrite: async () => ({}) },
      now: () => NOW,
    });
    await expect(transportLost(setupDispatchInput())).rejects.toThrow('结果未知');

    const infoMissing = createDesktopActionDispatch({
      channel: { dispatchWrite: async () => ({ preDispatchError: 'channel_info_unavailable' as const }) },
      now: () => NOW,
    });
    expect(await infoMissing(setupDispatchInput())).toMatchObject({
      ok: false,
      summary: '未执行：CHANNEL_INFO_UNAVAILABLE',
    });

    const dispatchWrite = vi.fn(async () => ({ status: 200, bodyText: '{"ok":true}' }));
    const tampered = setupDispatchInput();
    const mismatched = await createDesktopActionDispatch({ channel: { dispatchWrite } })({
      ...tampered,
      context: { ...tampered.context, attemptId: 'attempt-other' },
    });
    expect(mismatched).toMatchObject({ ok: false, summary: '未执行：TICKET_BINDING_MISMATCH' });
    expect(dispatchWrite).not.toHaveBeenCalled();
  });

  it('fetch 前提交点钩子：成功按序 commit→dispatch 且 grant→succeeded；钩子失败禁止 fetch 并取消票', async () => {
    const gate = makeGateMeta('mouse_click', { x: 5, y: 6 });
    const order: string[] = [];
    const fixture = makeDesktopRuntime({
      dispatchImpl: async () => {
        order.push('dispatch');
        return { ok: true, output: 'ok', summary: '已执行' };
      },
    });
    const okRecord = await executeGatedDesktopAction({
      entry: 'task_loop',
      tool: makeTool('mouse_click'),
      rawArgs: { x: 5, y: 6 },
      toolCtx: makeToolCtx(),
      gate,
      scope: {
        runId: 'run-1', runGeneration: 1, stopEpoch: 1, source: 'task_loop',
        beforeDispatch: async ({ normalized, ticket, context }) => {
          order.push('commit');
          expect(normalized.toolName).toBe('mouse_click');
          expect(ticket.state).toBe('issued');
          expect(context.runId).toBe('run-1');
          return { ok: true };
        },
      },
      runtime: fixture.runtime,
      now: () => NOW,
    });
    expect(order).toEqual(['commit', 'dispatch']);
    expect(okRecord).toMatchObject({ outcome: 'succeeded', dispatched: true, grantState: 'succeeded' });

    const blockedFixture = makeDesktopRuntime();
    const blocked = await executeGatedDesktopAction({
      entry: 'task_loop',
      tool: makeTool('mouse_click'),
      rawArgs: { x: 5, y: 6 },
      toolCtx: makeToolCtx(),
      gate,
      scope: {
        runId: 'run-1', runGeneration: 1, stopEpoch: 1, source: 'task_loop',
        beforeDispatch: () => ({ ok: false, reasonCode: 'DISPATCH_MARKER_PERSIST_FAILED' }),
      },
      runtime: blockedFixture.runtime,
      now: () => NOW,
    });
    expect(blockedFixture.dispatch).not.toHaveBeenCalled();
    expect(blocked).toMatchObject({ outcome: 'failed', dispatched: false, grantState: 'failed' });
    expect(blocked.result.summary).toContain('desktop_dispatch_blocked');
  });
});
