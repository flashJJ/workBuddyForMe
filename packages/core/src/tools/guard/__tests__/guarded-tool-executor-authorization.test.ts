import { describe, expect, it, vi } from 'vitest';
import {
  normalizeDesktopAction,
  type ActionRequest,
} from '@wbfm/shared/schemas';
import { AttemptGrantStore, TicketStore } from '../../../services/action-tickets/index';
import type { ActionContext } from '../action-context';
import { buildServerActionContext } from '../action-context-builder';
import { authorizeAndExecuteToolCall } from '../guarded-tool-executor';

const NOW = 1_700_000_000_000;
const POLICY_HASH = 'p'.repeat(64);

function makeRequest(toolName: string, rawArgs: Record<string, unknown>): { request: ActionRequest; normalized: ReturnType<typeof normalizeDesktopAction> } {
  const normalized = normalizeDesktopAction(toolName, rawArgs, toolName.startsWith('browser_') ? { runId: 'run-1' } : undefined);
  if (!normalized.ok) throw new Error(normalized.message);
  const request: ActionRequest = {
    runId: 'run-1',
    taskScope: 'task-1',
    callId: 'call-1',
    target: { targetId: 'target-1', generation: 2, source: 'window' },
    action: {
      server: 'builtin',
      toolName,
      actionId: toolName,
      mode: 'default',
      risk: 'high',
      argsHash: normalized.argsHash,
      argsSummary: 'x=1',
    },
    requestedAt: new Date(NOW - 1_000).toISOString(),
    expiresAt: new Date(NOW + 1_000).toISOString(),
    policyVersion: 'v7.10-policy-1',
    policyHash: POLICY_HASH,
  };
  return { request, normalized };
}

function makeContext(toolName: string, rawArgs: Record<string, unknown>): { context: ActionContext; normalized: Extract<ReturnType<typeof normalizeDesktopAction>, { ok: true }> } {
  const { request, normalized } = makeRequest(toolName, rawArgs);
  if (!normalized.ok) throw new Error(normalized.message);
  const context = buildServerActionContext({
    request,
    attemptId: 'attempt-1',
    grantId: 'grant-1',
    args: normalized.normalized,
    providerIdentity: { kind: 'window', hwnd: '100' },
    approval: { approvedBy: 'user', scope: 'call' },
    source: 'task_loop',
    runGeneration: 1,
    stopEpoch: 1,
    issuedAt: NOW - 1_000,
    expiresAt: NOW + 1_000,
  });
  return { context, normalized };
}

function makeAuthorization(toolName: string, rawArgs: Record<string, unknown>) {
  const { context, normalized } = makeContext(toolName, rawArgs);
  const attemptGrants = new AttemptGrantStore({ now: () => NOW });
  const ticketStore = new TicketStore({ now: () => NOW, generateTicketId: () => 'ticket-guard-1' });
  attemptGrants.prepare({
    grantId: 'grant-1', runId: 'run-1', callId: 'call-1', attemptId: 'attempt-1', toolName,
    route: normalized.route, targetId: 'target-1', observationGeneration: 2, policyHash: POLICY_HASH,
    runGeneration: 1, stopEpoch: 1, argsHash: normalized.argsHash, issuedAt: NOW - 1_000, expiresAt: NOW + 10_000,
  });
  attemptGrants.approve('grant-1');
  return {
    context,
    normalized,
    authorization: {
      attemptGrants,
      ticketStore,
      revalidateTarget: vi.fn(() => ({ ok: true as const })),
      getRunState: () => ({ stopped: false, stopEpoch: 1, runGeneration: 1 }),
    },
  };
}

describe('v7.10 Task 2：ActionContext 服务端构造与 GuardedToolExecutor 最终拦截接线', () => {
  it('buildServerActionContext 显式构造字段，不含 ticketId，模型伪造字段无法进入', () => {
    const { context } = makeContext('mouse_click', { x: 1, y: 2 });
    expect(context).toMatchObject({
      runId: 'run-1', callId: 'call-1', attemptId: 'attempt-1', grantId: 'grant-1',
      toolName: 'mouse_click', argsHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      targetId: 'target-1', observationGeneration: 2, action: 'mouse_click', mode: 'default',
      risk: 'high', policyHash: POLICY_HASH, runGeneration: 1, stopEpoch: 1,
    });
    expect('ticketId' in context).toBe(false);
    expect(JSON.stringify(context)).not.toContain('ticketId');
    const forged = { ...makeRequest('mouse_click', { x: 1, y: 2 }).request, ticketId: 'forged' };
    expect(() => buildServerActionContext({
      request: forged as ActionRequest,
      attemptId: 'attempt-1', grantId: 'grant-1', args: { button: 'left', double: false, x: 1, y: 2 },
      providerIdentity: {}, approval: null, source: 'task_loop', runGeneration: 1, stopEpoch: 1,
      issuedAt: NOW, expiresAt: NOW + 1_000, policyHash: POLICY_HASH,
    })).toThrow(/ticketId/);
  });

  it('注入服务端授权链+受信 dispatch 时：授权成功交给 dispatch（含规范化/ticket），绝不调用裸 execute', async () => {
    const rawArgs = { y: 2, x: 1 };
    const { context, normalized, authorization } = makeAuthorization('mouse_click', rawArgs);
    const execute = vi.fn(async () => 'should-not-run');
    const dispatch = vi.fn(async (input: { normalized: { argsHash: string }; ticket: { state: string }; context: ActionContext }) =>
      `dispatched:${input.normalized.argsHash}:${input.ticket.state}:${input.context.callId}`);
    const result = await authorizeAndExecuteToolCall({
      toolName: 'mouse_click', rawArgs, context, authorization, dispatch, execute, now: () => NOW,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.result).toBe(`dispatched:${normalized.argsHash}:issued:call-1`);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(execute).not.toHaveBeenCalled();
  });

  it('授权后替换 args / 缺授权链 / dispatch 缺失时均阻止 dispatch 与 execute', async () => {
    const rawArgs = { x: 1, y: 2 };
    const { context, authorization } = makeAuthorization('mouse_click', rawArgs);
    const execute = vi.fn(async () => 'no');
    const dispatch = vi.fn(async () => 'no');
    const tampered = await authorizeAndExecuteToolCall({
      toolName: 'mouse_click', rawArgs: { x: 9, y: 9 }, context, authorization, dispatch, execute, now: () => NOW,
    });
    expect(tampered).toMatchObject({ ok: false, errorCode: 'desktop_args_mismatch' });
    expect(dispatch).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();

    const noDeps = await authorizeAndExecuteToolCall({
      toolName: 'mouse_click', rawArgs, context, execute, now: () => NOW,
    });
    expect(noDeps).toMatchObject({ ok: false, errorCode: 'desktop_write_unavailable' });

    const noDispatch = await authorizeAndExecuteToolCall({
      toolName: 'mouse_click', rawArgs, context, authorization, execute, now: () => NOW,
    });
    expect(noDispatch).toMatchObject({ ok: false, errorCode: 'desktop_write_unavailable' });
    expect(execute).not.toHaveBeenCalled();
  });
});
