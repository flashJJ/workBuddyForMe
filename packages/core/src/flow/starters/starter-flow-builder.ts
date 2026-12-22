import type { FlowGraph, FlowNode, FlowEdge } from '@wbfm/shared/schemas';

/** v0.8 P0-7：内置 starter flow 定义与节点/边构造辅助 */
export interface StarterFlowDef {
  id: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  graph: FlowGraph;
}

export function node(
  id: string,
  type: FlowNode['type'],
  x: number,
  y: number,
  config: Record<string, unknown>,
): FlowNode {
  return { id, type, position: { x, y }, config };
}

export function edge(id: string, source: string, target: string, sourceHandle?: 'true' | 'false'): FlowEdge {
  return { id, source, target, ...(sourceHandle ? { sourceHandle } : {}) };
}
