import { describe, expect, it } from 'vitest';
import { createDatabase } from '../../../../client';
import { createMemoryWorkspaceRepository } from './workspace-repo';

function seed() {
  const db = createDatabase(':memory:');
  const repo = createMemoryWorkspaceRepository(db);
  return { db, repo };
}

describe('memory workspace repository', () => {
  it('创建、更新、版本、搜索、归档与恢复', () => {
    const { db, repo } = seed();
    const content = '# 目标\n部署前先跑迁移';
    const created = repo.createNode({
      assistantId: 'a1',
      path: '/memory/global.md',
      title: '仪表盘',
      kind: 'dashboard',
      content,
      contentHash: 'h1',
      actor: 'agent',
    });
    expect(created.version).toBe(1);
    expect(repo.findNode('a1', '/memory/global.md')?.content).toContain('部署');
    // v5.4：总量按 UTF-8 字节统计，中文不能按字符少算
    expect(repo.totalBytes('a1')).toBe(Buffer.byteLength(content, 'utf8'));

    const updated = repo.updateNode({
      assistantId: 'a1',
      path: '/memory/global.md',
      content: '# 目标\n部署前先跑迁移\n并备份',
      contentHash: 'h2',
      expectedVersion: 1,
      actor: 'agent',
    });
    expect(updated?.version).toBe(2);
    expect(repo.listRevisions(created.id).length).toBe(2);
    expect(repo.search('a1', '备份', 5)[0]?.path).toBe('/memory/global.md');

    expect(() =>
      repo.updateNode({
        assistantId: 'a1',
        path: '/memory/global.md',
        content: 'stale',
        contentHash: 'h3',
        expectedVersion: 1,
        actor: 'agent',
      }),
    ).toThrow(/版本冲突/);

    repo.archiveNode('a1', '/memory/global.md');
    expect(repo.findNode('a1', '/memory/global.md')).toBeNull();
    expect(repo.findNodeIncludingArchived('a1', '/memory/global.md')?.status).toBe('archived');
    repo.restoreNode('a1', '/memory/global.md');
    expect(repo.findNode('a1', '/memory/global.md')?.status).toBe('active');
    db.close();
  });

  it('按助手隔离，链接与复核可读写', () => {
    const { db, repo } = seed();
    const created = repo.createNode({
      assistantId: 'a1',
      path: '/memory/topics/deploy.md',
      title: '部署',
      kind: 'page',
      content: '部署前先跑迁移',
      contentHash: 'h1',
      actor: 'agent',
    });
    expect(repo.findNode('b1', '/memory/topics/deploy.md')).toBeNull();
    expect(repo.listNodes('b1')).toHaveLength(0);

    repo.replaceLinks(created.id, [
      { toPath: '/memory/wiki/index.md', relation: 'wiki' },
    ]);
    expect(repo.listLinks(created.id)).toHaveLength(1);
    expect(repo.listBacklinks('/memory/wiki/index.md', 'a1')).toHaveLength(1);
    expect(repo.listBacklinks('/memory/wiki/index.md', 'b1')).toHaveLength(0);

    const review = repo.createReview({
      assistantId: 'a1',
      action: 'promote',
      path: '/memory/topics/deploy.md',
      payload: { content: '部署前先跑迁移' },
      expiresAt: null,
    });
    expect(repo.listPendingReviews('a1')).toHaveLength(1);
    repo.resolveReview(review.id, 'approved', 'user');
    expect(repo.findReview(review.id)?.status).toBe('approved');
    expect(repo.listPendingReviews('a1')).toHaveLength(0);

    expect(repo.countEvents('a1', 'workspace_create')).toBe(1);
    expect(repo.listEvents('a1').length).toBeGreaterThanOrEqual(1);
    db.close();
  });
});
