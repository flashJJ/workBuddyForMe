/** 多入口桌面写矩阵测试夹具（批次 17 从 entry-matrix-task4.test.ts 外提，守 260 行预警） */
import type { ChatMessage, ToolCall } from '@wbfm/ai';
import type { ToolTraceEntry } from '@wbfm/shared/types';
import { DEFAULT_AGENT_POLICY, type AgentPolicy, type FlowGraph } from '@wbfm/shared/schemas';
import type { ServiceDeps } from '../../../../services/base/deps';
import type { ToolMap } from '../../../../tools/types';
import type { ToolRuntime } from '../../../../tools/tool-runtime';
import { runToolCallLoop } from '../../../../chat/tools/tool-call-loop';
import { compileFlow } from '../../../../flow/compiler/compiler';
import { makeDesktopRuntime, makeTool, makeToolCtx } from '../fixtures';

function policyWithMode(defaultMode: AgentPolicy['defaultMode']): AgentPolicy {
  return { ...DEFAULT_AGENT_POLICY, defaultMode };
}

export async function drainEvents<T>(gen: AsyncGenerator<T>): Promise<T[]> {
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

export function compiledToolFlow(toolName: string, args: Record<string, unknown>) {
  const result = compileFlow(toolGraph(toolName, args));
  if (!result.compiled) throw new Error('compile failed');
  return result.compiled;
}

export function toolNodeOutput(events: Array<{ type: string; nodeId?: string; outputs?: Record<string, unknown> }>) {
  return events.find((event) => event.type === 'node_succeeded' && event.nodeId === 't1')?.outputs;
}

export async function runChat(input: {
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
