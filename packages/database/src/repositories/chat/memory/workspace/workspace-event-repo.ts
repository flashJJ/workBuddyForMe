import type { MemoryWorkspaceEvent } from '@wbfm/shared/types';
import type { DatabaseInstance } from '../../../../client';
import { nowIso } from '../../../ops/mappers';
import { mapWorkspaceEvent, type WorkspaceEventRow } from './workspace-mapper';
import type { WorkspaceEventInput } from './workspace-types';

/** v5.3 工作区审计：独立表，不复用 memory_events（后者 memory_id 非空）。 */
export function createMemoryWorkspaceEventRepository(db: DatabaseInstance) {
  function recordEvent(input: WorkspaceEventInput): void {
    db.prepare(
      `INSERT INTO memory_workspace_events
         (assistant_id, node_id, path, action, actor, run_id, before_json, after_json, created_at)
       VALUES (@assistantId, @nodeId, @path, @action, @actor, @runId, @before, @after, @ts)`,
    ).run({
      assistantId: input.assistantId,
      nodeId: input.nodeId ?? null,
      path: input.path ?? null,
      action: input.action,
      actor: input.actor,
      runId: input.runId ?? null,
      before: input.before ? JSON.stringify(input.before) : null,
      after: input.after ? JSON.stringify(input.after) : null,
      ts: nowIso(),
    });
  }

  function findEvent(id: string): MemoryWorkspaceEvent | null {
    const row = db
      .prepare(`SELECT * FROM memory_workspace_events WHERE id = ?`)
      .get(Number(id)) as WorkspaceEventRow | undefined;
    return row ? mapWorkspaceEvent(row) : null;
  }

  function listEvents(assistantId: string, limit = 50): MemoryWorkspaceEvent[] {    const rows = db
      .prepare(
        `SELECT * FROM memory_workspace_events
         WHERE assistant_id = ? ORDER BY created_at DESC, id DESC LIMIT ?`,
      )
      .all(assistantId, limit) as WorkspaceEventRow[];
    return rows.map(mapWorkspaceEvent);
  }

  /** v5.5：单助手的变更追溯（时间倒序，可限定起点） */
  function listSince(assistantId: string, sinceIso: string, limit = 50): MemoryWorkspaceEvent[] {
    const rows = db
      .prepare(
        `SELECT * FROM memory_workspace_events
          WHERE assistant_id = ? AND created_at >= ?
          ORDER BY created_at DESC, id DESC LIMIT ?`,
      )
      .all(assistantId, sinceIso, limit) as WorkspaceEventRow[];
    return rows.map(mapWorkspaceEvent);
  }

  function countEvents(assistantId: string, action: string): number {
    const row = db
      .prepare(
        `SELECT COUNT(*) AS n FROM memory_workspace_events
         WHERE assistant_id = ? AND action = ?`,
      )
      .get(assistantId, action) as { n: number };
    return row.n;
  }

  function pruneEvents(assistantId: string, retention: number): number {
    return db
      .prepare(
        `DELETE FROM memory_workspace_events
         WHERE assistant_id = @assistantId AND id NOT IN (
           SELECT id FROM memory_workspace_events
           WHERE assistant_id = @assistantId ORDER BY id DESC LIMIT @retention
         )`,
      )
      .run({ assistantId, retention }).changes;
  }

  return { recordEvent, findEvent, listEvents, listSince, countEvents, pruneEvents };
}

export type MemoryWorkspaceEventRepository = ReturnType<
  typeof createMemoryWorkspaceEventRepository
>;
