import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { createWebCipher } from '@wbfm/core/secrets';
import { recordPerformanceStory } from '@wbfm/core/story-line';
import type { StoryReview } from '@wbfm/shared/types';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { GET as listReviews, POST as generateReview } from './route';
import { GET as getReview, PATCH as updateReview } from './[reviewId]/route';
import { POST as confirmReview } from './[reviewId]/confirm/route';
import { POST as discardReview } from './[reviewId]/discard/route';

const at = '2026-12-09T12:00:00.000Z';
const weekKey = '2026-12-07';
const review: StoryReview = {
  id: 'r1', assistantId: 'a', weekKey, weekStart: 's', weekEnd: 'e', status: 'draft',
  title: '一周', content: '正文', version: 1, generation: {}, invalidReason: null,
  sources: [], createdAt: at, updatedAt: at, confirmedAt: null, discardedAt: null,
};
const request = (body?: unknown, method = 'POST', query = 'assistantId=builtin-general') =>
  new Request(`http://127.0.0.1/api/story-line/reviews?${query}`, {
    method, headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const params = (reviewId = 'r1') => ({ params: Promise.resolve({ reviewId }) });

describe('story review API', () => {
  let db: DatabaseInstance;
  beforeEach(() => {
    db = createDatabase(':memory:');
    const services = __buildContainerForTest(db, createWebCipher());
    services.storyLine.generator.generate = vi.fn(async () => review);
  });
  afterEach(() => { __setContainerForTest(null); db.close(); });

  it('生成/列表/详情/编辑/确认/丢弃走统一包络与动态参数校验', async () => {
    recordPerformanceStory(db, { sceneId: 's1', title: '首演', occurredAt: at });
    const generated = await generateReview(request({ weekKey }));
    expect(generated.status).toBe(201);
    expect((await generated.json()).data.id).toBe('r1');

    const listed = await listReviews(request(undefined, 'GET'));
    expect(listed.status).toBe(200);
    expect((await listed.json()).data).toMatchObject({ items: [], nextCursor: null });

    const missing = await getReview(request(undefined, 'GET'), params('missing'));
    expect(missing.status).toBe(404);
    const invalidParams = await getReview(request(undefined, 'GET'), params(''));
    expect(invalidParams.status).toBe(422);
    const invalidBody = await generateReview(request({ weekKey: '2026-12-08' }));
    expect(invalidBody.status).toBe(422);
    const missingAssistant = await listReviews(request(undefined, 'GET', ''));
    expect(missingAssistant.status).toBe(422);
  });

  it('真实 SQLite 状态机：编辑版本冲突、跨助手 404、确认和丢弃', async () => {
    db.prepare(`INSERT INTO story_reviews(id,assistant_id,week_key,week_start,week_end,status,
      title,content,created_at,updated_at) VALUES('r1','a',?, 's','e','draft','标题','正文',?,?)`)
      .run(weekKey, at, at);
    db.prepare(`INSERT INTO story_review_sources(review_id,event_id,source_key,created_at)
      VALUES('r1','missing','missing',?)`).run(at);
    const denied = await getReview(request(undefined, 'GET', 'assistantId=b'), params());
    expect(denied.status).toBe(404);
    const conflict = await updateReview(
      request({ title: '新', expectedVersion: 9 }, 'PATCH', 'assistantId=a'), params());
    expect(conflict.status).toBe(409);
    const invalid = await confirmReview(
      request({ expectedVersion: 1 }, 'POST', 'assistantId=a'), params());
    expect(invalid.status).toBe(409);
    expect((await invalid.json()).error.message).toContain('source-set-incomplete');
    const discarded = await discardReview(
      request({ expectedVersion: 2 }, 'POST', 'assistantId=a'), params());
    expect(discarded.status).toBe(200);
    expect((await discarded.json()).data).toMatchObject({ status: 'discarded', content: '' });
  });
});
