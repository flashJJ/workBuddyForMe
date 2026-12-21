import { describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import { createDatabase, createSettingsRepository } from '@wbfm/database';
import { createWebCipher } from '../../secrets/cipher';
import { createMemoryWorkspaceService } from './workspace-service';

function makeService() {
  const db = createDatabase(':memory:');
  const service = createMemoryWorkspaceService({ db, cipher: createWebCipher() });
  return { db, service };
}

describe('memory workspace service', () => {
  it('首次访问播种仪表盘与 wiki 目录，可写可读可搜索', () => {
    const { db, service } = makeService();
    service.ensureWorkspace('a1');
    expect(service.tree('a1').map((item) => item.path)).toEqual([
      '/memory/global.md',
      '/memory/wiki/index.md',
    ]);

    const created = service.write({
      assistantId: 'a1',
      path: '/memory/topics/deploy.md',
      content: '# 部署\n部署前先跑迁移',
      actor: 'agent',
    });
    expect(created.version).toBe(1);
    expect(service.read('a1', '/memory/topics/deploy.md')?.content).toContain('部署');

    const appended = service.append({
      assistantId: 'a1',
      path: '/memory/topics/deploy.md',
      content: '并备份',
      actor: 'agent',
    });
    expect(appended.version).toBe(2);
    expect(service.search('a1', '备份')).toHaveLength(1);

    const history = service.history('a1', '/memory/topics/deploy.md');
    expect(history.map((item) => item.version)).toEqual([2, 1]);

    const block = service.buildPromptBlock('a1');
    expect(block.block).toContain('记忆工作区');
    expect(block.tokens).toBeLessThanOrEqual(400);
    db.close();
  });

  it('保留路径不可删除，版本可恢复，助手之间隔离', () => {
    const { db, service } = makeService();
    expect(() => service.delete('a1', '/memory/global.md', 'agent')).toThrow(/不可删除/);

    service.write({
      assistantId: 'a1',
      path: '/memory/topics/deploy.md',
      content: 'v1',
      actor: 'agent',
    });
    service.write({
      assistantId: 'a1',
      path: '/memory/topics/deploy.md',
      content: 'v2',
      actor: 'agent',
    });
    const restored = service.restore('a1', '/memory/topics/deploy.md', 1, 'user');
    expect(restored.content).toBe('v1');
    expect(restored.version).toBe(3);

    expect(service.read('b1', '/memory/topics/deploy.md')).toBeNull();
    expect(service.tree('b1').map((item) => item.path)).toEqual([
      '/memory/global.md',
      '/memory/wiki/index.md',
    ]);
    db.close();
  });

  it('单文件超限与非法路径被拒绝', () => {
    const { db, service } = makeService();
    expect(() =>
      service.write({
        assistantId: 'a1',
        path: '/memory/topics/too-big.md',
        content: 'x'.repeat(262_145),
        actor: 'agent',
      }),
    ).toThrow(/256KB/);
    expect(() =>
      service.write({
        assistantId: 'a1',
        path: '/memory/topics/../escape.md',
        content: 'x',
        actor: 'agent',
      }),
    ).toThrow(/路径不合法/);
    db.close();
  });

  it('高置信纠正自动通过，低置信进入复核队列并可由用户批准', async () => {
    const { db, service } = makeService();
    const auto = service.correctNote({
      assistantId: 'a1',
      path: '/memory/topics/deploy.md',
      content: '# 部署\n先跑迁移',
      evidenceMessageIds: ['m1'],
      confidence: 0.9,
    });
    expect(auto.applied).toBe(true);
    expect(service.getStats('a1').workspaceAutoApproved).toBe(1);

    const pending = service.correctNote({
      assistantId: 'a1',
      path: '/memory/topics/deploy.md',
      content: '# 部署\n先跑迁移再备份',
      evidenceMessageIds: ['m2'],
      confidence: 0.5,
    });
    expect(pending.applied).toBe(false);
    const reviews = service.listReviews('a1');
    expect(reviews).toHaveLength(1);
    expect(service.getStats('a1').workspacePendingReviews).toBe(1);

    const approved = await service.approveReview(reviews[0]!.id);
    expect(approved.status).toBe('approved');
    expect(service.read('a1', '/memory/topics/deploy.md')?.content).toContain('再备份');
    expect(service.listReviews('a1')).toHaveLength(0);
    expect(service.getStats('a1').workspacePendingReviews).toBe(0);
    db.close();
  });

  it('v5.5：待确认复核按来源会话返回，T2 与其他会话不返回', () => {
    const { db, service } = makeService();
    service.correctNote({
      assistantId: 'a1',
      path: '/memory/topics/deploy.md',
      content: '# 部署\n先跑迁移',
      evidenceMessageIds: ['m1'],
      confidence: 0.5,
      sourceConversationId: 'c1',
    });
    service.correctNote({
      assistantId: 'a1',
      path: '/memory/topics/other.md',
      content: '# 其他\n内容',
      evidenceMessageIds: ['m2'],
      confidence: 0.5,
      sourceConversationId: 'c2',
    });
    for (const name of ['a', 'b', 'c']) {
      service.write({
        assistantId: 'a1',
        path: `/memory/topics/${name}.md`,
        content: `# ${name}`,
        actor: 'agent',
      });
    }
    service.requestBulkMerge(
      'a1',
      ['/memory/topics/a.md', '/memory/topics/b.md', '/memory/topics/c.md'],
      '/memory/topics/merged.md',
    );

    const pending = service.pendingReviewsForConversation('a1', 'c1');
    expect(pending).toHaveLength(1);
    expect(pending[0]?.action).toBe('correct');
    expect(pending[0]?.path).toBe('/memory/topics/deploy.md');
    expect(pending[0]?.summary).toContain('先跑迁移');
    expect(service.pendingReviewsForConversation('a1', 'c2')).toHaveLength(1);
    expect(service.pendingReviewsForConversation('a1', 'c3')).toHaveLength(0);
    db.close();
  });

  it('等待期到期的纠正按置信度自动通过，低置信标记 expired', async () => {
    const { db, service } = makeService();
    createSettingsRepository(db).setJson('app-settings', {
      memoryWorkspaceAutoApproveT1: false,
      memoryWorkspaceT1ReviewHours: 0,
    });
    service.correctNote({
      assistantId: 'a1',
      path: '/memory/topics/deploy.md',
      content: '# 部署\n到期自动通过',
      evidenceMessageIds: ['m1'],
      confidence: 0.75,
    });
    service.correctNote({
      assistantId: 'a1',
      path: '/memory/topics/deploy.md',
      content: '# 部署\n到期拒绝',
      evidenceMessageIds: ['m2'],
      confidence: 0.3,
    });
    expect(service.listReviews('a1')).toHaveLength(2);

    const resolved = await service.expireReviews('a1', new Date(Date.now() + 1000));
    expect(resolved).toBe(2);
    expect(service.listReviews('a1')).toHaveLength(0);
    expect(service.read('a1', '/memory/topics/deploy.md')?.content).toContain('到期自动通过');
    db.close();
  });

  it('一键撤销 update/create/delete，Markdown 导出与统计可用', () => {
    const { db, service } = makeService();
    const path = '/memory/topics/undo.md';
    service.write({ assistantId: 'a1', path, content: 'v1', actor: 'agent' });
    service.write({ assistantId: 'a1', path, content: 'v2', actor: 'agent' });

    const updateEvent = service
      .listEvents('a1')
      .find((event) => event.action === 'workspace_update' && event.path === path)!;
    service.undo('a1', updateEvent.id);
    expect(service.read('a1', path)?.content).toBe('v1');
    expect(service.getStats('a1').workspaceRolledBack).toBe(1);

    const createEvent = service
      .listEvents('a1')
      .find((event) => event.action === 'workspace_create' && event.path === path)!;
    service.undo('a1', createEvent.id);
    expect(service.read('a1', path)).toBeNull();

    const restoredPath = '/memory/topics/restore-me.md';
    service.write({ assistantId: 'a1', path: restoredPath, content: 'keep', actor: 'agent' });
    service.delete('a1', restoredPath, 'user');
    const deleteEvent = service
      .listEvents('a1')
      .find((event) => event.action === 'workspace_delete' && event.path === restoredPath)!;
    service.undo('a1', deleteEvent.id);
    expect(service.read('a1', restoredPath)?.content).toBe('keep');

    const exported = service.exportMarkdown('a1');
    expect(exported.filename.endsWith('.zip')).toBe(true);
    const files = unzipSync(exported.bytes);
    expect(Object.keys(files)).toContain('global.md');
    expect(Object.keys(files)).toContain('topics/restore-me.md');
    expect(exported.fileCount).toBe(service.tree('a1').length);

    const stats = service.getStats('a1');
    expect(stats.workspaceFiles).toBe(service.tree('a1').length);
    expect(stats.workspaceRevisions).toBeGreaterThan(0);
    expect(stats.workspaceRolledBack).toBe(3);
    db.close();
  });
});
