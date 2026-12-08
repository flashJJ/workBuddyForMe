import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  createMemoryRepository,
  createStoryEventRepo,
  createStoryThreadRepo,
  type DatabaseInstance,
} from '@wbfm/database';
import { serializeStoryLineTrack } from '../../../export/export-story-line';
import { restoreStoryLine } from '../../tracks/story-line';
import { eventsTotal, filterEventsFiles } from '../../../portability/export/incremental-filter';
import { determineTracks } from '../../restore-track-select';
import { restoreMemories } from '../../tracks/restore-memories';

const at = '2026-12-08T00:00:00.000Z';

function event(id: string, patch: Record<string, unknown> = {}) {
  return {
    id, sourceType: 'performance', sourceKey: `performance:${id}`, sourceEventId: id,
    sceneId: id, eventType: 'scene', title: id, occurredAt: at, createdAt: at, updatedAt: at,
    status: 'active', version: 1, ...patch,
  };
}

describe('v12 故事线备份轨道', () => {
  let db: DatabaseInstance;
  beforeEach(() => { db = createDatabase(':memory:'); });
  afterEach(() => db.close());

  it('导出 snake_case → camelCase，恢复保留 ID/时间/关联/版本，重复恢复不复制不覆盖本地修改', () => {
    const threads = createStoryThreadRepo(db);
    threads.insert({ id: 't1', title: '发布线', status: 'open', sourceSceneIds: ['s1'],
      legacyLastAt: 123, createdAt: at, updatedAt: at });
    const events = createStoryEventRepo(db);
    events.insert({ id: 'e1', sourceType: 'performance', sourceKey: 'performance:s1',
      sourceEventId: 's1', sceneId: 's1', threadId: 't1', eventType: 'scene', title: '首演',
      tags: ['茶'], occurredAt: at, createdAt: at, updatedAt: at });
    threads.markMigrated('m1', at, { events: 1 });
    const exported = serializeStoryLineTrack(db);
    const payload = {
      events: JSON.parse(exported.files['storyEvents.json']!),
      threads: JSON.parse(exported.files['storyThreads.json']!),
      migrations: JSON.parse(exported.files['storyMigrations.json']!),
    };
    expect(payload.events[0]).toMatchObject({ id: 'e1', threadId: 't1', tags: ['茶'] });
    expect(payload.threads[0]).toMatchObject({ sourceSceneIds: ['s1'], legacyLastAt: 123 });

    const target = createDatabase(':memory:');
    try {
      const first = restoreStoryLine(target, payload);
      expect(first.events.imported).toBe(1);
      expect(first.threads.imported).toBe(1);
      const again = restoreStoryLine(target, payload);
      expect(again.events.imported).toBe(0);
      expect(again.threads.imported).toBe(0);
      target.prepare(`UPDATE story_threads SET title='本地改名' WHERE id='t1'`).run();
      restoreStoryLine(target, payload);
      expect(createStoryThreadRepo(target).get('t1')?.title).toBe('本地改名');
      expect(createStoryEventRepo(target).getById('e1')?.threadId).toBe('t1');
    } finally { target.close(); }
  });

  it('坏行/孤儿线索安全跳过，active 会议事件缺记忆或来源不恢复，forgotten 不复活正文', () => {
    const memory = createMemoryRepository(db).add({ kind: 'event', content: '仍存在', importance: 0.5,
      scope: 'meeting', source: 'meeting' });
    const payload = {
      threads: [{ id: 't1', title: '线', status: 'open', createdAt: at, updatedAt: at }, { bad: true }],
      events: [
        event('e1', { memoryId: 'missing', sourceType: 'meeting', meetingId: 'm1' }),
        event('e2', { memoryId: memory.id, sourceType: 'meeting', meetingId: 'm1', sourceEventId: 'missing-source' }),
        event('e3', { threadId: 'missing-thread' }),
        event('e4', { memoryId: 'deleted', sourceType: 'meeting', meetingId: 'm1', status: 'forgotten' }),
        { id: 'bad' },
      ],
      migrations: [{ id: 'm1', appliedAt: at }, { id: 'bad' }],
    };
    const counts = restoreStoryLine(db, payload);
    expect(counts.events).toMatchObject({ imported: 2, skipped: 3 });
    expect(counts.threads).toMatchObject({ imported: 1, skipped: 1 });
    expect(createStoryEventRepo(db).getById('e3')?.threadId).toBeNull();
    expect(createStoryEventRepo(db).getById('e4')?.status).toBe('forgotten');
    expect(createStoryEventRepo(db).getById('e1')).toBeNull();
    expect(createStoryEventRepo(db).getById('e2')).toBeNull();
  });

  it('增量过滤按 createdAt 保留新事件/线索，迁移标记全量保留并重算计数', () => {
    const files: Record<string, string> = {
      'storyEvents.json': JSON.stringify([
        { id: 'old', createdAt: '2025-01-01T00:00:00.000Z' },
        { id: 'new', createdAt: at },
      ]),
      'storyThreads.json': JSON.stringify([{ id: 'new-thread', createdAt: at }]),
      'storyMigrations.json': JSON.stringify([{ id: 'legacy' }]),
    };
    const manifest = { files: 'events.json', scheduleCount: 0, usageCount: 0,
      assistantCount: 0, storyEventCount: 2, storyThreadCount: 1, storyMigrationCount: 1 };
    filterEventsFiles(files, manifest, '2026-01-01T00:00:00.000Z');
    expect(JSON.parse(files['storyEvents.json']!)).toHaveLength(1);
    expect(manifest).toMatchObject({ storyEventCount: 1, storyThreadCount: 1, storyMigrationCount: 1 });
  });

  it('演出事件携带 memoryId、active 会议缺引用或过期记忆时拒绝恢复', () => {
    const memory = createMemoryRepository(db).add({ kind: 'event', content: '有效', importance: 0.5,
      scope: 'meeting', source: 'meeting' });
    const expired = createMemoryRepository(db).add({ kind: 'event', content: '过期', importance: 0.5,
      scope: 'meeting', source: 'meeting', ttlAt: '2020-01-01T00:00:00.000Z' });
    db.prepare(`INSERT INTO meeting_memory_sources(id,memory_id,meeting_id,source_event_key,
      source_event_id,event_type,evidence_json,created_at) VALUES('s1',?,'m1','decision:1','e1',
      'decision','[]',?)`).run(memory.id, at);
    const payload = {
      threads: [],
      events: [
        event('perf-memory', { memoryId: memory.id }),
        event('meeting-no-memory', { sourceType: 'meeting', meetingId: 'm1', sourceEventId: 'e1' }),
        event('expired-meeting', { sourceType: 'meeting', memoryId: expired.id,
          meetingId: 'm1', sourceEventId: 'e1' }),
        event('valid-meeting', { sourceType: 'meeting', memoryId: memory.id,
          meetingId: 'm1', sourceEventId: 'e1' }),
      ],
      migrations: [],
    };
    const counts = restoreStoryLine(db, payload);
    expect(counts.events).toMatchObject({ imported: 1, skipped: 3 });
    expect(createStoryEventRepo(db).getById('valid-meeting')).not.toBeNull();
    expect(createStoryEventRepo(db).getById('perf-memory')).toBeNull();
    expect(createStoryEventRepo(db).getById('meeting-no-memory')).toBeNull();
    expect(createStoryEventRepo(db).getById('expired-meeting')).toBeNull();
  });

  it('会议来源 global 备份行拒绝恢复，已有篡改 global 记忆也不能恢复故事事件', () => {
    const memoryRow = (id: string, scope: 'global' | 'meeting') => ({
      id, kind: 'event', content: `memory-${id}`, importance: 0.8, status: 'active',
      createdAt: at, updatedAt: at, scope, source: 'meeting',
    });
    const restored = restoreMemories(db, [memoryRow('1', 'global'), memoryRow('2', 'meeting')]);
    expect(restored).toMatchObject({ imported: 1, skipped: 1 });
    expect(db.prepare(`SELECT COUNT(*) n FROM memories WHERE id=1`).get()).toMatchObject({ n: 0 });

    db.prepare(`INSERT INTO memories(id,kind,content,importance,status,created_at,updated_at,
      scope,source,version) VALUES(1,'event','tampered-global-secret',0.8,'active',?,?,'global','meeting',1)`)
      .run(at, at);
    db.prepare(`INSERT INTO meeting_memory_sources(id,memory_id,meeting_id,source_event_key,
      source_event_id,event_type,evidence_json,created_at) VALUES('s1',1,'m1','decision:1','e1',
      'decision','[]',?)`).run(at);
    const counts = restoreStoryLine(db, { threads: [], migrations: [], events: [
      event('global-meeting', { sourceType: 'meeting', memoryId: '1', meetingId: 'm1', sourceEventId: 'e1' }),
    ] });
    expect(counts.events).toMatchObject({ imported: 0, skipped: 1 });
    expect(createStoryEventRepo(db).getById('global-meeting')).toBeNull();
  });

  it('故事三项计入总进度，仅迁移标记也选择 events 恢复轨', () => {
    const events = { files: 'events.json', assistantCount: 0, scheduleCount: 0, usageCount: 0,
      storyEventCount: 2, storyThreadCount: 3, storyMigrationCount: 1 };
    expect(eventsTotal(events)).toBe(6);
    const manifest = { tracks: { events } } as never;
    const files = new Map([['storyMigrations.json', new Uint8Array([1])]]);
    expect(determineTracks(manifest, files)).toContain('events');
  });

  it('空负载等价于旧备份缺文件，不删除目标本地新增', () => {
    const local = recordLocal();
    const counts = restoreStoryLine(db, { events: [], threads: [], migrations: [] });
    expect(counts.events.imported).toBe(0);
    expect(createStoryEventRepo(db).getById(local.id)).not.toBeNull();
  });

  function recordLocal() {
    return createStoryEventRepo(db).insert({ id: 'local', sourceType: 'performance',
      sourceKey: 'performance:local', sourceEventId: 'local', eventType: 'scene',
      title: '本地新增', occurredAt: at, createdAt: at, updatedAt: at }).event;
  }
});
