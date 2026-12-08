import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  createStoryEventRepo,
  createStoryReviewRepo,
  createStoryThreadRepo,
  type DatabaseInstance,
} from '@wbfm/database';
import { storyRecallInputSchema } from '@wbfm/shared/schemas';
import { recallStory, renderStoryRecall } from './review-recall';
import { storyRecallTool } from '../../tools/story-line/story-recall-tool';
import type { ToolContext } from '../../tools/types';

const at = '2026-12-09T12:00:00.000Z';
const weekKey = '2026-12-07';

describe('story_recall 数据面', () => {
  let db: DatabaseInstance;
  beforeEach(() => { db = createDatabase(':memory:'); });
  afterEach(() => db.close());

  function event(id: string, threadId: string | null = null) {
    createStoryEventRepo(db).insert({ id, sourceType: 'performance', sourceKey: `performance:${id}`,
      sourceEventId: id, threadId, eventType: 'scene', title: `事件 ${id}`, occurredAt: at,
      createdAt: at, updatedAt: at });
  }

  function review(id: string, assistantId: string, status: string, content = `正文 ${id}`, eventId = 'e1') {
    return createStoryReviewRepo(db).insert({ id, assistantId, weekKey, weekStart: 's', weekEnd: 'e',
      status: status as 'confirmed', title: id, content, createdAt: at, updatedAt: at },
    [{ eventId, memoryId: null, sourceKey: `performance:${eventId}`, meetingId: null }]);
  }

  it('只返回当前助手 confirmed 且来源有效的回顾，排除草案/丢弃/失效和他人', () => {
    event('e1');
    review('confirmed', 'a', 'confirmed');
    review('draft', 'a', 'draft');
    review('discarded', 'a', 'discarded');
    review('other', 'b', 'confirmed');
    const result = recallStory(db, { assistantId: 'a' }, { limit: 20 });
    expect(result.reviews.map((item) => item.id)).toEqual(['confirmed']);
    expect(result.events.map((item) => item.id)).toEqual(['e1']);
    const text = renderStoryRecall(result);
    expect(text).toContain('正文 confirmed');
    expect(text).not.toContain('正文 draft');
    expect(text).not.toContain('正文 other');

    createStoryEventRepo(db).forget('e1', at);
    const invalid = recallStory(db, { assistantId: 'a' }, { limit: 20 });
    expect(invalid.reviews).toHaveLength(0);
    expect(invalid.events).toHaveLength(0);
    expect(db.prepare(`SELECT status,content FROM story_reviews WHERE id='confirmed'`).get())
      .toMatchObject({ status: 'invalidated', content: '' });
  });

  it('关键词、周键、线索与 limit 生效，输出有界', () => {
    createStoryThreadRepo(db).insert({ id: 't1', title: '发布', createdAt: at, updatedAt: at });
    event('e1', 't1');
    event('e2');
    review('r1', 'a', 'confirmed', '发布顺利', 'e1');
    const byThread = recallStory(db, { assistantId: 'a' }, { threadId: 't1', limit: 6 });
    expect(byThread.reviews.map((item) => item.id)).toEqual(['r1']);
    expect(byThread.events.map((item) => item.id)).toEqual(['e1']);
    const byKeyword = recallStory(db, { assistantId: 'a' }, { query: '不存在', limit: 6 });
    expect(byKeyword.reviews).toHaveLength(0);
    expect(byKeyword.events).toHaveLength(0);
    const byWeek = recallStory(db, { assistantId: 'a' }, { weekKey, limit: 1 });
    expect(byWeek.events).toHaveLength(1);
    expect(() => recallStory(db, { assistantId: 'a' }, { weekKey: '2026-12-08', limit: 6 }))
      .toThrow(/周一/);
  });

  it('工具拒绝伪造 assistantId，可信上下文缺失/异常时降级且不抛给聊天', async () => {
    const parsed = storyRecallInputSchema.safeParse({ assistantId: 'b' });
    expect(parsed.success).toBe(false);
    const ctx = { assistantId: 'a', recallStory: () => ({ output: '故事', count: 1 }) } as unknown as ToolContext;
    const ok = await storyRecallTool.run({}, ctx);
    expect(ok).toMatchObject({ ok: true });
    const forged = await storyRecallTool.run({ assistantId: 'b' }, ctx);
    expect(forged.ok).toBe(false);
    const missing = await storyRecallTool.run({}, {} as ToolContext);
    expect(missing.ok).toBe(false);
    const broken = await storyRecallTool.run({}, { assistantId: 'a', recallStory: () => {
      throw new Error('db down');
    } } as unknown as ToolContext);
    expect(broken).toMatchObject({ ok: false, summary: '故事回忆降级',
      output: '故事回忆暂时不可用，请稍后重试' });
    expect(broken.output).not.toContain('db down');
    expect(storyRecallTool.permission).toBe('read');
  });
});
