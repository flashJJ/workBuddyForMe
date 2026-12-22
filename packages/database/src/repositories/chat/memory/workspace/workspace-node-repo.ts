import { ApiError } from '@wbfm/shared/errors';
import type {
  MemoryWorkspaceActor,
  MemoryWorkspaceNode,
} from '@wbfm/shared/types';
import type { DatabaseInstance } from '../../../../client';
import { nowIso } from '../../../ops/mappers';
import { createMemoryWorkspaceEventRepository } from './workspace-event-repo';
import { deleteWorkspaceFts, upsertWorkspaceFts } from './workspace-fts';
import {
  mapWorkspaceNode,
  type WorkspaceNodeRow,
} from './workspace-mapper';
import type {
  WorkspaceCreateInput,
  WorkspaceUpdateInput,
} from './workspace-types';
import { createWorkspaceRevisionOps } from './revision/workspace-revision-ops';

/** v5.3 工作区节点/版本/链接仓储；搜索与事件/复核在相邻文件。 */
export function createMemoryWorkspaceNodeRepository(db: DatabaseInstance) {
  const events = createMemoryWorkspaceEventRepository(db);
  const revisions = createWorkspaceRevisionOps(db);

  function listNodes(assistantId: string, prefix?: string): MemoryWorkspaceNode[] {
    const where = [`assistant_id = @assistantId`, `status = 'active'`];
    const params: Record<string, unknown> = { assistantId };
    if (prefix) {
      where.push('path LIKE @prefix');
      params.prefix = `${prefix}%`;
    }
    const rows = db
      .prepare(
        `SELECT * FROM memory_workspace_nodes WHERE ${where.join(' AND ')}
         ORDER BY path ASC`,
      )
      .all(params) as WorkspaceNodeRow[];
    return rows.map(mapWorkspaceNode);
  }

  function findNode(assistantId: string, path: string): MemoryWorkspaceNode | null {
    const row = db
      .prepare(
        `SELECT * FROM memory_workspace_nodes
         WHERE assistant_id = ? AND path = ? AND status = 'active'`,
      )
      .get(assistantId, path) as WorkspaceNodeRow | undefined;
    return row ? mapWorkspaceNode(row) : null;
  }

  function findNodeIncludingArchived(assistantId: string, path: string): MemoryWorkspaceNode | null {
    const row = db
      .prepare(`SELECT * FROM memory_workspace_nodes WHERE assistant_id = ? AND path = ?`)
      .get(assistantId, path) as WorkspaceNodeRow | undefined;
    return row ? mapWorkspaceNode(row) : null;
  }

  function nodeById(id: number): MemoryWorkspaceNode | null {
    const row = db
      .prepare(`SELECT * FROM memory_workspace_nodes WHERE id = ?`)
      .get(id) as WorkspaceNodeRow | undefined;
    return row ? mapWorkspaceNode(row) : null;
  }

  function createNode(input: WorkspaceCreateInput): MemoryWorkspaceNode {
    const tx = db.transaction(() => {
      const ts = nowIso();
      const result = db
        .prepare(
          `INSERT INTO memory_workspace_nodes
             (assistant_id, path, title, kind, content, content_hash, version,
              status, created_at, updated_at, last_indexed_at)
           VALUES
             (@assistantId, @path, @title, @kind, @content, @contentHash, 1,
              'active', @ts, @ts, @ts)`,
        )
        .run({ ...input, ts });
      const id = Number(result.lastInsertRowid);
      revisions.addRevision({
        nodeId: id,
        version: 1,
        content: input.content,
        contentHash: input.contentHash,
        actor: input.actor,
        runId: input.runId,
      });
      upsertWorkspaceFts(db, { nodeId: id, content: input.content });
      events.recordEvent({
        assistantId: input.assistantId,
        nodeId: id,
        path: input.path,
        action: 'workspace_create',
        actor: input.actor,
        runId: input.runId,
        after: { version: 1, contentHash: input.contentHash },
      });
      return id;
    });
    const id = tx();
    return nodeById(id)!;
  }

  function updateNode(input: WorkspaceUpdateInput): MemoryWorkspaceNode | null {
    const tx = db.transaction(() => {
      const current = findNodeIncludingArchived(input.assistantId, input.path);
      if (!current || current.status !== 'active') return null;
      if (input.expectedVersion && current.version !== input.expectedVersion) {
        throw new ApiError(
          'WORKSPACE_CONFLICT',
          `工作区版本冲突：期望 ${input.expectedVersion}，实际 ${current.version}`,
        );
      }
      const nextVersion = current.version + 1;
      const ts = nowIso();
      db.prepare(
        `UPDATE memory_workspace_nodes
         SET content = @content, content_hash = @contentHash, version = @version,
             updated_at = @ts, last_indexed_at = @ts
         WHERE assistant_id = @assistantId AND path = @path`,
      ).run({
        content: input.content,
        contentHash: input.contentHash,
        version: nextVersion,
        ts,
        assistantId: input.assistantId,
        path: input.path,
      });
      revisions.addRevision({
        nodeId: Number(current.id),
        version: nextVersion,
        content: input.content,
        contentHash: input.contentHash,
        actor: input.actor,
        runId: input.runId,
      });
      upsertWorkspaceFts(db, { nodeId: Number(current.id), content: input.content });
      events.recordEvent({
        assistantId: input.assistantId,
        nodeId: Number(current.id),
        path: input.path,
        action: 'workspace_update',
        actor: input.actor,
        runId: input.runId,
        before: { version: current.version, contentHash: current.contentHash },
        after: { version: nextVersion, contentHash: input.contentHash },
      });
      return nextVersion;
    });
    const version = tx();
    if (version === null) return null;
    return findNode(input.assistantId, input.path);
  }

  function archiveNode(
    assistantId: string,
    path: string,
    actor: MemoryWorkspaceActor = 'system',
  ): boolean {
    const tx = db.transaction(() => {
      const current = findNode(assistantId, path);
      if (!current) return false;
      db.prepare(
        `UPDATE memory_workspace_nodes SET status = 'archived', updated_at = ? 
         WHERE assistant_id = ? AND path = ?`,
      ).run(nowIso(), assistantId, path);
      deleteWorkspaceFts(db, Number(current.id));
      events.recordEvent({
        assistantId,
        nodeId: Number(current.id),
        path,
        action: 'workspace_delete',
        actor,
        before: { version: current.version, contentHash: current.contentHash },
      });
      return true;
    });
    return tx();
  }

  function restoreNode(
    assistantId: string,
    path: string,
    actor: MemoryWorkspaceActor = 'system',
  ): MemoryWorkspaceNode | null {
    const tx = db.transaction(() => {
      const current = findNodeIncludingArchived(assistantId, path);
      if (!current) return null;
      db.prepare(
        `UPDATE memory_workspace_nodes SET status = 'active', updated_at = ? 
         WHERE assistant_id = ? AND path = ?`,
      ).run(nowIso(), assistantId, path);
      upsertWorkspaceFts(db, { nodeId: Number(current.id), content: current.content });
      events.recordEvent({
        assistantId,
        nodeId: Number(current.id),
        path,
        action: 'workspace_restore',
        actor,
        after: { version: current.version },
      });
      return current.id;
    });
    const id = tx();
    return id ? findNode(assistantId, path) : null;
  }

  return {
    listNodes,
    findNode,
    findNodeIncludingArchived,
    nodeById,
    createNode,
    updateNode,
    archiveNode,
    restoreNode,
    ...revisions,
  };
}

export type MemoryWorkspaceNodeRepository = ReturnType<typeof createMemoryWorkspaceNodeRepository>;
