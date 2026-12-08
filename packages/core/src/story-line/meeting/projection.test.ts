import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDatabase,
  createMeetingMemorySourceRepo,
  createMeetingRepository,
  createStoryEventRepo,
  type DatabaseInstance,
} from '@wbfm/database';
import { createWebCipher } from '../../secrets/cipher';
import { createMemoryService } from '../../memory/memory-service';
import { resolveEmbeddingTarget } from '../../ingestion/embedding-target';
import { createMeetingStoryProjection } from './projection';
import { createStoryLineQuery } from '../story-line-query';
import { recordConfirmedMeetingSource } from './ingest';

vi.mock('../../ingestion/embedding-target', () => ({ resolveEmbeddingTarget: vi.fn() }));

const NOW = '2026-12-08T00:00:00.000Z';

describe('会议故事投影与授权查询', () => {
  let db: DatabaseInstance;
  let memory: ReturnType<typeof createMemoryService>;
  let sources: ReturnType<typeof createMeetingMemorySourceRepo>;

  beforeEach(() => {
    db = createDatabase(':memory:');
    vi.mocked(resolveEmbeddingTarget).mockReturnValue(null);
    memory = createMemoryService({ db, cipher: createWebCipher() });
    sources = createMeetingMemorySourceRepo(db);
    const meetings = createMeetingRepository(db);
    for (const id of ['m1', 'm2']) {
      meetings.create({ id, topic: `会议 ${id}`, memberIds: ['a', 'b', 'c'],
        mode: 'manual', modelId: null, createdAt: NOW });
      meetings.finalize(id, 'finished');
    }
  });
  afterEach(() => db.close());

  async function meetingMemory(content: string, recipients: string[], subjectKey?: string) {
    return memory.rememberOne({ kind: 'event', content, importance: 0.8,
      scope: 'meeting', recipientIds: recipients, source: 'meeting', subjectKey });
  }

  function addSource(memoryId: string, meetingId: string, key = 'decision:1') {
    sources.addSource({ id: `source-${memoryId}-${meetingId}-${key}`, memoryId, meetingId,
      sourceEventKey: key, sourceEventId: `${meetingId}:${key}`, eventType: 'decision',
      evidence: [{ type: 'meeting_conclusion', meetingId, refId: meetingId }], createdAt: NOW });
  }

  it('跨会议同 key 不碰撞，重复回填幂等，多来源均保留', async () => {
    const first = await meetingMemory('AB 发布决定', ['a', 'b']);
    const second = await meetingMemory('另一场发布决定', ['a', 'b']);
    addSource(first.id, 'm1');
    addSource(second.id, 'm2');
    addSource(first.id, 'm1', 'commitment:2');
    const projection = createMeetingStoryProjection(db);
    expect(projection.backfill(NOW)).toMatchObject({ scanned: 3, events: 3 });
    expect(projection.backfill(NOW)).toMatchObject({ scanned: 3, events: 0 });
    expect(createStoryEventRepo(db).list({ limit: 50 }).items).toHaveLength(3);
    expect(createStoryLineQuery(db).list({}, { viewer: 'user' }).items[0]).toMatchObject({
      memoryStatus: 'active', sourceAvailable: true,
    });
  });

  it('单聊与会议都复用 v6.20 覆盖谓词；撤回/归档/删除后不再经助手入口泄露', async () => {
    const ab = await meetingMemory('AB 私有共享事实', ['a', 'b']);
    const abc = await meetingMemory('ABC 共享事实', ['a', 'b', 'c']);
    addSource(ab.id, 'm1');
    addSource(abc.id, 'm2');
    createMeetingStoryProjection(db).backfill(NOW);
    const query = createStoryLineQuery(db);
    const ids = (assistantId: string, meetingMemberIds?: string[]) =>
      query.list({ limit: 50 }, { viewer: 'assistant', assistantId, ...(meetingMemberIds ? { meetingMemberIds } : {}) })
        .items.filter((event) => event.sourceType === 'meeting').map((event) => event.memoryId);

    expect(ids('a')).toEqual(expect.arrayContaining([ab.id, abc.id]));
    expect(ids('b')).toEqual(expect.arrayContaining([ab.id, abc.id]));
    expect(ids('c')).toEqual([abc.id]);
    expect(ids('a', ['a', 'b'])).toEqual(expect.arrayContaining([ab.id, abc.id]));
    expect(ids('c', ['b', 'c'])).toContain(abc.id);
    expect(ids('c', ['b', 'c'])).not.toContain(ab.id);
    expect(ids('a', ['a', 'b', 'c'])).toContain(abc.id);
    expect(ids('a', ['a', 'b', 'c'])).not.toContain(ab.id);

    sources.removeGrant(ab.id, 'b');
    expect(ids('b')).not.toContain(ab.id);
    expect(ids('a', ['a', 'b'])).not.toContain(ab.id);
    memory.update(abc.id, { status: 'archived' });
    expect(ids('c')).not.toContain(abc.id);
    expect(query.list({}, { viewer: 'user' }).items.find((e) => e.memoryId === abc.id)).toMatchObject({
      memoryStatus: 'archived', memoryContent: 'ABC 共享事实',
    });

    expect(memory.remove(ab.id)).toBe(true);
    expect(ids('a')).not.toContain(ab.id);
    expect(query.list({ status: 'forgotten' }, { viewer: 'user' }).items
      .find((e) => e.memoryId === ab.id)).toMatchObject({
      memoryStatus: 'missing', memoryContent: null, status: 'forgotten',
    });
  });

  it('同界取代后新版本承接多来源，旧版本不作为 active 助手事实', async () => {
    const old = await meetingMemory('发布日期周五', ['a', 'b'], 'release:date');
    addSource(old.id, 'm1');
    createMeetingStoryProjection(db).backfill(NOW);
    const next = await meetingMemory('发布日期改到周一', ['a', 'b'], 'release:date');
    createMeetingStoryProjection(db).ingestMemorySources(next.id, NOW);
    const query = createStoryLineQuery(db);
    const events = query.list({ limit: 50 }, { viewer: 'assistant', assistantId: 'a' }).items;
    expect(events.some((e) => e.memoryId === next.id && e.memoryContent?.includes('周一'))).toBe(true);
    expect(events.some((e) => e.memoryId === old.id)).toBe(false);
    expect(sources.listByMemory(next.id)).toHaveLength(1);
  });

  it('会议来源并入助手私有记忆后按 assistant 作用域仅本人可见', async () => {
    const merged = await memory.rememberOne({ kind: 'fact', content: '会议并入A私有事实',
      importance: 0.8, scope: 'assistant', assistantId: 'a', source: 'meeting' });
    recordConfirmedMeetingSource(db, { memoryId: merged.id, meetingId: 'm1',
      sourceEventKey: 'decision:private-merge', sourceEventId: 'e-private',
      eventType: 'decision', evidence: [] }, NOW);
    const query = createStoryLineQuery(db);
    expect(query.list({}, { viewer: 'assistant', assistantId: 'a' }).items
      .some((event) => event.memoryId === merged.id)).toBe(true);
    expect(query.list({}, { viewer: 'assistant', assistantId: 'b' }).items
      .some((event) => event.memoryId === merged.id)).toBe(false);
  });

  it('异常演出记忆引用、forgotten 与过期 TTL 不得从助手入口返回正文', async () => {
    const secret = await meetingMemory('cross-scope-secret', ['a']);
    const events = createStoryEventRepo(db);
    events.insert({ id: 'perf-normal', sourceType: 'performance',
      sourceKey: 'performance:normal', sourceEventId: 'normal', sceneId: 'normal',
      eventType: 'scene', title: '正常演出', occurredAt: NOW, createdAt: NOW, updatedAt: NOW });
    events.insert({ id: 'perf-with-memory', sourceType: 'performance',
      sourceKey: 'performance:abnormal', sourceEventId: 'abnormal', sceneId: 'abnormal',
      memoryId: secret.id, eventType: 'scene', title: '异常演出', occurredAt: NOW,
      createdAt: NOW, updatedAt: NOW });
    const forgotten = await meetingMemory('forgotten-but-active-secret', ['a']);
    addSource(forgotten.id, 'm1', 'decision:forgotten');
    createMeetingStoryProjection(db).backfill(NOW);
    const forgottenEvent = events.list({ memoryId: forgotten.id, limit: 50 }).items[0]!;
    events.forget(forgottenEvent.id, NOW);
    const expired = await memory.rememberOne({ kind: 'fact', content: 'expired-secret',
      importance: 0.8, scope: 'assistant', assistantId: 'a', ttlAt: '2020-01-01T00:00:00.000Z' });
    events.insert({ id: 'expired-event', sourceType: 'performance',
      sourceKey: 'performance:expired', sourceEventId: 'expired', sceneId: 'expired',
      memoryId: expired.id, eventType: 'scene', title: '过期', occurredAt: NOW,
      createdAt: NOW, updatedAt: NOW });

    const query = createStoryLineQuery(db);
    const visible = query.list({ limit: 50, status: 'forgotten' },
      { viewer: 'assistant', assistantId: 'b' }).items;
    expect(visible.map((event) => event.id)).not.toContain('perf-with-memory');
    expect(query.list({ limit: 50 }, { viewer: 'assistant', assistantId: 'b' }).items
      .map((event) => event.id)).toContain('perf-normal');
    expect(visible.some((event) => event.memoryContent?.includes('secret'))).toBe(false);
    expect(query.list({ limit: 50 }, { viewer: 'assistant', assistantId: 'a' }).items
      .map((event) => event.id)).not.toContain('expired-event');
    const managed = query.list({ status: 'forgotten' }, { viewer: 'user' }).items;
    expect(managed.some((event) => event.id === forgottenEvent.id && event.status === 'active')).toBe(false);
    expect(managed.some((event) => event.memoryContent === 'forgotten-but-active-secret'
      && event.status === 'forgotten')).toBe(true);
  });

  it('已有 global 会议来源异常行不能通过助手故事查询返回正文', async () => {
    db.prepare(`INSERT INTO memories(id,kind,content,importance,status,created_at,updated_at,
      scope,source,version) VALUES(999,'event','tampered-global-secret',0.8,'active',?,?,'global','meeting',1)`)
      .run(NOW, NOW);
    createStoryEventRepo(db).insert({ id: 'global-meeting', sourceType: 'meeting',
      sourceKey: '999:m1:decision:global', sourceEventId: 'e-global', meetingId: 'm1',
      memoryId: '999', eventType: 'decision', title: '异常全局', occurredAt: NOW,
      createdAt: NOW, updatedAt: NOW });
    const visible = createStoryLineQuery(db).list({ limit: 50 },
      { viewer: 'assistant', assistantId: 'b' }).items;
    expect(visible.some((event) => event.id === 'global-meeting')).toBe(false);
    expect(visible.some((event) => event.memoryContent === 'tampered-global-secret')).toBe(false);
  });

  it('来源与故事投影在同一事务，失败整体回滚；普通私聊不入账', async () => {
    const privateMemory = await memory.rememberOne({ kind: 'fact', content: '普通私聊秘密',
      importance: 0.8, scope: 'assistant', assistantId: 'a', source: 'extract' });
    const before = createStoryEventRepo(db).list({ limit: 50 }).items;
    expect(before).toHaveLength(0);

    expect(() => db.transaction(() => {
      const persisted = db.prepare(
        `INSERT INTO memories(kind,content,importance,status,created_at,updated_at,scope,source,version)
         VALUES('fact','回滚候选',0.8,'active',?,?, 'meeting','meeting',1)`,
      ).run(NOW, NOW);
      const id = String(persisted.lastInsertRowid);
      recordConfirmedMeetingSource(db, { memoryId: id, meetingId: 'm1',
        sourceEventKey: 'decision:rollback', sourceEventId: 'e-rollback', eventType: 'decision',
        evidence: [] }, NOW);
      expect(createStoryEventRepo(db).list({ limit: 50 }).items).toHaveLength(1);
      throw new Error('inject candidate confirmation failure');
    })()).toThrow(/inject/);
    expect(createStoryEventRepo(db).list({ limit: 50 }).items).toHaveLength(0);
    expect(sources.listAll()).toHaveLength(0);
    expect(memory.get(privateMemory.id)?.content).toBe('普通私聊秘密');
    expect(db.prepare(`SELECT COUNT(*) AS n FROM memories WHERE content='回滚候选'`).get())
      .toMatchObject({ n: 0 });
  });
});
