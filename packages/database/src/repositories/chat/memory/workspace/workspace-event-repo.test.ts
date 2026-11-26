import { describe, expect, it } from 'vitest';
import { createDatabase } from '../../../../client';
import { createMemoryWorkspaceRepository } from './workspace-repo';

describe('workspace event repository · v5.5 listSince', () => {
  it('按助手隔离、since 过滤、时间倒序与 limit', () => {
    const db = createDatabase(':memory:');
    const repo = createMemoryWorkspaceRepository(db);
    const insert = (assistantId: string, path: string, at: string) =>
      db
        .prepare(
          `INSERT INTO memory_workspace_events
             (assistant_id, path, action, actor, created_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(assistantId, path, 'workspace_update', 'agent', at);

    insert('a1', '/memory/topics/one.md', '2026-01-01T00:00:01.000Z');
    insert('a1', '/memory/topics/two.md', '2026-01-01T00:00:03.000Z');
    insert('a2', '/memory/topics/other.md', '2026-01-01T00:00:04.000Z');

    const all = repo.listSince('a1', '1970-01-01T00:00:00.000Z');
    expect(all.map((event) => event.path)).toEqual([
      '/memory/topics/two.md',
      '/memory/topics/one.md',
    ]);
    expect(all[0]?.assistantId).toBe('a1');

    const recent = repo.listSince('a1', '2026-01-01T00:00:02.000Z');
    expect(recent.map((event) => event.path)).toEqual(['/memory/topics/two.md']);

    const limited = repo.listSince('a1', '1970-01-01T00:00:00.000Z', 1);
    expect(limited).toHaveLength(1);

    expect(repo.listSince('a3', '1970-01-01T00:00:00.000Z')).toEqual([]);
    db.close();
  });
});
