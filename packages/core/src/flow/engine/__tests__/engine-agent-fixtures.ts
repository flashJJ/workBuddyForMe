/** agent 节点流引擎测试夹具（批次 18 从 engine-agent.test.ts 外提，守 260 行预警） */
import type { AgentNodeInnerEvent, FlowEventPayload } from '@wbfm/shared/types';
import type { AgentRunView, FlowGraph, FlowNodeType } from '@wbfm/shared/schemas';
import { compileFlow } from '../../compiler/compiler';
import type { AgentCollabStartInput, FlowExecutionContext } from '../../graph/types';

export async function collect(gen: AsyncGenerator<FlowEventPayload>): Promise<FlowEventPayload[]> {
  const events: FlowEventPayload[] = [];
  for await (const event of gen) events.push(event);
  return events;
}

export function compiledOf(graph: FlowGraph) {
  const result = compileFlow(graph);
  if (!result.compiled) throw new Error('测试图必须编译通过');
  return result.compiled;
}

export const node = (id: string, type: FlowNodeType, config: Record<string, unknown> = {}) => ({
  id,
  type,
  position: { x: 0, y: 0 },
  config,
});
export const edge = (source: string, target: string) => ({ id: `e_${source}_${target}`, source, target });

function finalRun(overrides: Partial<AgentRunView> = {}): AgentRunView {
  return {
    id: 'ar1',
    conversationId: null,
    flowRunId: 'run1',
    nodeExecutionId: 'ag',
    assistantId: '',
    goal: 'g',
    status: 'done',
    roundNo: 0,
    budget: { maxRounds: 3, maxSteps: 20, maxTotalTokens: 80000 },
    finalOutcome: {
      summary: '年假 15 天',
      evidence: [{ documentId: 'd1', documentName: '制度.pdf', ordinal: 1 }],
      toolCalls: ['knowledge_search'],
      unfinished: [],
    },
    promptTokens: 10,
    completionTokens: 5,
    totalTokens: 15,
    errorCode: null,
    errorMessage: null,
    createdAt: '',
    updatedAt: '',
    ...overrides,
  };
}

export const phaseEvent = (round: number): AgentNodeInnerEvent => ({
  event: 'agent_phase',
  data: { runId: 'ar1', phase: 'planning', role: 'planner', round },
});
const doneEvent: AgentNodeInnerEvent = {
  event: 'done',
  data: { content: '年假 15 天', usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 } },
};

/** 构造 mock startAgentCollab；捕获入参与透传 signal */
export function mockCollab(params: {
  final?: AgentRunView;
  events?: AgentNodeInnerEvent[];
  onStart?: (input: AgentCollabStartInput) => void;
}): {
  cb: NonNullable<FlowExecutionContext['startAgentCollab']>;
  calls: AgentCollabStartInput[];
} {
  const calls: AgentCollabStartInput[] = [];
  const cb: NonNullable<FlowExecutionContext['startAgentCollab']> = async (input) => {
    calls.push(input);
    params.onStart?.(input);
    const final = params.final ?? finalRun();
    const queue = params.events ?? [phaseEvent(0), doneEvent];
    const events = (async function* () {
      for (const ev of queue) yield ev;
      return final;
    })();
    return { runId: final.id, events };
  };
  return { cb, calls };
}
