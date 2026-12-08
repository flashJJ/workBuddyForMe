import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createStoryEventRepo, type DatabaseInstance } from '@wbfm/database';
import { recordPerformanceStory } from './performance-story-ingest';

const at = '2026-12-08T00:00:00.000Z';

describe('演出故事入账', () => {
  let db: DatabaseInstance;
  beforeEach(() => { db = createDatabase(':memory:'); });
  afterEach(() => db.close());

  it('重复场景自然键幂等，只保存最小元数据，遗忘不删除场景', () => {
    const input = { sceneId: 'gen.a', title: '茶凉了', theme: '喝茶', tags: ['茶'],
      cliffhanger: '还没喝', occurredAt: at };
    const first = recordPerformanceStory(db, input);
    const second = recordPerformanceStory(db, { ...input, title: '重复投递不应覆盖' });
    expect(first.inserted).toBe(true);
    expect(second.inserted).toBe(false);
    expect(second.event.title).toBe('茶凉了');
    expect(second.event).toMatchObject({
      sourceType: 'performance', sceneId: 'gen.a', eventType: 'scene',
      cliffhanger: '还没喝', memoryId: null,
    });
    const raw = JSON.stringify(db.prepare(`SELECT * FROM story_events`).get());
    expect(raw).not.toContain('beats');
    expect(raw).not.toContain('systemPrompt');

    const repo = createStoryEventRepo(db);
    expect(repo.forget(first.event.id, at)).toBe(true);
    expect(repo.forget(first.event.id, at)).toBe(false);
    expect(repo.getById(first.event.id)?.status).toBe('forgotten');
    expect(db.prepare(`SELECT COUNT(*) n FROM story_events`).get()).toMatchObject({ n: 1 });
    // 场景 KV/文件不在本服务中；这里只断言故事移除没有场景删除副作用。
    expect(repo.getBySourceKey('performance', 'performance:gen.a')?.sceneId).toBe('gen.a');
  });
});
