import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { GET as diffRoute } from './diff/route';
import { POST as importRoute } from './import/route';

describe('记忆工作区 diff / 导入路由（v5.4）', () => {
  let db: DatabaseInstance;
  let services: ReturnType<typeof __buildContainerForTest>;

  beforeEach(() => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-web-m4-ws-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
    services = __buildContainerForTest(db, createWebCipher());
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
  });

  it('diff 路由按版本返回逐行结果', async () => {
    services.memoryWorkspace.write({
      assistantId: 'a1',
      path: '/memory/topics/diff.md',
      content: 'a',
      actor: 'agent',
    });
    services.memoryWorkspace.write({
      assistantId: 'a1',
      path: '/memory/topics/diff.md',
      content: 'b',
      actor: 'agent',
    });
    const response = await diffRoute(
      new Request(
        'http://x?assistantId=a1&path=%2Fmemory%2Ftopics%2Fdiff.md&from=1&to=2',
      ),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data.lines).toContainEqual({ type: 'add', text: 'b' });
  });

  it('导入路由接收 multipart 并写入页面', async () => {
    const form = new FormData();
    form.set('file', new File(['# Note'], 'Note.md', { type: 'text/markdown' }));
    form.set('target', 'topics');
    form.set('conflict', 'new');
    const response = await importRoute(
      new Request('http://x?assistantId=a1', { method: 'POST', body: form }),
    );
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.data.imported).toBe(1);
    expect(body.data.pages[0].path).toBe('/memory/topics/note.md');
  });
});
