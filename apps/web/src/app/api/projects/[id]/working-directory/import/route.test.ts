import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createKnowledgeRepository, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { POST as importEntries } from './route';

const jsonRequest = (body: unknown) =>
  new Request('http://127.0.0.1/x/api/projects/p/working-directory/import', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('项目工作目录显式导入知识库路由（v7.49）', () => {
  let db: DatabaseInstance;
  let container: ReturnType<typeof __buildContainerForTest>;
  const roots: string[] = [];

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-web-v749-')));
    db = createDatabase(':memory:');
    container = __buildContainerForTest(db, createWebCipher());
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  it('显式列出顶层普通文件时返回逐文件导入结果', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'wbfm-web-v749-dir-'));
    roots.push(dir);
    writeFileSync(join(dir, 'note.md'), 'hello web import');
    const kb = createKnowledgeRepository(db).create({
      name: '项目库',
      chunkSize: 200,
      chunkOverlap: 10,
    });
    const project = container.projects.create({
      name: '带目录',
      workingDirectory: dir,
      knowledgeBaseIds: [kb.id],
    });

    const response = await importEntries(
      jsonRequest({ knowledgeBaseId: kb.id, names: ['note.md', 'missing.md'] }),
      { params: Promise.resolve({ id: project.id }) },
    );
    expect(response.status).toBe(200);
    const data = (await response.json()).data;
    expect(data).toMatchObject({ knowledgeBaseId: kb.id, imported: 1, failed: 1 });
    expect(data.items[0]).toMatchObject({
      name: 'note.md',
      status: 'queued',
      code: null,
      reason: null,
    });
    expect(data.items[0].documentId).toBeTruthy();
    expect(data.items[1]).toMatchObject({
      name: 'missing.md',
      status: 'failed',
      code: 'not_found',
    });
  });

  it('未绑定知识库 / 非法文件名 / 空列表返回 422', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'wbfm-web-v749-bad-'));
    roots.push(dir);
    writeFileSync(join(dir, 'note.md'), 'hello');
    const kb = createKnowledgeRepository(db).create({
      name: '项目库',
      chunkSize: 200,
      chunkOverlap: 10,
    });
    const project = container.projects.create({ name: '未绑定库', workingDirectory: dir });
    const kbProject = container.projects.create({
      name: '已绑定库',
      workingDirectory: dir,
      knowledgeBaseIds: [kb.id],
    });

    const unbound = await importEntries(
      jsonRequest({ knowledgeBaseId: kb.id, names: ['note.md'] }),
      { params: Promise.resolve({ id: project.id }) },
    );
    expect(unbound.status).toBe(422);

    const unsafe = await importEntries(
      jsonRequest({ knowledgeBaseId: kb.id, names: ['../note.md'] }),
      { params: Promise.resolve({ id: kbProject.id }) },
    );
    expect(unsafe.status).toBe(422);

    const empty = await importEntries(
      jsonRequest({ knowledgeBaseId: kb.id, names: [] }),
      { params: Promise.resolve({ id: kbProject.id }) },
    );
    expect(empty.status).toBe(422);
  });
});
