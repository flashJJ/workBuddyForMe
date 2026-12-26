import { describe, expect, it } from 'vitest';
import type { ChatMessage, ToolCall } from '@wbfm/ai';
import type { ToolTraceEntry } from '@wbfm/shared/types';
import { DEFAULT_AGENT_POLICY } from '@wbfm/shared/schemas';
import type { ServiceDeps } from '../../services/base/deps';
import type { Tool, ToolContext, ToolMap, ToolResult } from '../types';
import type { ToolRuntime } from '../tool-runtime';
import type { OrchestratorEvent } from '../../chat/base/types';
import { runToolCallLoop } from '../../chat/tools/tool-call-loop';
import { compileSessionCapabilityView } from './index';

async function drain(generator: AsyncGenerator<OrchestratorEvent>) {
  const events: OrchestratorEvent[] = [];
  for await (const event of generator) events.push(event);
  return events;
}

function mockTool(name: string, permission: Tool['permission'], onRun: () => void): Tool {
  return {
    name,
    description: '',
    parameters: { type: 'object' },
    permission,
    async run(_args, _ctx: ToolContext): Promise<ToolResult> {
      onRun();
      return { ok: true, output: `${name}-ok`, summary: name };
    },
  };
}

describe('v7.36-22 单聊发现与执行同源（能力视图边界）', () => {
  it('能力视图外的可解析工具被拒绝且工具实现零调用、不触发审批', async () => {
    let runs = 0;
    const allowedTool = mockTool('current_time', 'read', () => { runs += 1; });
    const hiddenTool = mockTool('mouse_click', 'danger', () => { runs += 1; });
    const toolMap: ToolMap = new Map([[allowedTool.name, allowedTool]]);
    const runtime = {
      resolveTool: (name: string) =>
        name === allowedTool.name
          ? { tool: allowedTool, source: 'builtin' }
          : name === hiddenTool.name
            ? { tool: hiddenTool, source: 'builtin' }
            : null,
    } as unknown as ToolRuntime;
    const capabilityView = compileSessionCapabilityView({
      session: 'chat',
      assistant: { id: 'a1', enabledTools: ['current_time'], memoryEnabled: false },
    });
    const trace: ToolTraceEntry[] = [];
    const outgoing: ChatMessage[] = [];
    const calls: ToolCall[] = [
      { id: 'call-hidden', type: 'function', function: { name: 'mouse_click', arguments: '{}' } },
    ];
    await drain(
      runToolCallLoop({
        calls,
        toolMap,
        capabilityView,
        toolCtx: { knowledgeBaseIds: [], retrieve: async () => [] },
        deps: { agentPolicy: () => DEFAULT_AGENT_POLICY } as unknown as ServiceDeps,
        runtime,
        assistantId: 'a1',
        turnTrace: null,
        trace,
        outgoing,
        citations: [],
        toolMessageBudgetTokens: 1024,
        onAbort: () => undefined,
      }),
    );
    expect(runs).toBe(0);
    expect(trace[0]!.status).toBe('error');
    expect(trace[0]!.error).toContain('CAPABILITY_NOT_ALLOWED');
    expect(outgoing.at(-1)?.content).toContain('CAPABILITY_NOT_ALLOWED');
  });

  it('能力视图内的工具正常执行（同源放行）', async () => {
    let runs = 0;
    const allowedTool = mockTool('current_time', 'read', () => { runs += 1; });
    const toolMap: ToolMap = new Map([[allowedTool.name, allowedTool]]);
    const runtime = {
      resolveTool: (name: string) =>
        name === allowedTool.name ? { tool: allowedTool, source: 'builtin' } : null,
    } as unknown as ToolRuntime;
    const capabilityView = compileSessionCapabilityView({
      session: 'chat',
      assistant: { id: 'a1', enabledTools: ['current_time'], memoryEnabled: false },
    });
    const trace: ToolTraceEntry[] = [];
    const outgoing: ChatMessage[] = [];
    const calls: ToolCall[] = [
      { id: 'call-ok', type: 'function', function: { name: 'current_time', arguments: '{}' } },
    ];
    await drain(
      runToolCallLoop({
        calls,
        toolMap,
        capabilityView,
        toolCtx: { knowledgeBaseIds: [], retrieve: async () => [] },
        deps: { agentPolicy: () => DEFAULT_AGENT_POLICY } as unknown as ServiceDeps,
        runtime,
        assistantId: 'a1',
        turnTrace: null,
        trace,
        outgoing,
        citations: [],
        toolMessageBudgetTokens: 1024,
        onAbort: () => undefined,
      }),
    );
    expect(runs).toBe(1);
    expect(trace[0]!.status).toBe('ok');
  });
});
