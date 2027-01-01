import { describe, expect, it } from 'vitest';
import {
  createDatabase,
  createWorkflowRepository,
  createWorkflowRunRepository,
} from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import type { FlowGraph } from '@wbfm/shared/schemas';
import {
  getFlowRunDetail,
  getFlowRunForEndpoint,
  getFlowRunOrNull,
  getFlowRunOrThrow,
  getFlowRunReplayParent,
  listFlowRunNodes,
  listFlowRunSummaries,
} from './flow-run-query-service';

const graph = (withA: boolean, withB: boolean): FlowGraph => {
  const nodes = [
    { id: 'start', type: 'start' as const, position: { x: 0, y: 0 }, config: {} },
    ...(withA ? [{ id: 'a', type: 'llm' as const, position: { x: 100, y: 0 }, config: {} }] : []),
    ...(withB ? [{ id: 'b', type: 'llm' as const, position: { x: 200, y: 0 }, config: {} }] : []),
    { id: 'end', type: 'end' as const, position: { x: 300, y: 0 }, config: {} },
  ];
  const chain = nodes.map((node) => node.id);
  return {
    nodes,
    edges: chain.slice(1).map((target, index) => ({
      id: `e${index + 1}`,
      source: chain[index]!,
      target,
    })),
  };
};

function expectApiError(run: () => unknown, code: string): void {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe(code);
    return;
  }
  throw new Error(`期望抛出 ${code}`);
}

describe('ARC-04 工作流运行查询服务（自路由下沉）', () => {
  it('列表/详情：失败节点回放候选取最后一个 failed；版本检查沿用快照对比', () => {
    const db = createDatabase(':memory:');
    try {
      const workflows = createWorkflowRepository(db);
      const runs = createWorkflowRunRepository(db);
      const wf = workflows.createWorkflow({ name: '运行详情' });
      const snapshot = graph(true, true);
      workflows.addVersion(wf.id, snapshot);
      workflows.addVersion(wf.id, graph(true, false));
      workflows.setProductionVersion(wf.id, 2);
      const run = runs.createRun({
        workflowId: wf.id,
        version: 1,
        endpointId: 'ep-owner',
        graphSnapshotJson: JSON.stringify(snapshot),
        graphHash: 'hash-v1',
      });
      for (const nodeId of ['a', 'b']) {
        const execution = runs.addNodeExecution(run.id, nodeId);
        runs.finishNodeExecution(execution.id, 'failed', { error: `${nodeId} failed` });
      }
      runs.finishRun(run.id, 'failed', { error: { code: 'flow/node-failed', message: 'boom' } });

      const summaries = listFlowRunSummaries(db, { workflowId: wf.id });
      expect(summaries).toHaveLength(1);
      expect(summaries[0]).toMatchObject({
        runId: run.id,
        workflowName: '运行详情',
        status: 'failed',
        replayNodeId: 'b',
      });
      expect(listFlowRunSummaries(db, { status: 'succeeded' })).toHaveLength(0);

      const detail = getFlowRunDetail(db, run.id, {
        workflows,
        isActive: () => false,
      });
      expect(detail.run.id).toBe(run.id);
      expect(detail.nodes).toHaveLength(2);
      expect(detail.active).toBe(false);
      expect(detail.versionCheck.removedNodeIds).toEqual(['b']);
      expect(detail.versionCheck.reason).toBe('node_removed');
      expect(detail.versionCheck.canResumeFromFailedNode).toBe(false);
      expectApiError(
        () => getFlowRunDetail(db, 'ghost', { workflows, isActive: () => false }),
        'NOT_FOUND',
      );

      expect(getFlowRunOrNull(db, run.id)?.id).toBe(run.id);
      expect(getFlowRunOrNull(db, 'ghost')).toBeNull();
      expect(getFlowRunOrThrow(db, run.id).id).toBe(run.id);
      expectApiError(() => getFlowRunOrThrow(db, 'ghost'), 'NOT_FOUND');
      expect(getFlowRunForEndpoint(db, run.id, 'ep-owner')?.id).toBe(run.id);
      expect(getFlowRunForEndpoint(db, run.id, 'ep-other')).toBeNull();
      expect(getFlowRunForEndpoint(db, 'ghost', 'ep-owner')).toBeNull();
      expect(listFlowRunNodes(db, run.id)).toHaveLength(2);
    } finally {
      db.close();
    }
  });

  it('重放前置校验：父运行存在且 nodeId 必须属于该运行', () => {
    const db = createDatabase(':memory:');
    try {
      const workflows = createWorkflowRepository(db);
      const runs = createWorkflowRunRepository(db);
      const wf = workflows.createWorkflow({ name: '重放校验' });
      const run = runs.createRun({ workflowId: wf.id, version: 1 });
      const execution = runs.addNodeExecution(run.id, 'a');
      runs.finishNodeExecution(execution.id, 'failed', { error: 'boom' });

      expect(getFlowRunReplayParent(db, run.id, 'a').id).toBe(run.id);
      expect(getFlowRunReplayParent(db, run.id).id).toBe(run.id);
      expectApiError(() => getFlowRunReplayParent(db, run.id, 'ghost-node'), 'VALIDATION_ERROR');
      expectApiError(() => getFlowRunReplayParent(db, 'ghost-run'), 'NOT_FOUND');
    } finally {
      db.close();
    }
  });
});
