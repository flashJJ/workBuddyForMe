import type { FlowGraph } from '@wbfm/shared/schemas';

export function graphDangerTool(toolName: string): FlowGraph {
  return {
    nodes: [
      { id: 'start', type: 'start', position: { x: 0, y: 0 }, config: {} },
      { id: 't1', type: 'tool', position: { x: 200, y: 0 }, config: { toolName, args: {} } },
      {
        id: 'end',
        type: 'end',
        position: { x: 400, y: 0 },
        config: { output: '{{$nodes.t1.outputs.summary}}' },
      },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 't1' },
      { id: 'e2', source: 't1', target: 'end' },
    ],
  };
}

export function graphStartEnd(output: string): FlowGraph {
  return {
    nodes: [
      { id: 'start', type: 'start', position: { x: 0, y: 0 }, config: {} },
      { id: 'end', type: 'end', position: { x: 100, y: 0 }, config: { output } },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'end' }],
  };
}

export async function drain(gen: AsyncGenerator): Promise<unknown[]> {
  const out: unknown[] = [];
  for await (const ev of gen) out.push(ev);
  return out;
}
