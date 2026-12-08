import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  createSettingsRepository,
  createStoryEventRepo,
  createStoryThreadRepo,
  type DatabaseInstance,
} from '@wbfm/database';
import {
  LEGACY_STORY_KV_KEY,
  LEGACY_STORY_MIGRATION_ID,
  migrateLegacyStoryKv,
} from './legacy-story-migration';

const NOW = '2020-01-01T00:00:00.000Z';
const iso = (ms: number) => new Date(ms).toISOString();

function rawState() {
  return {
    threads: [
      { id: 'thread.a', title: '茶凉', theme: '喝茶', tags: ['茶'], cliffhanger: '还凉着',
        sceneIds: ['gen.a', 'gen.b'], lastAt: 2000, status: 'open' },
      { id: 'thread.b', title: '收杯', theme: '收尾', tags: [], cliffhanger: null,
        sceneIds: ['gen.c'], lastAt: 3000, status: 'closed' },
      { title: '缺少 ID', sceneIds: ['gen.bad'] },
    ],
    recent: [
      { sceneId: 'gen.a', theme: '倒茶', tags: ['茶'], at: 1000 },
      { sceneId: 'gen.b', theme: '等待', tags: ['茶'], at: 2000 },
      { sceneId: 'gen.d', theme: '窗外', tags: ['云'], at: 4000 },
      { sceneId: '', theme: '坏行' },
    ],
    cliffhanger: { text: '茶还凉着', sceneId: 'gen.b', at: 2000 },
    usedTags: ['茶', '云'],
  };
}

describe('旧剧情 KV → 故事线迁移', () => {
  let db: DatabaseInstance;
  beforeEach(() => { db = createDatabase(':memory:'); });
  afterEach(() => db.close());

  it('保留线索/场景/悬念，recent 外线索场景也入账，重复执行不覆盖或复制', () => {
    const settings = createSettingsRepository(db);
    const raw = rawState();
    settings.setJson(LEGACY_STORY_KV_KEY, raw);
    const before = db.prepare(`SELECT value FROM settings_kv WHERE key=?`).get(LEGACY_STORY_KV_KEY);

    const first = migrateLegacyStoryKv({ db, now: () => NOW });
    expect(first).toMatchObject({ events: 4, threads: 2, links: 3, skipped: 2, alreadyMigrated: false });
    const events = createStoryEventRepo(db);
    const threads = createStoryThreadRepo(db);
    expect(events.list({ limit: 50 }).items).toHaveLength(4);
    expect(threads.list()).toHaveLength(2);

    const a = threads.get('thread.a')!;
    expect(a).toMatchObject({
      title: '茶凉', theme: '喝茶', status: 'open', cliffhanger: '还凉着',
      sourceSceneIds: ['gen.a', 'gen.b'], legacyLastAt: 2000, lastEventAt: iso(2000),
      migratedFrom: LEGACY_STORY_MIGRATION_ID,
    });
    expect(events.getBySourceKey('performance', 'performance:gen.a')).toMatchObject({
      sceneId: 'gen.a', threadId: 'thread.a', occurredAt: iso(1000),
    });
    expect(events.getBySourceKey('performance', 'performance:gen.b')).toMatchObject({
      threadId: 'thread.a', cliffhanger: '茶还凉着',
    });
    expect(events.getBySourceKey('performance', 'performance:gen.c')?.threadId).toBe('thread.b');
    expect(events.getBySourceKey('performance', 'performance:gen.d')).toMatchObject({
      threadId: null, occurredAt: iso(4000),
    });
    expect(db.prepare(`SELECT value FROM settings_kv WHERE key=?`).get(LEGACY_STORY_KV_KEY)).toEqual(before);

    threads.update('thread.a', { title: '用户改过的标题', updatedAt: NOW });
    const second = migrateLegacyStoryKv({ db, now: () => NOW });
    expect(second.alreadyMigrated).toBe(true);
    expect(second.events).toBe(4);
    expect(events.list({ limit: 50 }).items).toHaveLength(4);
    expect(threads.list()).toHaveLength(2);
    expect(threads.get('thread.a')?.title).toBe('用户改过的标题');
    expect(db.prepare(`SELECT COUNT(*) AS n FROM story_events`).get()).toMatchObject({ n: 4 });
  });

  it('损坏 JSON 不阻断、不写成功标记；修复后重试成功且原行未被删除', () => {
    db.prepare(`INSERT INTO settings_kv(key,value,updated_at) VALUES (?,?,?)`)
      .run(LEGACY_STORY_KV_KEY, '{broken-json', NOW);
    const failed = migrateLegacyStoryKv({ db, now: () => NOW });
    expect(failed).toMatchObject({ skipped: 1, alreadyMigrated: false });
    expect(createStoryThreadRepo(db).migration(LEGACY_STORY_MIGRATION_ID)).toBeNull();
    expect(db.prepare(`SELECT value FROM settings_kv WHERE key=?`).get(LEGACY_STORY_KV_KEY))
      .toMatchObject({ value: '{broken-json' });

    createSettingsRepository(db).setJson(LEGACY_STORY_KV_KEY, {
      threads: [], recent: [{ sceneId: 'gen.fixed', theme: '修复', at: 1000 }],
    });
    const recovered = migrateLegacyStoryKv({ db, now: () => NOW });
    expect(recovered).toMatchObject({ events: 1, threads: 0, alreadyMigrated: false });
    expect(createStoryEventRepo(db).getBySourceKey('performance', 'performance:gen.fixed')).not.toBeNull();
  });

  it('没有 KV 时不写完成标记，之后出现旧数据仍可迁移', () => {
    expect(migrateLegacyStoryKv({ db, now: () => NOW }).events).toBe(0);
    expect(createStoryThreadRepo(db).migration(LEGACY_STORY_MIGRATION_ID)).toBeNull();
    createSettingsRepository(db).setJson(LEGACY_STORY_KV_KEY, {
      threads: [], recent: [{ sceneId: 'gen.later', at: 1000 }],
    });
    expect(migrateLegacyStoryKv({ db, now: () => NOW }).events).toBe(1);
  });
});
