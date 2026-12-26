import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { GET as getEntries } from './route';

describe('项目工作目录顶层条目路由（v7.46）', () => {
  let db: DatabaseInstance;
  let container: ReturnType<typeof __buildContainerForTest>;

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-web-v746-')));
    db = createDatabase(':memory:');
    container = __buildContainerForTest(db, createWebCipher());
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
  });

  it('绑定目录时只读返回顶层条目；未绑定返回 unbound', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'wbfm-web-v746-dir-'));
    mkdirSync(join(dir, 'docs'));
    writeFileSync(join(dir, 'note.txt'), 'abc');
    const project = container.projects.create({ name: '带目录', workingDirectory: dir });
    const unbound = container.projects.create({ name: '未绑定' });

    const response = await getEntries(new Request('http://x/api/projects/p/working-directory/entries'), {
      params: Promise.resolve({ id: project.id }),
    });
    expect(response.status).toBe(200);
    const data = (await response.json()).data;
    expect(data).toMatchObject({ available: true, reason: null, truncated: false });
    expect(data.entries).toEqual([
      { name: 'docs', type: 'directory', size: null },
      { name: 'note.txt', type: 'file', size: 3 },
    ]);

    const unboundResponse = await getEntries(new Request('http://x/api/projects/p/working-directory/entries'), {
      params: Promise.resolve({ id: unbound.id }),
    });
    expect((await unboundResponse.json()).data).toEqual({
      workingDirectory: null,
      available: false,
      reason: 'unbound',
      entries: [],
      truncated: false,
    });
  });
});
