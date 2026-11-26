import { afterEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  createMemoryRepository,
  type DatabaseInstance,
  type MemoryChangeEventRow,
} from '@wbfm/database';
import type { MemoryWorkspaceEvent } from '@wbfm/shared/types';
import { createWebCipher } from '../../secrets/cipher';
import { createMemoryService } from '../memory-service';
import { listMemoryChanges } from '../lifecycle/ops/changes';

function memoryRow(id: number, at: string, content = `记忆 ${id}`): MemoryChangeEventRow {
  return {
    id,
    memoryId: String(id),
    action: 'update',
    actor: 'user',
    createdAt: at,
    kind: 'fact',
    content,
    sourceConversationId: `c${id}`,
    sourceMessageId: `m${id}`,
    version: id,
  };
}

function workspaceEvent(id: string, at: string): MemoryWorkspaceEvent {
  return {
    id,
    assistantId: 'a1',
    nodeId: null,
    path: `/memory/topics/${id}.md`,
    action: 'workspace_update',
    actor: 'agent',
    runId: null,
    before: null,
    after: null,
    createdAt: at,
  };
}

describe('v5.5 变更追溯聚合', () => {
  it('时间倒序；同一时刻先 memory 后 workspace，再按 id 倒序', () => {
    const at = '2026-01-01T00:00:01.000Z';
    const result = listMemoryChanges(
      {
        memory: [memoryRow(1, at), memoryRow(2, at)],
        workspace: [workspaceEvent('10', at), workspaceEvent('11', at)],
      },
      50,
    );
    expect(result.map((entry) => `${entry.source}:${entry.memoryId ?? entry.path}`)).toEqual([
      'memory:2',
      'memory:1',
      'workspace:/memory/topics/11.md',
      'workspace:/memory/topics/10.md',
    ]);
    expect(result[0]).toMatchObject({
      source: 'memory',
      action: 'update',
      actor: 'user',
      summary: '记忆 2',
      conversationId: 'c2',
      messageId: 'm2',
      version: 2,
    });
  });

  it('跨来源按时间倒序，limit 截断，空输入返回空', () => {
    const result = listMemoryChanges(
      {
        memory: [memoryRow(1, '2026-01-01T00:00:01.000Z')],
        workspace: [workspaceEvent('9', '2026-01-01T00:00:03.000Z')],
      },
      1,
    );
    expect(result).toHaveLength(1);
    expect(result[0]!.source).toBe('workspace');
    expect(listMemoryChanges({ memory: [], workspace: [] }, 10)).toEqual([]);
  });
});

describe('v5.5 memory-service.changes', () => {
  let db: DatabaseInstance | null = null;

  afterEach(() => {
    db?.close();
    db = null;
  });

  function seed() {
    db = createDatabase(':memory:');
    const service = createMemoryService({ db, cipher: createWebCipher() });
    const repo = createMemoryRepository(db);
    const own = repo.add({
      kind: 'fact',
      content: '本助手记忆',
      importance: 0.5,
      scope: 'assistant',
      assistantId: 'a1',
    });
    const other = repo.add({
      kind: 'fact',
      content: '其他助手记忆',
      importance: 0.5,
      scope: 'assistant',
      assistantId: 'a2',
    });
    const insertEvent = (memoryId: string, at: string) =>
      db!
        .prepare(
          `INSERT INTO memory_events(memory_id, action, before_json, after_json, actor, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(Number(memoryId), 'create', null, null, 'user', at);
    insertEvent(own.id, '2026-01-01T00:00:01.000Z');
    insertEvent(other.id, '2026-01-01T00:00:09.000Z');
    const insertWorkspace = (assistantId: string, at: string) =>
      db!
        .prepare(
          `INSERT INTO memory_workspace_events
             (assistant_id, path, action, actor, created_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(assistantId, `/memory/topics/${assistantId}.md`, 'workspace_update', 'agent', at);
    insertWorkspace('a1', '2026-01-01T00:00:02.000Z');
    insertWorkspace('a2', '2026-01-01T00:00:04.000Z');
    return service;
  }

  it('默认聚合两类事件并按助手隔离', () => {
    const service = seed();
    const entries = service.changes('a1');
    expect(entries.map((entry) => entry.source)).toEqual(['workspace', 'memory']);
    expect(entries[1]!.summary).toBe('本助手记忆');
  });

  it('source 过滤与 limit 生效，空助手返回空', () => {
    const service = seed();
    expect(service.changes('a1', { source: 'memory' })).toHaveLength(1);
    expect(service.changes('a1', { source: 'workspace' })).toHaveLength(1);
    expect(service.changes('a1', { limit: 1 })).toHaveLength(1);
    expect(service.changes('a3')).toEqual([]);
  });
});
