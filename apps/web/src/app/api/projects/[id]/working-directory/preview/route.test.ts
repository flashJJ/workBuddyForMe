import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { GET as previewFile } from './route';

describe('项目工作目录顶层文本文件预览路由（v7.50）', () => {
  let db: DatabaseInstance;
  let container: ReturnType<typeof __buildContainerForTest>;
  const roots: string[] = [];

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-web-v750-')));
    db = createDatabase(':memory:');
    container = __buildContainerForTest(db, createWebCipher());
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  it('绑定目录时返回顶层文本文件内容；非法文件名 / 未绑定目录 422', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'wbfm-web-v750-dir-'));
    roots.push(dir);
    writeFileSync(join(dir, 'note.md'), 'hello web preview');
    const project = container.projects.create({ name: '带目录', workingDirectory: dir });
    const unbound = container.projects.create({ name: '未绑定' });

    const ok = await previewFile(
      new Request('http://x/api/projects/p/working-directory/preview?name=note.md'),
      { params: Promise.resolve({ id: project.id }) },
    );
    expect(ok.status).toBe(200);
    expect((await ok.json()).data).toMatchObject({
      name: 'note.md',
      available: true,
      code: null,
      size: 17,
      content: 'hello web preview',
    });

    const unsafe = await previewFile(
      new Request('http://x/api/projects/p/working-directory/preview?name=..%2Fsecret.md'),
      { params: Promise.resolve({ id: project.id }) },
    );
    expect(unsafe.status).toBe(422);

    const noDir = await previewFile(
      new Request('http://x/api/projects/p/working-directory/preview?name=note.md'),
      { params: Promise.resolve({ id: unbound.id }) },
    );
    expect(noDir.status).toBe(422);
  });
});
