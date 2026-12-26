import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { POST as createProject } from './route';
import { PATCH as patchProject } from './[id]/route';
import { GET as getWorkingDirectoryStatus } from './[id]/working-directory/route';

const jsonRequest = (body: unknown, method = 'POST', url = 'http://127.0.0.1/x') =>
  new Request(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('项目工作目录路由（v7.42）', () => {
  let db: DatabaseInstance;
  let container: ReturnType<typeof __buildContainerForTest>;

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-web-v742-')));
    db = createDatabase(':memory:');
    container = __buildContainerForTest(db, createWebCipher());
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
  });

  it('v7.42 工作目录绑定：创建 / 更新归一化 realpath，非法目录 422，null 解绑', async () => {
    const root = mkdtempSync(join(tmpdir(), 'wbfm-web-v742-'));
    try {
      const dir = join(root, 'workspace');
      mkdirSync(dir);
      const real = realpathSync(dir);

      const created = await createProject(
        jsonRequest({ name: '带目录', workingDirectory: dir }),
      );
      expect(created.status).toBe(201);
      const project = (await created.json()).data;
      expect(project.workingDirectory).toBe(real);

      const bad = await patchProject(jsonRequest({ workingDirectory: 'relative/dir' }, 'PATCH'), {
        params: Promise.resolve({ id: project.id }),
      });
      expect(bad.status).toBe(422);

      const missing = await createProject(
        jsonRequest({ name: '缺目录', workingDirectory: join(root, 'missing') }),
      );
      expect(missing.status).toBe(422);

      const cleared = await patchProject(jsonRequest({ workingDirectory: null }, 'PATCH'), {
        params: Promise.resolve({ id: project.id }),
      });
      expect(cleared.status).toBe(200);
      expect((await cleared.json()).data.workingDirectory).toBeNull();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('v7.42 M3 工作目录可用性：未绑定 / 可用 / 目录删除后缺失', async () => {
    const unbound = (await (await createProject(jsonRequest({ name: '未绑定' }))).json()).data;
    const unboundRes = await getWorkingDirectoryStatus(new Request('http://x'), {
      params: Promise.resolve({ id: unbound.id }),
    });
    expect((await unboundRes.json()).data).toEqual({
      workingDirectory: null,
      available: false,
      reason: 'unbound',
    });

    const root = mkdtempSync(join(tmpdir(), 'wbfm-web-v742-status-'));
    try {
      const dir = join(root, 'work');
      mkdirSync(dir);
      const real = realpathSync(dir);
      const created = await createProject(
        jsonRequest({ name: '带目录', workingDirectory: dir }),
      );
      const project = (await created.json()).data;
      const params = { params: Promise.resolve({ id: project.id }) };
      const ok = await getWorkingDirectoryStatus(new Request('http://x'), params);
      expect((await ok.json()).data).toEqual({
        workingDirectory: real,
        available: true,
        reason: null,
      });

      rmSync(dir, { recursive: true });
      const missing = await getWorkingDirectoryStatus(new Request('http://x'), params);
      expect((await missing.json()).data).toEqual({
        workingDirectory: real,
        available: false,
        reason: 'missing',
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
