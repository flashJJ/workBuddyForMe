import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabase, createWorkflowRepository, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import type { FlowGraph } from '@wbfm/shared/schemas';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { DELETE, GET, PATCH } from './route';

const graph: FlowGraph = {
  nodes: [
    { id: 'start', type: 'start', position: { x: 0, y: 0 }, config: {} },
    { id: 'end', type: 'end', position: { x: 200, y: 0 }, config: {} },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'end' }],
};

const idParams = (id: string) => ({ params: Promise.resolve({ id }) });

const jsonRequest = (method: string, body: unknown) =>
  new Request('http://x/api/flows/id', {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('ARC-04 /api/flows/:id（经 core 工作流服务）', () => {
  let db: DatabaseInstance;
  let tempRoot: string;
  let workflows: ReturnType<typeof createWorkflowRepository>;
  let container: ReturnType<typeof __buildContainerForTest>;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-web-flow-crud-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
    container = __buildContainerForTest(db, createWebCipher());
    workflows = createWorkflowRepository(db);
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
    rmSync(tempRoot, { recursive: true, force: true });
  });

  it('GET 详情含当前版本图；PATCH 仅更新元信息；DELETE 后详情 404', async () => {
    const wf = workflows.createWorkflow({ name: '原标题', description: '原描述' });
    workflows.addVersion(wf.id, graph);

    const detailResp = await GET(new Request('http://x/api/flows/id'), idParams(wf.id));
    expect(detailResp.status).toBe(200);
    const detail = (await detailResp.json()).data as {
      workflow: { name: string; description: string };
      graph: FlowGraph;
      version: number;
    };
    expect(detail.workflow).toMatchObject({ name: '原标题', description: '原描述' });
    expect(detail.version).toBe(1);
    expect(detail.graph).toEqual(graph);

    const patchResp = await PATCH(jsonRequest('PATCH', { name: '新标题' }), idParams(wf.id));
    expect(patchResp.status).toBe(200);
    expect((await patchResp.json()).data).toMatchObject({
      id: wf.id,
      name: '新标题',
      description: '原描述',
    });

    const delResp = await DELETE(
      new Request('http://x/api/flows/id', { method: 'DELETE' }),
      idParams(wf.id),
    );
    expect(delResp.status).toBe(200);
    expect((await delResp.json()).data).toEqual({ id: wf.id });
    expect((await GET(new Request('http://x/api/flows/id'), idParams(wf.id))).status).toBe(404);
  });

  it('GET/PATCH 不存在 → 404', async () => {
    expect((await GET(new Request('http://x/api/flows/id'), idParams('ghost'))).status).toBe(404);
    const missing = await PATCH(jsonRequest('PATCH', { name: 'x' }), idParams('ghost'));
    expect(missing.status).toBe(404);
    const body = (await missing.json()) as { error: { code: string } };
    expect(body.error.code).toBe('NOT_FOUND');
  });

  it('DELETE 由装配层统一重扫触发器监听（路由不直接触碰 watcher）', async () => {
    const wf = workflows.createWorkflow({ name: '带触发器流程' });
    const reconcile = vi.spyOn(container.flowTriggers.watcher, 'reconcile');
    const resp = await DELETE(
      new Request('http://x/api/flows/id', { method: 'DELETE' }),
      idParams(wf.id),
    );
    expect(resp.status).toBe(200);
    expect(reconcile).toHaveBeenCalledTimes(1);
    reconcile.mockRestore();
  });
});
