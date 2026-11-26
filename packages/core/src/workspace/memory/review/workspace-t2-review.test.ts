import { describe, expect, it } from 'vitest';
import { createDatabase, createMemoryRepository } from '@wbfm/database';
import { createWebCipher } from '../../../secrets/cipher';
import { createMemoryService } from '../../../memory/memory-service';
import { createMemoryWorkspaceService } from '../workspace-service';

function makeService() {
  const db = createDatabase(':memory:');
  const service = createMemoryWorkspaceService({ db, cipher: createWebCipher() });
  return { db, service };
}

function seedPages(
  service: ReturnType<typeof createMemoryWorkspaceService>,
  assistantId: string,
  pages: Array<[string, string]>,
): void {
  for (const [path, content] of pages) {
    service.write({ assistantId, path, content, actor: 'agent' });
  }
}

describe('v5.4 T2 确认链路', () => {
  const PATHS = [
    '/memory/topics/a.md',
    '/memory/topics/b.md',
    '/memory/topics/c.md',
  ] as const;

  it('批量合并只建复核项（即使 T1 自动通过开启），确认后才写入并留审计', async () => {
    const { db, service } = makeService();
    seedPages(service, 'a1', [
      [PATHS[0], '# A\n内容A'],
      [PATHS[1], '# B\n内容B'],
      [PATHS[2], '# C\n内容C'],
    ]);

    const review = service.requestBulkMerge('a1', [...PATHS], '/memory/topics/merged.md');
    expect(review.action).toBe('bulk');
    expect(review.status).toBe('pending');
    expect(review.expiresAt).toBeTruthy();
    expect(service.read('a1', '/memory/topics/merged.md')).toBeNull();
    expect(service.read('a1', PATHS[0])?.content).toContain('内容A');

    const approved = await service.approveReview(review.id);
    expect(approved.status).toBe('approved');
    const merged = service.read('a1', '/memory/topics/merged.md');
    expect(merged?.content).toContain('## A');
    expect(merged?.content).toContain('内容B');
    expect(merged?.content).toContain('内容C');
    expect(service.read('a1', PATHS[0])).toBeNull();
    expect(service.read('a1', PATHS[2])).toBeNull();
    const actions = service.listEvents('a1').map((event) => event.action);
    expect(actions).toContain('workspace_bulk_merge');
    expect(actions).toContain('workspace_review_approved');
    db.close();
  });

  it('T2 到期一律 rejected 且不落盘', async () => {
    const { db, service } = makeService();
    seedPages(service, 'a1', [
      [PATHS[0], 'A'],
      [PATHS[1], 'B'],
      [PATHS[2], 'C'],
    ]);
    const review = service.requestBulkMerge('a1', [...PATHS], '/memory/topics/merged.md');

    const resolved = await service.expireReviews(
      'a1',
      new Date(Date.now() + 169 * 3600_000),
    );
    expect(resolved).toBe(1);
    expect(service.read('a1', '/memory/topics/merged.md')).toBeNull();
    expect(service.read('a1', PATHS[0])).not.toBeNull();
    const rejected = service
      .listEvents('a1')
      .find((event) => event.action === 'workspace_review_rejected');
    expect(rejected?.after).toMatchObject({ reviewId: review.id, kind: 't2-expired' });
    db.close();
  });

  it('拒绝 T2 只写审计，不落盘', async () => {
    const { db, service } = makeService();
    seedPages(service, 'a1', [
      [PATHS[0], 'A'],
      [PATHS[1], 'B'],
      [PATHS[2], 'C'],
    ]);
    const review = service.requestBulkMerge('a1', [...PATHS], '/memory/topics/merged.md');

    const rejected = await service.rejectReview(review.id);
    expect(rejected.status).toBe('rejected');
    expect(service.read('a1', '/memory/topics/merged.md')).toBeNull();
    expect(service.read('a1', PATHS[0])?.content).toBe('A');
    expect(
      service.listEvents('a1').some((event) => event.action === 'workspace_review_rejected'),
    ).toBe(true);
    db.close();
  });

  it('跨助手导入确认后复制页面，并记录来源审计', async () => {
    const { db, service } = makeService();
    service.write({
      assistantId: 'a1',
      path: '/memory/topics/deploy.md',
      content: '# 部署\n先跑迁移',
      actor: 'agent',
    });
    expect(() =>
      service.requestCrossImport('a1', 'a1', ['/memory/topics/deploy.md']),
    ).toThrow(/不能相同/);

    const review = service.requestCrossImport('b1', 'a1', ['/memory/topics/deploy.md']);
    expect(review.action).toBe('import');
    expect(service.read('b1', '/memory/topics/deploy.md')).toBeNull();

    await service.approveReview(review.id);
    expect(service.read('b1', '/memory/topics/deploy.md')?.content).toContain('先跑迁移');
    const event = service
      .listEvents('b1')
      .find((item) => item.action === 'workspace_import_cross');
    expect(event?.after).toMatchObject({ sourceAssistantId: 'a1', imported: 1 });
    db.close();
  });

  it('v5.5 硬约束：提交只建 T2 复核，确认后才写入并 pinned', async () => {
    const { db, service } = makeService();
    const memories = createMemoryService({ db, cipher: createWebCipher() });
    const review = service.requestConstraintChange({
      assistantId: 'a1',
      content: '用户对花生过敏',
      subjectKey: 'allergy:peanut',
    });
    expect(review.action).toBe('constraint');
    expect(review.status).toBe('pending');
    expect(review.path).toBeNull();
    expect(memories.list({ kind: 'constraint' })).toHaveLength(0);

    const approved = await service.approveReview(review.id);
    expect(approved.status).toBe('approved');
    const created = memories.list({ kind: 'constraint' });
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      content: '用户对花生过敏',
      pinned: true,
      status: 'active',
      scope: 'assistant',
      assistantId: 'a1',
      subjectKey: 'allergy:peanut',
    });
    db.close();
  });

  it('v5.5 固定项：只允许当前助手的 active 记忆，确认后切换 pinned', async () => {
    const { db, service } = makeService();
    const repo = createMemoryRepository(db);
    const target = repo.add({
      kind: 'fact',
      content: '偏好中文回复',
      importance: 0.6,
      scope: 'assistant',
      assistantId: 'a1',
    });
    const other = repo.add({
      kind: 'fact',
      content: '其他助手的记忆',
      importance: 0.6,
      scope: 'assistant',
      assistantId: 'a2',
    });
    const global = repo.add({ kind: 'fact', content: '全局记忆', importance: 0.5 });
    expect(() =>
      service.requestPinnedChange({ assistantId: 'a1', memoryId: other.id, pinned: true }),
    ).toThrow(/作用域/);
    expect(() =>
      service.requestPinnedChange({ assistantId: 'a1', memoryId: global.id, pinned: true }),
    ).toThrow(/作用域/);

    const review = service.requestPinnedChange({
      assistantId: 'a1',
      memoryId: target.id,
      pinned: true,
    });
    expect(review.status).toBe('pending');
    expect(repo.findById(target.id)?.pinned).toBe(false);

    await service.approveReview(review.id);
    expect(repo.findById(target.id)?.pinned).toBe(true);
    expect(repo.list({ kind: 'fact' }).find((item) => item.id === target.id)).toBeTruthy();

    const unpin = service.requestPinnedChange({
      assistantId: 'a1',
      memoryId: target.id,
      pinned: false,
    });
    await service.approveReview(unpin.id);
    expect(repo.findById(target.id)?.pinned).toBe(false);
    db.close();
  });

  it('v5.5 T2 拒绝与到期只写审计，不写记忆', async () => {
    const { db, service } = makeService();
    const memories = createMemoryService({ db, cipher: createWebCipher() });
    const rejectedReview = service.requestConstraintChange({
      assistantId: 'a1',
      content: '用户不吃香菜',
    });
    await service.rejectReview(rejectedReview.id);
    const expiring = service.requestConstraintChange({
      assistantId: 'a1',
      content: '用户以后不用 npm',
    });
    const resolved = await service.expireReviews('a1', new Date(Date.now() + 169 * 3600_000));
    expect(resolved).toBeGreaterThanOrEqual(1);
    expect(memories.list({ kind: 'constraint' })).toHaveLength(0);
    const rejected = service
      .listEvents('a1')
      .filter((event) => event.action === 'workspace_review_rejected');
    expect(rejected.length).toBeGreaterThanOrEqual(2);
    expect(rejected.some((event) => event.after?.kind === 't2-expired')).toBe(true);
    db.close();
  });

  it('批量合并少于 3 页或包含保留页时直接拒绝', () => {
    const { db, service } = makeService();
    seedPages(service, 'a1', [
      [PATHS[0], 'A'],
      [PATHS[1], 'B'],
    ]);
    expect(() =>
      service.requestBulkMerge('a1', [PATHS[0], PATHS[1]], '/memory/topics/merged.md'),
    ).toThrow(/至少需要 3/);
    expect(() =>
      service.requestBulkMerge(
        'a1',
        [PATHS[0], PATHS[1], '/memory/global.md'],
        '/memory/topics/merged.md',
      ),
    ).toThrow(/保留|不参与/);
    db.close();
  });
});
