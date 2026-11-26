import { describe, expect, it } from 'vitest';
import {
  createDatabase,
  createMemoryWorkspaceRepository,
  createSettingsRepository,
} from '@wbfm/database';
import { createWebCipher } from '../../secrets/cipher';
import { createMemoryWorkspaceService } from '../memory/workspace-service';

function makeService() {
  const db = createDatabase(':memory:');
  const service = createMemoryWorkspaceService({ db, cipher: createWebCipher() });
  return { db, service };
}

function setWorkspaceSettings(
  db: ReturnType<typeof createDatabase>,
  patch: Record<string, unknown>,
): void {
  createSettingsRepository(db).setJson('app-settings', patch);
}

const PAGE = '/memory/topics/lab.md';

describe('v5.4 工作区收口（M4）', () => {
  it('服务端 diff 返回两版本逐行结果，版本缺失报 404 语义', () => {
    const { db, service } = makeService();
    service.write({ assistantId: 'a1', path: PAGE, content: 'a\nb', actor: 'agent' });
    service.write({ assistantId: 'a1', path: PAGE, content: 'a\nc', actor: 'agent' });

    const diff = service.diff('a1', PAGE, 1);
    expect(diff.fromVersion).toBe(1);
    expect(diff.toVersion).toBe(2);
    expect(diff.lines).toContainEqual({ type: 'del', text: 'b' });
    expect(diff.lines).toContainEqual({ type: 'add', text: 'c' });
    expect(() => service.diff('a1', PAGE, 1, 99)).toThrow(/保留期/);
    db.close();
  });

  it('限额读取设置并即时生效：单文件/总量/文件数', () => {
    const { db, service } = makeService();
    setWorkspaceSettings(db, { memoryWorkspaceMaxFileBytes: 4096 });
    expect(() =>
      service.write({ assistantId: 'a1', path: PAGE, content: 'x'.repeat(4097), actor: 'agent' }),
    ).toThrow(/超过上限 4KB/);

    setWorkspaceSettings(db, {
      memoryWorkspaceMaxFileBytes: 262144,
      memoryWorkspaceMaxTotalBytes: 65536,
    });
    expect(() =>
      service.write({ assistantId: 'a1', path: PAGE, content: 'y'.repeat(70_000), actor: 'agent' }),
    ).toThrow(/总体积/);

    setWorkspaceSettings(db, { memoryWorkspaceMaxTotalBytes: 2_097_152, memoryWorkspaceMaxFiles: 3 });
    service.write({ assistantId: 'a1', path: '/memory/topics/one.md', content: '1', actor: 'agent' });
    expect(() =>
      service.write({ assistantId: 'a1', path: '/memory/topics/two.md', content: '2', actor: 'agent' }),
    ).toThrow(/上限 3 个/);
    db.close();
  });

  it('写入按设置裁剪版本历史，启动裁剪同时收敛版本与事件', () => {
    const { db, service } = makeService();
    setWorkspaceSettings(db, { memoryWorkspaceRevisionRetention: 10 });
    for (let index = 0; index < 15; index += 1) {
      service.write({ assistantId: 'a1', path: PAGE, content: `v${index}`, actor: 'agent' });
    }
    expect(service.history('a1', PAGE, 50)).toHaveLength(10);

    const repo = createMemoryWorkspaceRepository(db);
    for (let index = 0; index < 1_005; index += 1) {
      repo.recordEvent({ assistantId: 'a1', action: 'workspace_update', actor: 'user' });
    }
    service.pruneRetention('a1');
    expect(repo.countEvents('a1', 'workspace_update')).toBeLessThanOrEqual(1_000);
    db.close();
  });
});
