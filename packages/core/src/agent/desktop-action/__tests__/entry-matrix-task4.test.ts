import { describe, expect, it, vi } from 'vitest';
import type { ChatMessage, ToolCall } from '@wbfm/ai';
import type { ToolTraceEntry } from '@wbfm/shared/types';
import {
  DEFAULT_AGENT_POLICY,
  type AgentPolicy,
  type FlowGraph,
} from '@wbfm/shared/schemas';
import type { ServiceDeps } from '../../../services/base/deps';
import type { ToolMap } from '../../../tools/types';
import type { ToolRuntime } from '../../../tools/tool-runtime';
import { executeEntryToolCall } from '../../../tools/tool-executor';
import { debugExecuteTool } from '../../../tools/debug-executor';
import { TOOL_ENTRY_MATRIX } from '../../../tools/guard/entry-matrix';
import { runToolCallLoop } from '../../../chat/tools/tool-call-loop';
import { compileFlow } from '../../../flow/compiler/compiler';
import { runFlow } from '../../../flow/engine/engine';
import { createFlowDesktopToolExecutor } from '../../../flow/run/flow-desktop-tool';
import { makeDesktopRuntime, makeGateMeta, makeTool, makeToolCtx } from './fixtures';

function policyWithMode(defaultMode: AgentPolicy['defaultMode']): AgentPolicy {
  return { ...DEFAULT_AGENT_POLICY, defaultMode };
}

async function drainEvents<T>(gen: AsyncGenerator<T>): Promise<T[]> {
  const events: T[] = [];
  for await (const event of gen) events.push(event);
  return events;
}

function toolGraph(toolName: string, args: Record<string, unknown>): FlowGraph {
  return {
    nodes: [
      { id: 'start', type: 'start', position: { x: 0, y: 0 }, config: {} },
      { id: 't1', type: 'tool', position: { x: 200, y: 0 }, config: { toolName, args } },
      { id: 'end', type: 'end', position: { x: 400, y: 0 }, config: { output: '{{$nodes.t1.outputs.summary}}' } },
    ],
    edges: [
      { id: 'e0', source: 'start', target: 't1' },
      { id: 'e1', source: 't1', target: 'end' },
    ],
  };
}

function compiledToolFlow(toolName: string, args: Record<string, unknown>) {
  const result = compileFlow(toolGraph(toolName, args));
  if (!result.compiled) throw new Error('compile failed');
  return result.compiled;
}

function toolNodeOutput(events: Array<{ type: string; nodeId?: string; outputs?: Record<string, unknown> }>) {
  return events.find((event) => event.type === 'node_succeeded' && event.nodeId === 't1')?.outputs;
}

async function runChat(input: {
  mode: AgentPolicy['defaultMode'];
  args: Record<string, unknown>;
  fixture: ReturnType<typeof makeDesktopRuntime>;
  confirmations?: ServiceDeps['confirmations'];
}) {
  const tool = makeTool('mouse_click');
  const toolMap: ToolMap = new Map([[tool.name, tool]]);
  const runtime = {
    resolveTool: (name: string) => (name === tool.name ? { tool, source: 'builtin' } : null),
  } as unknown as ToolRuntime;
  const calls: ToolCall[] = [
    {
      id: 'chat-call-1',
      type: 'function' as const,
      function: { name: 'mouse_click', arguments: JSON.stringify(input.args) },
    },
  ];
  const trace: ToolTraceEntry[] = [];
  const outgoing: ChatMessage[] = [];
  const deps = {
    agentPolicy: () => policyWithMode(input.mode),
    ...(input.confirmations ? { confirmations: input.confirmations } : {}),
  } as unknown as ServiceDeps;
  const events = await drainEvents(
    runToolCallLoop({
      calls,
      toolMap,
      toolCtx: { ...makeToolCtx(), runId: 'chat-run-1' },
      deps,
      runtime,
      assistantId: 'a1',
      taskScope: 'chat-scope-1',
      desktopActions: input.fixture.runtime,
      desktopRun: { runGeneration: 2, stopEpoch: 3, providerIdentity: { kind: 'window', targetId: 'target-chat' } },
      turnTrace: null,
      trace,
      outgoing,
      citations: [],
      toolMessageBudgetTokens: 1024,
      onAbort: () => undefined,
    }),
  );
  return { fixture: input.fixture, tool, trace, outgoing, events };
}

describe('v7.10 Task 4：多入口桌面写矩阵（TR-4.5）', () => {
  it('聊天：无审批/伪造 context 到达副作用为 0；有效审批仅在本 run 范围成功（source=chat）', async () => {
    const noApproval = makeDesktopRuntime();
    const denied = await runChat({ mode: 'confirm_each', args: { x: 1, y: 2 }, fixture: noApproval });
    expect(noApproval.dispatch).not.toHaveBeenCalled();
    expect(denied.tool.run).not.toHaveBeenCalled();
    expect(denied.trace.length).toBeGreaterThan(0);

    const forged = makeDesktopRuntime();
    const forgedResult = await runChat({
      mode: 'full_access',
      args: { x: 1, y: 2, runId: 'evil-run', ticketId: 'forged' },
      fixture: forged,
    });
    expect(forged.dispatch).not.toHaveBeenCalled();
    expect(forgedResult.tool.run).not.toHaveBeenCalled();

    const allowed = makeDesktopRuntime({
      getRunState: () => ({ stopped: false, stopEpoch: 3, runGeneration: 2 }),
    });
    const ok = await runChat({ mode: 'full_access', args: { x: 5, y: 6 }, fixture: allowed });
    expect(allowed.dispatch).toHaveBeenCalledTimes(1);
    expect(ok.tool.run).not.toHaveBeenCalled();
    const dispatched = allowed.dispatch.mock.calls[0]![0] as {
      context: { runId: string; source: string; runGeneration: number; stopEpoch: number };
    };
    expect(dispatched.context).toMatchObject({
      runId: 'chat-run-1',
      source: 'chat',
      runGeneration: 2,
      stopEpoch: 3,
    });
    expect(ok.events.some((event) => event.event === 'tool' && (event.data as { phase?: string }).phase === 'end')).toBe(true);
  });

  it('flow：无人值守不因策略 allow 或 checkToolAllowed 绕过；伪造参数拒绝；有效交互授权仅在本 flow run 成功', async () => {
    const tool = makeTool('mouse_click');
    const executeDesktopTool = vi.fn(async () => ({ ok: true, output: 'should-not', summary: 'no' }));
    const executeTool = vi.fn(async () => ({ ok: true, output: 'no', summary: 'no' }));
    const unattendedEvents = await drainEvents(
      runFlow(compiledToolFlow('mouse_click', { x: 1, y: 2 }), {
        workflowId: 'w',
        version: 1,
        runId: 'flow-unattended',
        trigger: 'api',
        interactive: false,
        context: {
          resolveTool: async () => tool,
          evaluateUnattended: () => ({ allowed: true, reason: 'policy_allow' }),
          checkToolAllowed: () => true,
          executeTool,
          executeDesktopTool,
        },
      }),
    );
    expect(executeDesktopTool).not.toHaveBeenCalled();
    expect(executeTool).not.toHaveBeenCalled();
    expect(tool.run).not.toHaveBeenCalled();
    expect(toolNodeOutput(unattendedEvents as never)).toMatchObject({ ok: false });

    const checkToolAllowed = vi.fn(() => true);
    const requestToolConfirmation = vi.fn(async () => true);
    const legacyEvents = await drainEvents(
      runFlow(compiledToolFlow('mouse_click', { x: 1, y: 2 }), {
        workflowId: 'w',
        version: 1,
        runId: 'flow-legacy',
        interactive: true,
        context: {
          resolveTool: async () => tool,
          checkToolAllowed,
          requestToolConfirmation,
          executeTool,
          executeDesktopTool,
        },
      }),
    );
    expect(checkToolAllowed).not.toHaveBeenCalled();
    expect(requestToolConfirmation).toHaveBeenCalledTimes(1);
    expect(executeDesktopTool).toHaveBeenCalledWith(
      expect.objectContaining({ approval: 'hitl', tool }),
    );
    expect(toolNodeOutput(legacyEvents as never)).toMatchObject({ ok: true });

    const fixture = makeDesktopRuntime();
    const deps = {
      agentPolicy: () => DEFAULT_AGENT_POLICY,
      audit: { safeAppend: () => true },
    } as unknown as ServiceDeps;
    const executor = createFlowDesktopToolExecutor({
      deps,
      runtime: fixture.runtime,
      runId: 'flow-run-1',
      toolCtx: makeToolCtx(),
    });
    const forgedEvents = await drainEvents(
      runFlow(compiledToolFlow('mouse_click', { x: 1, y: 2, ticketId: 'forged' }), {
        workflowId: 'w',
        version: 1,
        runId: 'flow-forged',
        interactive: true,
        context: {
          resolveTool: async () => tool,
          requestToolConfirmation: async () => true,
          executeTool: async () => ({ ok: false, output: 'fallback-should-not-run', summary: 'no' }),
          executeDesktopTool: executor,
        },
      }),
    );
    expect(fixture.dispatch).not.toHaveBeenCalled();
    expect(tool.run).not.toHaveBeenCalled();
    expect(toolNodeOutput(forgedEvents as never)).toMatchObject({ ok: false });

    const validEvents = await drainEvents(
      runFlow(compiledToolFlow('mouse_click', { x: 5, y: 6 }), {
        workflowId: 'w',
        version: 1,
        runId: 'flow-run-1',
        interactive: true,
        context: {
          resolveTool: async () => tool,
          requestToolConfirmation: async () => true,
          executeTool: async () => ({ ok: false, output: 'fallback-should-not-run', summary: 'no' }),
          executeDesktopTool: executor,
        },
      }),
    );
    expect(fixture.dispatch).toHaveBeenCalledTimes(1);
    expect(tool.run).not.toHaveBeenCalled();
    const dispatched = fixture.dispatch.mock.calls[0]![0] as {
      context: { runId: string; source: string };
    };
    expect(dispatched.context).toMatchObject({ runId: 'flow-run-1', source: 'flow' });
    expect(toolNodeOutput(validEvents as never)).toMatchObject({ ok: true });
  });

  it('subagent/debug/desktop_http：入口显式 disabled 或不经桌面工具，不因父授权/手工运行派生写能力', async () => {
    const subagentTool = makeTool('mouse_click');
    const subagentDenied = await executeEntryToolCall('subagent', subagentTool, { x: 1, y: 2 }, makeToolCtx());
    expect(subagentDenied).toMatchObject({ ok: false, summary: '已拒绝：desktop_write_disabled_entry' });
    expect(subagentTool.run).not.toHaveBeenCalled();
    expect(TOOL_ENTRY_MATRIX.subagent).toMatchObject({ desktopWrite: 'disabled', wiredExecutorCall: false });

    // 即使有有效授权链，subagent 入口仍 disabled：父 run/grant 不能派生桌面写
    const subagentFixture = makeDesktopRuntime();
    const subagentForged = await executeEntryToolCall('subagent', subagentTool, { x: 1, y: 2, runId: 'parent' }, makeToolCtx(), undefined, {
      actionContext: null,
    });
    expect(subagentForged.ok).toBe(false);
    expect(subagentFixture.dispatch).not.toHaveBeenCalled();
    expect(subagentTool.run).not.toHaveBeenCalled();

    const debugTool = makeTool('mouse_click');
    const debugRuntime = {
      resolveTool: (name: string) => (name === debugTool.name ? { tool: debugTool, source: 'builtin' } : null),
      createDebugToolContext: () => makeToolCtx(),
    } as unknown as ToolRuntime;
    const debugDenied = await debugExecuteTool({ runtime: debugRuntime, name: 'mouse_click', args: { x: 1, y: 2 } });
    expect(debugDenied).toMatchObject({ ok: false, summary: '已拒绝：desktop_write_disabled_entry' });
    expect(debugTool.run).not.toHaveBeenCalled();

    expect(TOOL_ENTRY_MATRIX.desktop_http).toMatchObject({
      desktopWrite: 'disabled',
      wiredExecutorCall: false,
    });
    expect(TOOL_ENTRY_MATRIX.task_loop.desktopWrite).toBe('guarded');
    expect(TOOL_ENTRY_MATRIX.chat.desktopWrite).toBe('guarded');
    expect(TOOL_ENTRY_MATRIX.flow.desktopWrite).toBe('guarded');

    // 跨 run 的 ActionRequest 不能在另一作用域执行（防父/子作用域串用）
    const cross = makeDesktopRuntime();
    const gate = makeGateMeta('mouse_click', { x: 5, y: 6 }, { runId: 'run-parent' });
    const { executeGatedDesktopAction } = await import('../gated-desktop-execution');
    const blocked = await executeGatedDesktopAction({
      entry: 'task_loop',
      tool: makeTool('mouse_click'),
      rawArgs: { x: 5, y: 6 },
      toolCtx: makeToolCtx(),
      gate,
      scope: { runId: 'run-child', runGeneration: 1, stopEpoch: 1, source: 'task_loop' },
      runtime: cross.runtime,
    });
    expect(blocked).toMatchObject({ outcome: 'denied', dispatched: false });
    expect(cross.dispatch).not.toHaveBeenCalled();
  });
});
