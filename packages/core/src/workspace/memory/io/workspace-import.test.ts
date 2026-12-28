import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { createDatabase, createSettingsRepository } from '@wbfm/database';
import { createWebCipher } from '../../../secrets/cipher';
import { createMemoryWorkspaceService } from '../workspace-service';
import { importMarkdownPages, slugifyWorkspaceFile } from './workspace-import';

function makeService() {
  const db = createDatabase(':memory:');
  const service = createMemoryWorkspaceService({ db, cipher: createWebCipher() });
  return { db, service };
}

const OPTIONS = { target: 'topics', conflict: 'new', confirmOverwrite: false } as const;

describe('v5.4 Markdown 导入', () => {
  it('文件名转 slug 并写入目标目录', () => {
    expect(slugifyWorkspaceFile('Hello World!.md')).toBe('hello-world');
    expect(slugifyWorkspaceFile('目录\\Note.md')).toBe('note');
    expect(slugifyWorkspaceFile('!!!.md')).toBe('import');

    const { db, service } = makeService();
    const result = service.importMarkdown(
      'a1',
      [{ name: 'Deploy Notes.md', bytes: strToU8('# 部署\n先跑迁移') }],
      OPTIONS,
    );
    expect(result.imported).toBe(1);
    expect(result.pages[0]?.path).toBe('/memory/topics/deploy-notes.md');
    expect(service.read('a1', '/memory/topics/deploy-notes.md')?.content).toContain('先跑迁移');
    db.close();
  });

  it('new 冲突生成 -2 后缀，不覆盖已有页面', () => {
    const { db, service } = makeService();
    service.write({ assistantId: 'a1', path: '/memory/topics/note.md', content: '旧', actor: 'agent' });
    const result = service.importMarkdown(
      'a1',
      [{ name: 'note.md', bytes: strToU8('新') }],
      OPTIONS,
    );
    expect(result.conflicts).toEqual(['/memory/topics/note.md']);
    expect(result.pages[0]?.path).toBe('/memory/topics/note-2.md');
    expect(service.read('a1', '/memory/topics/note.md')?.content).toBe('旧');
    db.close();
  });

  it('overwrite 未确认时拒绝且不落盘，确认后写入新版本', () => {
    const { db, service } = makeService();
    service.write({ assistantId: 'a1', path: '/memory/topics/note.md', content: '旧', actor: 'agent' });
    expect(() =>
      service.importMarkdown(
        'a1',
        [{ name: 'note.md', bytes: strToU8('新') }],
        { target: 'topics', conflict: 'overwrite', confirmOverwrite: false },
      ),
    ).toThrow(/二次确认/);
    expect(service.read('a1', '/memory/topics/note.md')?.content).toBe('旧');

    const result = service.importMarkdown(
      'a1',
      [{ name: 'note.md', bytes: strToU8('新') }],
      { target: 'topics', conflict: 'overwrite', confirmOverwrite: true },
    );
    expect(result.pages[0]?.version).toBe(2);
    expect(service.read('a1', '/memory/topics/note.md')?.content).toBe('新');
    db.close();
  });

  it('zip 只导入 .md，忽略目录与其他扩展名；损坏 zip 报错', () => {
    const { db, service } = makeService();
    const zip = zipSync({
      'a.md': strToU8('# A'),
      'nested/b.md': strToU8('# B'),
      'skip.txt': strToU8('x'),
    });
    const result = service.importMarkdown(
      'a1',
      [{ name: 'pages.zip', bytes: zip }],
      { ...OPTIONS, target: 'wiki' },
    );
    expect(result.imported).toBe(2);
    expect(result.skipped).toBe(1);
    expect(result.pages.map((item) => item.path)).toEqual([
      '/memory/wiki/a.md',
      '/memory/wiki/b.md',
    ]);

    expect(() =>
      importMarkdownPages(
        'a1',
        [{ name: 'broken.zip', bytes: strToU8('not-a-zip') }],
        OPTIONS,
        {
          repo: {
            findNode: () => null,
            recordEvent: () => undefined,
          } as never,
          write: () => {
            throw new Error('should not write');
          },
        },
      ),
    ).toThrow(/无法解析/);
    db.close();
  });

  it('v7.70：zip 解压后总体积超预算时拒绝导入（防压缩炸弹）', () => {
    const { db, service } = makeService();
    const bomb = new Uint8Array(72);
    const view = new DataView(bomb.buffer);
    view.setUint32(0, 0x02014b50, true); // 中央目录签名
    view.setUint32(24, 64 * 1024 * 1024 + 1, true); // 声明解压后体积超 64MB
    view.setUint16(28, 4, true);
    view.setUint32(50, 0x06054b50, true); // EOCD
    view.setUint16(50 + 10, 1, true);
    view.setUint32(50 + 16, 0, true);
    expect(() =>
      service.importMarkdown('a1', [{ name: 'bomb.zip', bytes: bomb }], OPTIONS),
    ).toThrow(/解压后体积超过上限/);
    db.close();
  });

  it('v7.70：批量导入中途超配额整体回滚，不留下半批页面与事件', () => {
    const { db, service } = makeService();
    createSettingsRepository(db).setJson('app-settings', { memoryWorkspaceMaxFiles: 3 });
    expect(() =>
      service.importMarkdown(
        'a1',
        [
          { name: 'a.md', bytes: strToU8('# A') },
          { name: 'b.md', bytes: strToU8('# B') },
        ],
        OPTIONS,
      ),
    ).toThrow(/页面数已达上限/);
    const paths = service
      .tree('a1')
      .map((item) => item.path)
      .sort();
    expect(paths).toEqual(['/memory/global.md', '/memory/wiki/index.md']);
    const events = db
      .prepare(
        `SELECT COUNT(*) AS n FROM memory_workspace_events WHERE path = '/memory/topics/a.md'`,
      )
      .get() as { n: number };
    expect(events.n).toBe(0);
    db.close();
  });

  it('new 冲突超过 99 个后缀后继续递增，不覆盖已有页面', () => {
    const { db, service } = makeService();
    service.write({
      assistantId: 'a1',
      path: '/memory/topics/note.md',
      content: '原始',
      actor: 'agent',
    });
    for (let index = 2; index <= 99; index += 1) {
      service.write({
        assistantId: 'a1',
        path: `/memory/topics/note-${index}.md`,
        content: `副本${index}`,
        actor: 'agent',
      });
    }
    const result = service.importMarkdown(
      'a1',
      [{ name: 'note.md', bytes: strToU8('新导入') }],
      OPTIONS,
    );
    expect(result.pages[0]?.path).toBe('/memory/topics/note-100.md');
    expect(service.read('a1', '/memory/topics/note.md')?.content).toBe('原始');
    expect(service.read('a1', '/memory/topics/note-99.md')?.content).toBe('副本99');
    db.close();
  });
});
