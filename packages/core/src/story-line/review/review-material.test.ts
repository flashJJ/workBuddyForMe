import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDatabase,
  createStoryEventRepo,
  type DatabaseInstance,
} from '@wbfm/database';
import { createWebCipher } from '../../secrets/cipher';
import { createMemoryService } from '../../memory/memory-service';
import { resolveEmbeddingTarget } from '../../ingestion/embedding-target';
import { collectReviewMaterial, REVIEW_MAX_EVENTS,
  REVIEW_MAX_USER_PROMPT_BYTES, REVIEW_MAX_USER_PROMPT_CHARS } from './review-material';
import { createReviewGenerator } from './review-generate';
import { resolveReviewWeek, currentReviewWeek } from './review-week';
import { makeLocalDate } from '../../self/temporal/self-date-math';
import { recordConfirmedMeetingSource } from '../meeting/ingest';

vi.mock('../../ingestion/embedding-target', () => ({ resolveEmbeddingTarget: vi.fn() }));

const week = '2026-12-07';
const at = (day: string) => `2026-12-${day}T12:00:00.000Z`;

describe('周回顾素材', () => {
  let db: DatabaseInstance;
  let memory: ReturnType<typeof createMemoryService>;
  beforeEach(() => {
    db = createDatabase(':memory:');
    vi.mocked(resolveEmbeddingTarget).mockReturnValue(null);
    memory = createMemoryService({ db, cipher: createWebCipher() });
  });
  afterEach(() => db.close());

  it('周键必须为周一，本地当前周计算周一起止', () => {
    const expectedStart = makeLocalDate(2026, 12, 7).toISOString();
    const expectedEnd = makeLocalDate(2026, 12, 14).toISOString();
    expect(resolveReviewWeek(week)).toMatchObject({ weekKey: week,
      weekStart: expectedStart, weekEnd: expectedEnd });
    expect(() => resolveReviewWeek('2026-12-08')).toThrow(/周一/);
    expect(currentReviewWeek(new Date(2026, 11, 8, 12)).weekKey).toBe(week);
  });

  it('只收集周内普通演出与有权会议事件，排除周外和无权记忆', async () => {
    const events = createStoryEventRepo(db);
    for (const [id, day] of [['inside', '09'], ['before', '06'], ['after', '14']] as const) {
      events.insert({ id, sourceType: 'performance', sourceKey: `performance:${id}`,
        sourceEventId: id, sceneId: id, eventType: 'scene', title: id,
        occurredAt: at(day), createdAt: at(day), updatedAt: at(day) });
    }
    const allowed = await memory.rememberOne({ kind: 'event', content: 'A 可见决定',
      importance: 0.8, scope: 'meeting', recipientIds: ['a'], source: 'meeting' });
    const denied = await memory.rememberOne({ kind: 'event', content: 'B 私有决定',
      importance: 0.8, scope: 'meeting', recipientIds: ['b'], source: 'meeting' });
    for (const [id, memoryId, key] of [['m-allowed', allowed.id, 'decision:a'],
      ['m-denied', denied.id, 'decision:b']] as const) {
      recordConfirmedMeetingSource(db, { memoryId, meetingId: 'm1', sourceEventKey: key,
        sourceEventId: id, eventType: 'decision', evidence: [] }, at('09'));
      const event = events.list({ memoryId, limit: 10 }).items[0]!;
      db.prepare(`UPDATE story_events SET occurred_at=? WHERE id=?`).run(at('09'), event.id);
    }
    const material = collectReviewMaterial(db, { assistantId: 'a', weekKey: week });
    expect(material.events.map((event) => event.id)).toContain('inside');
    expect(material.events.map((event) => event.id)).not.toContain('before');
    expect(material.events.map((event) => event.id)).not.toContain('after');
    expect(material.events.some((event) => event.memoryContent === 'A 可见决定')).toBe(true);
    expect(material.events.some((event) => event.memoryContent === 'B 私有决定')).toBe(false);
    expect(material.sources).toHaveLength(2);
    expect(material.truncated).toBe(false);
  });

  it('主题、标签、悬念和元数据计入完整 prompt 预算，来源只包含实际事件', () => {
    const events = createStoryEventRepo(db);
    const huge = '故事'.repeat(2000);
    for (let index = 0; index < 8; index++) {
      const id = `p${index}`;
      events.insert({ id, sourceType: 'performance', sourceKey: `performance:${id}`,
        sourceEventId: id, eventType: 'scene', title: huge, theme: huge,
        tags: [huge, huge], cliffhanger: huge, occurredAt: at('09'),
        createdAt: at('09'), updatedAt: at('09') });
    }
    const material = collectReviewMaterial(db, { assistantId: 'a', weekKey: week });
    const generator = createReviewGenerator({ db, resolveTarget: () => {
      throw new Error('not called');
    }, complete: async () => '{}' });
    const prompt = generator.buildReviewPrompt(material);
    expect(prompt.user.length).toBeLessThanOrEqual(REVIEW_MAX_USER_PROMPT_CHARS);
    expect(Buffer.byteLength(prompt.user, 'utf8')).toBeLessThanOrEqual(REVIEW_MAX_USER_PROMPT_BYTES);
    expect(material.truncated).toBe(true);
    expect(material.events.length).toBeGreaterThan(0);
    expect(material.sources.map((source) => source.eventId).sort())
      .toEqual(material.events.map((event) => event.id).sort());
    expect(JSON.stringify(material.events)).not.toContain('故事'.repeat(1201));
  });

  it.each([
    [81, 1, false],
    [201, 120, true],
    [205, 120, true],
  ])('%i 个事件的 omittedEvents 不重复计数，未读页只由截断标志表示',
    (count, omitted, hasMore) => {
      const events = createStoryEventRepo(db);
      for (let index = 0; index < count; index++) {
        const id = `p${index}`;
        events.insert({ id, sourceType: 'performance', sourceKey: `performance:${id}`,
          sourceEventId: id, eventType: 'scene', title: id, occurredAt: at('09'),
          createdAt: at('09'), updatedAt: at('09') });
      }
      const material = collectReviewMaterial(db, { assistantId: 'a', weekKey: week });
      expect(material.events).toHaveLength(80);
      expect(material.sources).toHaveLength(80);
      expect(material.omittedEvents).toBe(omitted);
      expect(material.truncated).toBe(true);
      if (hasMore) expect(count - 80 - omitted).toBeGreaterThan(0);
    });

  it('超过事件预算时显式截断并保留来源身份', () => {
    const events = createStoryEventRepo(db);
    for (let index = 0; index < REVIEW_MAX_EVENTS + 2; index++) {
      const id = `p${index}`;
      events.insert({ id, sourceType: 'performance', sourceKey: `performance:${id}`,
        sourceEventId: id, eventType: 'scene', title: id, occurredAt: at('09'),
        createdAt: at('09'), updatedAt: at('09') });
    }
    const material = collectReviewMaterial(db, { assistantId: 'a', weekKey: week });
    expect(material.events).toHaveLength(REVIEW_MAX_EVENTS);
    expect(material.truncated).toBe(true);
    expect(material.omittedEvents).toBeGreaterThanOrEqual(2);
  });
});
