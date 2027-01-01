import { describe, expect, it } from 'vitest';
import {
  createDatabase,
  createWorkflowRepository,
  createWorkflowRunRepository,
} from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import type { FlowGraph } from '@wbfm/shared/schemas';
import { STARTER_FLOWS } from '../starters/starters';
import {
  cloneFlow,
  compareFlowVersions,
  createFlowDraft,
  getFlowEndpointContext,
  getCurrentFlowVersion,
  listFlowSummaries,
  listFlowVersions,
  publishFlowVersion,
  saveFlowVersion,
  setFlowProductionVersion,
  validateFlowGraph,
} from './flow-management-service';

const graph: FlowGraph = {
  nodes: [
    { id: 'start', type: 'start', position: { x: 0, y: 0 }, config: {} },
    { id: 'end', type: 'end', position: { x: 200, y: 0 }, config: {} },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'end' }],
};

const graph2: FlowGraph = {
  nodes: [
    { id: 'start', type: 'start', position: { x: 0, y: 0 }, config: {} },
    { id: 'mid', type: 'llm', position: { x: 100, y: 0 }, config: {} },
    { id: 'end', type: 'end', position: { x: 200, y: 0 }, config: {} },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'mid' },
    { id: 'e2', source: 'mid', target: 'end' },
  ],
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

describe('ARC-04 工作流管理服务（自路由下沉）', () => {
  it('列表/新建/克隆/端点上下文：列表带最近完成运行时间，克隆复制当前图', () => {
    const db = createDatabase(':memory:');
    try {
      const wf = createFlowDraft(db, { name: '草稿', description: '' });
      expect(wf.name).toBe('草稿');
      expect(listFlowSummaries(db).find((item) => item.id === wf.id)?.lastRunAt).toBeNull();

      const runs = createWorkflowRunRepository(db);
      const run = runs.createRun({ workflowId: wf.id, version: 1 });
      runs.finishRun(run.id, 'succeeded', { output: { ok: true } });
      expect(listFlowSummaries(db).find((item) => item.id === wf.id)?.lastRunAt).toBeTruthy();

      const repo = createWorkflowRepository(db);
      const source = createFlowDraft(db, { name: '模板', description: '' });
      repo.addVersion(source.id, graph);
      const copy = cloneFlow(db, source.id, '副本');
      expect(copy.id).not.toBe(source.id);
      expect(copy.name).toBe('副本');
      expect(getFlowEndpointContext(db, copy.id)).toMatchObject({ graph });

      expectApiError(() => cloneFlow(db, 'ghost', 'x'), 'NOT_FOUND');
      const fromStarter = cloneFlow(db, STARTER_FLOWS[0]!.id, '内置副本');
      expect(fromStarter.name).toBe('内置副本');
      expect(getFlowEndpointContext(db, fromStarter.id).graph).toEqual(STARTER_FLOWS[0]!.graph);
    } finally {
      db.close();
    }
  });

  it('版本/发布/生产/对比/校验：草稿自增、生产版本独立、端点重确认、图差与诊断', () => {
    const db = createDatabase(':memory:');
    try {
      const wf = createFlowDraft(db, { name: '版本流', description: '' });
      expect(saveFlowVersion(db, wf.id, { graph }).version).toBe(1);
      expect(saveFlowVersion(db, wf.id, { graph: graph2 }).version).toBe(2);
      expect(listFlowVersions(db, wf.id).map((item) => item.version)).toEqual([2, 1]);
      expect(listFlowVersions(db, wf.id).every((item) => !item.production)).toBe(true);

      expect(setFlowProductionVersion(db, wf.id, 1).publishedVersion).toBe(1);
      expect(listFlowVersions(db, wf.id).find((item) => item.version === 1)?.production).toBe(true);
      expectApiError(() => setFlowProductionVersion(db, wf.id, 9), 'FLOW_VERSION_NOT_FOUND');

      const published = publishFlowVersion(db, wf.id, { version: 2 });
      expect(published.publishedVersion).toBe(2);
      expect(published.currentVersion).toBe(2);
      expectApiError(() => publishFlowVersion(db, wf.id, { version: 9 }), 'VALIDATION_ERROR');

      const diff = compareFlowVersions(db, wf.id, 1, 2);
      expect(diff.summary.nodesAdded).toBe(1);
      expect(diff.summary.nodesRemoved).toBe(0);
      expect(getCurrentFlowVersion(db, wf.id)?.version).toBe(2);
      expect(getCurrentFlowVersion(db, 'ghost')).toBeNull();
      expectApiError(() => compareFlowVersions(db, wf.id, 1, 9), 'FLOW_VERSION_NOT_FOUND');
      expectApiError(() => compareFlowVersions(db, 'ghost', 1, 2), 'NOT_FOUND');

      const checkWf = createFlowDraft(db, { name: '校验流', description: '' });
      saveFlowVersion(db, checkWf.id, { graph });
      expect(validateFlowGraph(db, checkWf.id).ok).toBe(true);
      expect(validateFlowGraph(db, checkWf.id, { graph: graph2 }).ok).toBe(true);
      const missing = validateFlowGraph(db, 'ghost');
      expect(missing.ok).toBe(false);
      expect(missing.diagnostics[0]?.code).toBe('flow/no-version');
    } finally {
      db.close();
    }
  });

  it('保存版本：agent 节点显式知识库不存在 → VALIDATION_ERROR，且不新增版本', () => {
    const db = createDatabase(':memory:');
    try {
      const wf = createFlowDraft(db, { name: '知识库校验', description: '' });
      const withKb: FlowGraph = {
        ...graph,
        nodes: [
          graph.nodes[0]!,
          {
            id: 'agent',
            type: 'agent',
            position: { x: 100, y: 0 },
            config: { knowledgeBaseIds: ['missing-kb'] } as never,
          },
          graph.nodes[1]!,
        ],
      };
      expectApiError(() => saveFlowVersion(db, wf.id, { graph: withKb }), 'VALIDATION_ERROR');
      expect(listFlowVersions(db, wf.id)).toHaveLength(0);
    } finally {
      db.close();
    }
  });
});
