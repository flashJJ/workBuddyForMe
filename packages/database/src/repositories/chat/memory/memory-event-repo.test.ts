import { beforeEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  createMemoryEventRepository,
  createMemoryRepository,
  type DatabaseInstance,
} from '../../../index';

function insertEvent(
  db: DatabaseInstance,
  memoryId: string,
  action: string,
  at: string,
  actor = 'user',
): void {
  db.prepare(
    `INSERT INTO memory_events(memory_id, action, before_json, after_json, actor, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(Number(memoryId), action, null, null, actor, at);
}

describe('memory event repository · v5.5 变更追溯', () => {
  let db: DatabaseInstance;

  beforeEach(() => {
    db = createDatabase(':memory:');
  });

  it('按助手可见范围过滤：global + 本助手，排除其他助手', () => {
    const repo = createMemoryRepository(db);
    const own = repo.add({
      kind: 'fact',
      content: '本助手记忆',
      importance: 0.5,
      scope: 'assistant',
      assistantId: 'a1',
      sourceConversationId: 'c1',
      sourceMessageId: 'msg1',
    });
    const other = repo.add({
      kind: 'fact',
      content: '其他助手记忆',
      importance: 0.5,
      scope: 'assistant',
      assistantId: 'a2',
    });
    const global = repo.add({ kind: 'preference', content: '全局记忆', importance: 0.5 });
    // 会话级记忆本版不聚合（无助手列）
    const conversation = repo.add({
      kind: 'event',
      content: '会话记忆',
      importance: 0.5,
      scope: 'conversation',
      sourceConversationId: 'c1',
    });

    insertEvent(db, own.id, 'create', '2026-01-01T00:00:01.000Z');
    insertEvent(db, other.id, 'create', '2026-01-01T00:00:04.000Z');
    insertEvent(db, global.id, 'update', '2026-01-01T00:00:02.000Z');
    insertEvent(db, conversation.id, 'create', '2026-01-01T00:00:03.000Z');

    const events = createMemoryEventRepository(db).listChangesSince(
      'a1',
      '1970-01-01T00:00:00.000Z',
      50,
    );
    expect(events.map((event) => event.memoryId)).toEqual([global.id, own.id]);
    expect(events[1]).toMatchObject({
      action: 'create',
      actor: 'user',
      kind: 'fact',
      content: '本助手记忆',
      sourceConversationId: 'c1',
      sourceMessageId: 'msg1',
      version: 1,
    });
  });

  it('since 过滤、limit 截断与时间倒序', () => {
    const repo = createMemoryRepository(db);
    const memory = repo.add({ kind: 'fact', content: '一条记忆', importance: 0.5 });
    insertEvent(db, memory.id, 'create', '2026-01-01T00:00:00.000Z');
    insertEvent(db, memory.id, 'update', '2026-01-01T00:00:02.000Z');
    insertEvent(db, memory.id, 'archive', '2026-01-01T00:00:01.000Z');

    const all = createMemoryEventRepository(db).listChangesSince(
      'a1',
      '1970-01-01T00:00:00.000Z',
      50,
    );
    expect(all.map((event) => event.action)).toEqual(['update', 'archive', 'create']);

    const recent = createMemoryEventRepository(db).listChangesSince(
      'a1',
      '2026-01-01T00:00:01.500Z',
      50,
    );
    expect(recent.map((event) => event.action)).toEqual(['update']);

    const limited = createMemoryEventRepository(db).listChangesSince(
      'a1',
      '1970-01-01T00:00:00.000Z',
      1,
    );
    expect(limited).toHaveLength(1);
    expect(limited[0]!.action).toBe('update');
  });

  it('无事件时返回空数组', () => {
    expect(
      createMemoryEventRepository(db).listChangesSince('a1', '1970-01-01T00:00:00.000Z'),
    ).toEqual([]);
  });
});
