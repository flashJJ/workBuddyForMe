import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  createMeetingMemorySourceRepo,
  createMemoryRepository,
  createStoryEventRepo,
  createStoryReviewRepo,
  reviewSourceIntegrity,
  type DatabaseInstance,
} from '@wbfm/database';
import type { StoryReviewSource } from '@wbfm/shared/types';
import { restoreStoryLine } from '../../tracks/story-line';
import { filterEventsFiles, eventsTotal } from '../../../portability/export/incremental-filter';

const at = '2026-12-08T00:00:00.000Z';
const baseReview = {
  assistantId: 'a', weekKey: '2026-12-07', weekStart: at, weekEnd: at,
  title: '回顾标题', content: '不得泄漏的正文', version: 2,
  generation: { model: 'm1' }, createdAt: at, updatedAt: at,
};
const performanceSource = {
  eventId: 'e1', memoryId: null, sourceKey: 'performance:e1', meetingId: null, createdAt: at,
};

function event(id = 'e1', patch: Record<string, unknown> = {}) {
  return {
    id, sourceType: 'performance', sourceKey: `performance:${id}`, sourceEventId: id,
    sceneId: id, eventType: 'scene', title: id, occurredAt: at, createdAt: at,
    updatedAt: at, status: 'active', version: 1, ...patch,
  };
}

function review(id: string, patch: Record<string, unknown> = {}) {
  return {
    id, ...baseReview,
    generation: { ...baseReview.generation, ...reviewSourceIntegrity([performanceSource]) },
    weekKey: `w-${id}`, status: 'confirmed', ...patch,
  };
}

function withIntegrity(reviewRow: ReturnType<typeof review>, sources: StoryReviewSource[]) {
  return {
    ...reviewRow,
    generation: { ...reviewRow.generation, ...reviewSourceIntegrity(sources) },
  };
}

function completeReview(
  id: string,
  patch: Record<string, unknown> = {},
  source: StoryReviewSource = performanceSource,
) {
  return withIntegrity(review(id, patch), [source]);
}

describe('v13 回顾恢复安全', () => {
  let db: DatabaseInstance;
  beforeEach(() => {
    db = createDatabase(':memory:');
    db.prepare(`INSERT INTO assistants(id,name,emoji,color,system_prompt,temperature,top_p,
      enabled_tools,retrieve_always,is_builtin,sort_order,created_at,updated_at)
      VALUES('a','A',NULL,NULL,'',1,1,'[]',0,0,0,?,?)`).run(at, at);
  });
  afterEach(() => db.close());

  function restore(reviews: unknown[], sources: unknown[], events: unknown[] = [event()]) {
    return restoreStoryLine(db, { events, threads: [], migrations: [], reviews, reviewSources: sources });
  }

  it('有效 confirmed/draft/discarded/invalidated 保留状态，坏行与无主来源跳过', () => {
    const counts = restore([
      review('r1'), review('r2', { status: 'draft' }),
      review('r3', { status: 'discarded', title: '', content: '' }),
      review('r4', { status: 'invalidated', title: '', content: '' }),
      { id: 'bad' },
    ], [
      { ...performanceSource, reviewId: 'r1' },
      { ...performanceSource, reviewId: 'r2' },
      { ...performanceSource, reviewId: 'r3' },
      { ...performanceSource, reviewId: 'r4' },
      { ...performanceSource, reviewId: 'orphan' },
      { reviewId: 'bad-source', eventId: 42 },
    ]);
    expect(counts.reviews).toMatchObject({ imported: 4, skipped: 1 });
    expect(counts.sources.imported).toBe(4);
    expect(counts.sources.skipped).toBeGreaterThanOrEqual(2);
    expect(createStoryReviewRepo(db).get('r1')).toMatchObject({ status: 'confirmed',
      title: '回顾标题', content: '不得泄漏的正文', version: 2 });
    expect(createStoryReviewRepo(db).get('r2')?.status).toBe('draft');
    expect(createStoryReviewRepo(db).get('r3')?.status).toBe('discarded');
    expect(createStoryReviewRepo(db).get('r4')?.status).toBe('invalidated');
    expect(db.prepare(`SELECT COUNT(*) n FROM story_review_sources WHERE review_id='orphan'`)
      .get()).toMatchObject({ n: 0 });
  });

  it('篡改的 failed/discarded/invalidated 档案也不恢复标题或正文', () => {
    restore([
      review('failed', { status: 'failed' }),
      review('discarded', { status: 'discarded' }),
      review('invalidated', { status: 'invalidated' }),
    ], [
      { ...performanceSource, reviewId: 'failed' },
      { ...performanceSource, reviewId: 'discarded' },
      { ...performanceSource, reviewId: 'invalidated' },
    ]);
    for (const id of ['failed', 'discarded', 'invalidated']) {
      expect(createStoryReviewRepo(db).get(id)).toMatchObject({ title: '', content: '' });
    }
  });

  it('孤儿/篡改/遗忘/坏行/助手不存在均只留无正文 invalidated 审计行，来源保留用于核查', () => {
    const missingSource = { ...performanceSource, eventId: 'missing' };
    const tamperedSource = { ...performanceSource, sourceKey: 'performance:wrong' };
    const forgottenSource = { ...performanceSource, eventId: 'e2', sourceKey: 'performance:e2' };
    restore([
      completeReview('missing-event', {}, missingSource),
      completeReview('tampered', {}, tamperedSource),
      completeReview('forgotten', {}, forgottenSource),
      review('ghost-assistant', { assistantId: 'ghost' }), review('malformed-source'),
    ], [
      { ...missingSource, reviewId: 'missing-event' },
      { ...tamperedSource, reviewId: 'tampered' },
      { ...forgottenSource, reviewId: 'forgotten' },
      { ...performanceSource, reviewId: 'ghost-assistant' },
      { ...performanceSource, reviewId: 'malformed-source' },
      { reviewId: 'malformed-source', eventId: 42 },
    ], [event('e1'), event('e2', { status: 'forgotten' })]);

    for (const id of ['missing-event', 'tampered', 'forgotten', 'ghost-assistant', 'malformed-source']) {
      const row = createStoryReviewRepo(db).get(id);
      expect(row, id).toMatchObject({ status: 'invalidated', title: '', content: '' });
      expect(row?.invalidReason).toBeTruthy();
      expect(row?.sources).toHaveLength(1);
    }
    expect(createStoryReviewRepo(db).get('tampered')?.invalidReason).toBe('source-identity-mismatch');
    expect(createStoryReviewRepo(db).get('forgotten')?.invalidReason).toBe('source-forgotten');
    expect(createStoryReviewRepo(db).get('ghost-assistant')?.invalidReason)
      .toBe('source-assistant-unavailable');
  });

  it('来源集合被裁剪或缺少摘要时不保留 confirmed 正文，终态审计行不受影响', () => {
    const second = { ...performanceSource, eventId: 'e2', sourceKey: 'performance:e2' };
    const original = [performanceSource, second];
    const trimmed = withIntegrity(review('trimmed'), original);
    const legacy = review('legacy', { generation: { model: 'm1' } });
    restore([
      trimmed,
      legacy,
      review('discarded', { status: 'discarded', title: '', content: '' }),
    ], [
      { ...performanceSource, reviewId: 'trimmed' },
      { ...performanceSource, reviewId: 'legacy' },
      { ...performanceSource, reviewId: 'discarded' },
    ], [event('e1'), event('e2')]);

    expect(createStoryReviewRepo(db).get('trimmed')).toMatchObject({
      status: 'invalidated', title: '', content: '', invalidReason: 'source-set-incomplete',
    });
    expect(createStoryReviewRepo(db).get('trimmed')?.sources).toHaveLength(1);
    expect(createStoryReviewRepo(db).get('legacy')).toMatchObject({
      status: 'invalidated', title: '', content: '', invalidReason: 'source-set-incomplete',
    });
    expect(createStoryReviewRepo(db).get('discarded')?.status).toBe('discarded');
  });

  it('会议记忆撤权、过期、非法 global 与缺失会议来源不恢复 confirmed 正文', () => {
    const memoryRepo = createMemoryRepository(db);
    const allowed = memoryRepo.add({ kind: 'event', content: '授权', importance: 0.5,
      scope: 'meeting', source: 'meeting' });
    const expired = memoryRepo.add({ kind: 'event', content: '过期', importance: 0.5,
      scope: 'meeting', source: 'meeting', ttlAt: '2020-01-01T00:00:00Z' });
    const global = memoryRepo.add({ kind: 'event', content: '非法', importance: 0.5,
      scope: 'meeting', source: 'meeting' });
    db.prepare(`UPDATE memories SET scope='global' WHERE id=?`).run(global.id);
    const sources = createMeetingMemorySourceRepo(db);
    for (const [memoryId, sourceEventId] of [[allowed.id, 'allowed-evt'], [expired.id, 'expired-evt'],
      [global.id, 'global-evt']] as const) {
      sources.addSource({ id: `s-${sourceEventId}`, memoryId: String(memoryId), meetingId: 'm1',
        sourceEventKey: `decision:${sourceEventId}`, sourceEventId, eventType: 'decision',
        evidence: [], createdAt: at });
    }
    sources.addGrants(String(allowed.id), ['a'], at);
    sources.removeGrant(String(allowed.id), 'a');
    const meetingSource = (id: string, memoryId: string, sourceEventId: string,
      sourceKey = `${memoryId}:m1:decision:${sourceEventId}`) => ({
      ...performanceSource, eventId: id, memoryId, sourceKey, meetingId: 'm1',
    });
    const meetingEvent = (id: string, memoryId: string, sourceEventId: string) => event(id, {
      sourceType: 'meeting', sourceKey: `${memoryId}:m1:decision:${sourceEventId}`,
      sourceEventId, memoryId: String(memoryId), meetingId: 'm1', sceneId: null,
    });
    createStoryEventRepo(db).insert({ id: 'missing-source', sourceType: 'meeting',
      sourceKey: `${allowed.id}:m1:decision:no-source`, sourceEventId: 'no-source', meetingId: 'm1',
      memoryId: String(allowed.id), eventType: 'decision', title: '缺来源',
      occurredAt: at, createdAt: at, updatedAt: at });
    const revoked = meetingSource('revoked', String(allowed.id), 'allowed-evt');
    const expiredSource = meetingSource('expired', String(expired.id), 'expired-evt');
    const globalSource = meetingSource('global', String(global.id), 'global-evt');
    const missing = meetingSource('missing-source', String(allowed.id), 'no-source');
    restore([
      completeReview('revoked', {}, revoked),
      completeReview('expired', {}, expiredSource),
      completeReview('global', {}, globalSource),
      completeReview('missing-source', {}, missing),
    ], [
      { ...revoked, reviewId: 'revoked' },
      { ...expiredSource, reviewId: 'expired' },
      { ...globalSource, reviewId: 'global' },
      { ...missing, reviewId: 'missing-source' },
    ], [
      meetingEvent('revoked', String(allowed.id), 'allowed-evt'),
      meetingEvent('expired', String(expired.id), 'expired-evt'),
      meetingEvent('global', String(global.id), 'global-evt'),
      meetingEvent('missing-source', String(allowed.id), 'no-source'),
    ]);
    for (const id of ['revoked', 'expired', 'global', 'missing-source']) {
      expect(createStoryReviewRepo(db).get(id)).toMatchObject({
        status: 'invalidated', title: '', content: '',
      });
    }
  });
});

describe('v13 回顾增量', () => {
  it('按各自 createdAt 过滤且不传播删除，计数进入 events 总量', () => {
    const files: Record<string, string> = {
      'storyReviews.json': JSON.stringify([
        { id: 'old', createdAt: '2025-01-01T00:00:00Z', content: 'old' },
        { id: 'new', createdAt: at, content: 'new' },
      ]),
      'storyReviewSources.json': JSON.stringify([
        { reviewId: 'old', createdAt: '2025-01-01T00:00:00Z' },
        { reviewId: 'new', createdAt: at },
      ]),
    };
    const manifest = { files: 'events.json', assistantCount: 0, scheduleCount: 0, usageCount: 0,
      storyReviewCount: 2, storyReviewSourceCount: 2 };
    filterEventsFiles(files, manifest, '2026-01-01T00:00:00Z');
    expect(JSON.parse(files['storyReviews.json']!).map((row: { id: string }) => row.id)).toEqual(['new']);
    expect(JSON.parse(files['storyReviewSources.json']!)).toHaveLength(1);
    expect(manifest).toMatchObject({ storyReviewCount: 1, storyReviewSourceCount: 1 });
    expect(eventsTotal(manifest)).toBe(2);
  });
});
