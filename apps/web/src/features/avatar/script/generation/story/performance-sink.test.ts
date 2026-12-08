import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabase, createStoryEventRepo, type DatabaseInstance } from '@wbfm/database';
import { commitPerformanceStory } from './performance-sink';

const input = {
  scene: { id: 'gen.live' },
  meta: { title: '现场', theme: '舞台', tags: ['光'], cliffhanger: null, resolves: null },
  atMs: Date.parse('2026-12-08T00:00:00.000Z'),
};

describe('commitPerformanceStory', () => {
  let db: DatabaseInstance;
  beforeEach(() => { db = createDatabase(':memory:'); });
  afterEach(() => { db.close(); vi.restoreAllMocks(); });

  it('成功提交后写入一次，重复回调幂等', () => {
    commitPerformanceStory(db, input);
    commitPerformanceStory(db, input);
    expect(createStoryEventRepo(db).list({ limit: 50 }).items).toHaveLength(1);
  });

  it('数据库异常只告警不回抛，避免回滚已保存的用户场景', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const broken = { prepare: () => { throw new Error('db locked'); } } as unknown as DatabaseInstance;
    expect(() => commitPerformanceStory(broken, input)).not.toThrow();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('gen.live'), 'db locked');
  });
});
