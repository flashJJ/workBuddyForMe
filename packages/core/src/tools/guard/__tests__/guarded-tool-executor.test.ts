import { describe, expect, it, vi } from 'vitest';
import { DESKTOP_WRITE_TOOLS } from '../../../governance/policy';
import {
  createActionContext,
  type ActionContext,
  type CreateActionContextInput,
} from '../action-context';
import {
  authorizeAndExecuteToolCall,
  createGuardedToolExecutor,
} from '../guarded-tool-executor';

function validContext(
  toolName: string,
  overrides: Partial<CreateActionContextInput> = {},
): ActionContext {
  return createActionContext({
    runId: 'run-1',
    parentRunId: null,
    callId: 'call-1',
    attemptId: 'attempt-1',
    grantId: 'grant-1',
    toolName,
    source: 'task_loop',
    server: 'builtin',
    args: { x: 1 },
    argsHash: 'c'.repeat(64),
    targetId: 'target-1',
    observationGeneration: 1,
    providerIdentity: { kind: 'window', hwnd: '100' },
    action: 'click',
    mode: 'confirm_each',
    risk: 'high',
    origin: 'desktop',
    pathRoots: [],
    policyVersion: '1',
    policyHash: 'd'.repeat(64),
    issuedAt: 1_000,
    expiresAt: 2_000,
    runGeneration: 1,
    stopEpoch: 1,
    approval: { approvedBy: 'user', scope: 'call' },
    ...overrides,
  });
}

describe('v7.10 Task 0：GuardedToolExecutor 默认拒绝骨架', () => {
  it('全部桌面写工具无 context 时返回 action_context_required 且绝不调用 execute', async () => {
    for (const toolName of DESKTOP_WRITE_TOOLS) {
      const execute = vi.fn(async () => 'should-not-run');
      for (const context of [undefined, null]) {
        const result = await authorizeAndExecuteToolCall({
          toolName,
          rawArgs: { x: 1 },
          context,
          execute,
        });
        expect(result).toMatchObject({ ok: false, errorCode: 'action_context_required' });
        if (!result.ok) expect(result.message).toContain(toolName);
      }
      expect(execute).not.toHaveBeenCalled();
    }
  });

  it('window_focus/browser_open/browser_close 等携带合法 context 仍 desktop_write_unavailable 且不调用 execute', async () => {
    const keyTools = ['window_focus', 'browser_open', 'browser_click', 'browser_type', 'browser_close'];
    for (const toolName of DESKTOP_WRITE_TOOLS) {
      const execute = vi.fn(async () => 'should-not-run');
      const context = validContext(toolName);
      const result = await authorizeAndExecuteToolCall({
        toolName,
        rawArgs: { x: 1 },
        context,
        execute,
        now: () => 1_500,
      });
      expect(result, toolName).toMatchObject({
        ok: false,
        errorCode: 'desktop_write_unavailable',
      });
      expect(execute, toolName).not.toHaveBeenCalled();
    }
    expect(keyTools.every((name) => (DESKTOP_WRITE_TOOLS as readonly string[]).includes(name))).toBe(
      true,
    );
  });

  it('过期、工具名不匹配、结构非法或含 ticketId 的 context 拒绝并返回 invalid_action_context', async () => {
    const execute = vi.fn(async () => 'should-not-run');

    const expired = await authorizeAndExecuteToolCall({
      toolName: 'window_focus',
      rawArgs: {},
      context: validContext('window_focus'),
      execute,
      now: () => 2_000,
    });
    expect(expired).toMatchObject({ ok: false, errorCode: 'invalid_action_context' });
    if (!expired.ok) expect(expired.message).toContain('过期');

    const mismatch = await authorizeAndExecuteToolCall({
      toolName: 'browser_close',
      rawArgs: {},
      context: validContext('browser_click'),
      execute,
      now: () => 1_200,
    });
    expect(mismatch).toMatchObject({ ok: false, errorCode: 'invalid_action_context' });
    if (!mismatch.ok) expect(mismatch.message).toContain('不一致');

    const malformed = await authorizeAndExecuteToolCall({
      toolName: 'window_focus',
      rawArgs: {},
      context: { toolName: 'window_focus' } as unknown as ActionContext,
      execute,
      now: () => 1_200,
    });
    expect(malformed).toMatchObject({ ok: false, errorCode: 'invalid_action_context' });

    const withTicket = await authorizeAndExecuteToolCall({
      toolName: 'window_focus',
      rawArgs: {},
      context: { ...validContext('window_focus'), ticketId: 'ticket-1' } as unknown as ActionContext,
      execute,
      now: () => 1_200,
    });
    expect(withTicket).toMatchObject({ ok: false, errorCode: 'invalid_action_context' });
    if (!withTicket.ok) expect(withTicket.message).toContain('ticketId');

    expect(execute).not.toHaveBeenCalled();
  });

  it('非桌面写工具与只读桌面工具直接透传 execute 结果，不要求 ActionContext', async () => {
    const passthroughTools = [
      'knowledge_search',
      'write_file',
      'fetch_webpage',
      'screen_snapshot',
      'window_list',
      'uia_list',
      'browser_read',
      'browser_snapshot',
      'browser_observe',
    ];
    for (const toolName of passthroughTools) {
      const rawArgs = { query: toolName };
      const execute = vi.fn(async (args: unknown, context: ActionContext | null) => ({
        args,
        context,
      }));
      const result = await authorizeAndExecuteToolCall({ toolName, rawArgs, execute });
      expect(result, toolName).toEqual({ ok: true, result: { args: rawArgs, context: null } });
      expect(execute, toolName).toHaveBeenCalledTimes(1);
    }
  });

  it('非桌面工具收到合法 context 时原样透传，execute 抛错保持原有异常语义', async () => {
    const context = validContext('knowledge_search');
    const rawArgs = { query: 'q' };
    const execute = vi.fn(async (args: unknown, ctx: ActionContext | null) => ({ args, ctx }));
    const result = await authorizeAndExecuteToolCall({
      toolName: 'knowledge_search',
      rawArgs,
      context,
      execute,
      now: () => 1_500,
    });
    expect(result).toEqual({ ok: true, result: { args: rawArgs, ctx: context } });
    expect(execute).toHaveBeenCalledTimes(1);

    await expect(
      authorizeAndExecuteToolCall({
        toolName: 'knowledge_search',
        rawArgs: {},
        execute: () => {
          throw new Error('boom');
        },
      }),
    ).rejects.toThrow('boom');
  });

  it('createGuardedToolExecutor 提供同一授权执行入口', async () => {
    const executor = createGuardedToolExecutor();
    const execute = vi.fn(async () => 'ok');
    const allowed = await executor.authorizeAndExecuteToolCall({
      toolName: 'knowledge_search',
      rawArgs: {},
      execute,
    });
    expect(allowed).toEqual({ ok: true, result: 'ok' });
    const denied = await executor.authorizeAndExecuteToolCall({
      toolName: 'window_focus',
      rawArgs: {},
      execute,
    });
    expect(denied).toMatchObject({ ok: false, errorCode: 'action_context_required' });
    expect(execute).toHaveBeenCalledTimes(1);
  });
});
