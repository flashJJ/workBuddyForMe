import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  createKnowledgeRepository,
  createWorkflowRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { POST as saveVersion } from './route';

const idParams = (id: string) => ({ params: Promise.resolve({ id }) });

function agentGraph(knowledgeBaseIds: string[]) {
  return {
    nodes: [
      { id: 'start', type: 'start', position: { x: 0, y: 0 }, config: {} },
      { id: 'agent', type: 'agent', position: { x: 200, y: 0 }, config: { knowledgeBaseIds } },
      { id: 'end', type: 'end', position: { x: 400, y: 0 }, config: {} },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'agent' },
      { id: 'e2', source: 'agent', target: 'end' },
    ],
  };
}

describe('v7.55 工作流版本保存：agent 节点知识库硬校验', () => {
  let db: DatabaseInstance;
  let workflowId: string;

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-v755-flow-')));
    db = createDatabase(':memory:');
    __buildContainerForTest(db, createWebCipher());
    workflowId = createWorkflowRepository(db).createWorkflow({ name: '校验流' }).id;
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
  });

  it('未知知识库 422 且不新增版本；现存知识库保存成功', async () => {
    const kb = createKnowledgeRepository(db).create({ name: '现存库', chunkSize: 500, chunkOverlap: 80 });
    const bad = new Request('http://x', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ graph: agentGraph(['kb-missing']) }),
    });
    const badResponse = await saveVersion(bad, idParams(workflowId));
    expect(badResponse.status).toBe(422);
    expect(await badResponse.text()).toContain('绑定的知识库不存在：kb-missing');
    const workflows = createWorkflowRepository(db);
    expect(workflows.listVersions(workflowId)).toHaveLength(0);

    const ok = new Request('http://x', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ graph: agentGraph([kb.id]) }),
    });
    const okResponse = await saveVersion(ok, idParams(workflowId));
    expect(okResponse.status).toBe(201);
    expect(workflows.listVersions(workflowId)).toHaveLength(1);
  });
});
