import { describe, expect, it } from 'vitest';
import { createDatabase } from '@wbfm/database';
import { createWebCipher } from '../../../secrets/cipher';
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
