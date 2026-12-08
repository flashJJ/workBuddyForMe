import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseInstance } from '../../client';
import { createStoryReviewRepo } from './story-review-repo';

const at = '2026-12-08T00:00:00.000Z';
const source = { eventId: 'e1', memoryId: 'm1', sourceKey: 'm1:meeting:decision:1', meetingId: 'meeting1' };

describe('故事回顾仓储', () => {
  let db: DatabaseInstance;
  beforeEach(() => { db = createDatabase(':memory:'); });
  afterEach(() => db.close());

  it('插入/读取来源、按周列出、乐观锁更新与状态时间', () => {
    const repo = createStoryReviewRepo(db);
    const review = repo.insert({ id: 'r1', assistantId: 'a', weekKey: '2026-12-07',
      weekStart: '2026-12-07T00:00:00.000Z', weekEnd: '2026-12-14T00:00:00.000Z',
      status: 'draft', title: '一周', content: '故事', createdAt: at, updatedAt: at }, [source]);
    expect(review.sources).toEqual([source]);
    expect(review.version).toBe(1);
    expect(repo.patch('r1', { status: 'confirmed', expectedVersion: 2, updatedAt: at })).toBe(false);
    const confirmed = repo.patch('r1', { status: 'confirmed', expectedVersion: 1,
      confirmedAt: at, updatedAt: at });
    expect(confirmed).toMatchObject({ status: 'confirmed', version: 2, confirmedAt: at });
    expect(repo.activeForWeek('a', '2026-12-07')?.id).toBe('r1');
    expect(repo.list({ assistantId: 'a', weekKey: '2026-12-07', status: 'confirmed' }).items).toHaveLength(1);
    expect(repo.list({ assistantId: 'b' }).items).toHaveLength(0);
    expect(repo.withSourceMemory('m1').map((item) => item.id)).toEqual(['r1']);
  });

  it('失效清空正文并释放当前周位，重复 patch 由版本保护', () => {
    const repo = createStoryReviewRepo(db);
    repo.insert({ id: 'r1', assistantId: 'a', weekKey: '2026-12-07',
      weekStart: 's', weekEnd: 'e', status: 'confirmed', title: '标题', content: '正文',
      createdAt: at, updatedAt: at }, [source]);
    const invalid = repo.patch('r1', { status: 'invalidated', title: '', content: '',
      invalidReason: 'source-revoked', expectedVersion: 1, updatedAt: at });
    expect(invalid).toMatchObject({ status: 'invalidated', title: '', content: '',
      invalidReason: 'source-revoked', version: 2 });
    expect(repo.activeForWeek('a', '2026-12-07')).toBeNull();
    expect(repo.patch('r1', { status: 'discarded', expectedVersion: 1, updatedAt: at })).toBe(false);
  });
});
