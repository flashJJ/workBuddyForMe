import { describe, expect, it } from 'vitest';
import { createDatabase, createWorkflowRepository } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import type { FlowGraph } from '@wbfm/shared/schemas';
import { getWorkflowDetail, removeWorkflow, updateWorkflowMeta } from './flow-crud-service';

const graph: FlowGraph = {
  nodes: [
    { id: 'start', type: 'start', position: { x: 0, y: 0 }, config: {} },
    { id: 'end', type: 'end', position: { x: 200, y: 0 }, config: {} },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'end' }],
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

describe('ARC-04 工作流 CRUD 服务（自路由下沉）', () => {
  it('详情：无版本 graph=null/version=0；保存版本后返回当前图', () => {
    const db = createDatabase(':memory:');
    try {
      const repo = createWorkflowRepository(db);
      const wf = repo.createWorkflow({ name: '原标题', description: '原描述' });
      const empty = getWorkflowDetail(db, wf.id);
      expect(empty.workflow.name).toBe('原标题');
      expect(empty.graph).toBeNull();
      expect(empty.version).toBe(0);

      repo.addVersion(wf.id, graph);
      const detail = getWorkflowDetail(db, wf.id);
      expect(detail.version).toBe(1);
      expect(detail.graph).toEqual(graph);
      expect(detail.workflow.id).toBe(wf.id);
    } finally {
      db.close();
    }
  });

  it('更新元信息：仅改传入字段；不存在抛 NOT_FOUND', () => {
    const db = createDatabase(':memory:');
    try {
      const wf = createWorkflowRepository(db).createWorkflow({ name: '原标题', description: '原描述' });
      const updated = updateWorkflowMeta(db, wf.id, { name: '新标题' });
      expect(updated.name).toBe('新标题');
      expect(updated.description).toBe('原描述');
      expectApiError(() => updateWorkflowMeta(db, 'ghost', { name: 'x' }), 'NOT_FOUND');
    } finally {
      db.close();
    }
  });

  it('删除：返回 {id}，之后详情 NOT_FOUND，重复删除幂等', () => {
    const db = createDatabase(':memory:');
    try {
      const wf = createWorkflowRepository(db).createWorkflow({ name: '待删除' });
      expect(removeWorkflow(db, wf.id)).toEqual({ id: wf.id });
      expectApiError(() => getWorkflowDetail(db, wf.id), 'NOT_FOUND');
      expect(removeWorkflow(db, wf.id)).toEqual({ id: wf.id });
    } finally {
      db.close();
    }
  });
});
