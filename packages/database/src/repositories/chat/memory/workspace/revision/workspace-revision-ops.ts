import type { MemoryWorkspaceRevision } from '@wbfm/shared/types';
import type { DatabaseInstance } from '../../../../../client';
import { nowIso } from '../../../../ops/mappers';
import {
  mapWorkspaceRevision,
  type WorkspaceRevisionRow,
} from '../workspace-mapper';
import type { WorkspaceRevisionInput } from '../workspace-types';

/** 工作区版本历史仓储操作（从 workspace-node-repo.ts 拆出守行数门禁） */
export function createWorkspaceRevisionOps(db: DatabaseInstance) {
  function addRevision(input: WorkspaceRevisionInput): void {
    db.prepare(
      `INSERT OR IGNORE INTO memory_workspace_revisions
         (node_id, version, content, content_hash, actor, run_id, created_at)
       VALUES (@nodeId, @version, @content, @contentHash, @actor, @runId, @ts)`,
    ).run({ ...input, runId: input.runId ?? null, ts: nowIso() });
  }

  function listRevisions(nodeId: string, limit = 20): MemoryWorkspaceRevision[] {
    const rows = db
      .prepare(
        `SELECT * FROM memory_workspace_revisions
         WHERE node_id = ? ORDER BY version DESC LIMIT ?`,
      )
      .all(Number(nodeId), limit) as WorkspaceRevisionRow[];
    return rows.map(mapWorkspaceRevision);
  }

  function findRevision(nodeId: string, version: number): MemoryWorkspaceRevision | null {
    const row = db
      .prepare(`SELECT * FROM memory_workspace_revisions WHERE node_id = ? AND version = ?`)
      .get(Number(nodeId), version) as WorkspaceRevisionRow | undefined;
    return row ? mapWorkspaceRevision(row) : null;
  }

  function pruneRevisions(nodeId: string, retention: number): number {
    return db
      .prepare(
        `DELETE FROM memory_workspace_revisions
         WHERE node_id = @nodeId AND version NOT IN (
           SELECT version FROM memory_workspace_revisions
           WHERE node_id = @nodeId ORDER BY version DESC LIMIT @retention
         )`,
      )
      .run({ nodeId: Number(nodeId), retention }).changes;
  }

  function countRevisions(assistantId: string): number {
    const row = db
      .prepare(
        `SELECT COUNT(*) AS n FROM memory_workspace_revisions r
         JOIN memory_workspace_nodes n ON n.id = r.node_id
         WHERE n.assistant_id = ?`,
      )
      .get(assistantId) as { n: number };
    return row.n;
  }
  return { addRevision, listRevisions, findRevision, pruneRevisions, countRevisions };
}
