import { z } from 'zod';
import {
  deleteWorkspaceFts,
  upsertWorkspaceFts,
  type DatabaseInstance,
} from '@wbfm/database';
import {
  MEMORY_WORKSPACE_ACTORS,
  MEMORY_WORKSPACE_NODE_KINDS,
  MEMORY_WORKSPACE_NODE_STATUSES,
  MEMORY_WORKSPACE_REVIEW_STATUSES,
  type MemoryWorkspaceActor,
  type MemoryWorkspaceNodeKind,
  type MemoryWorkspaceNodeStatus,
  type MemoryWorkspaceReviewStatus,
} from '@wbfm/shared/types';

/** v5.3：memoryWorkspace.json 恢复（nodes/revisions/links/reviews/events）。 */

const idSchema = z.coerce.number().int().positive();
const actorSchema = z.enum([...MEMORY_WORKSPACE_ACTORS] as [
  MemoryWorkspaceActor,
  ...MemoryWorkspaceActor[],
]);

const nodeSchema = z.object({
  id: idSchema,
  assistantId: z.string().min(1),
  path: z.string().min(1),
  title: z.string(),
  kind: z.enum([...MEMORY_WORKSPACE_NODE_KINDS] as [
    MemoryWorkspaceNodeKind,
    ...MemoryWorkspaceNodeKind[],
  ]),
  content: z.string(),
  contentHash: z.string().min(1),
  version: z.number().int().positive(),
  status: z.enum([...MEMORY_WORKSPACE_NODE_STATUSES] as [
    MemoryWorkspaceNodeStatus,
    ...MemoryWorkspaceNodeStatus[],
  ]),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  lastIndexedAt: z.string().nullable().optional(),
});

const revisionSchema = z.object({
  id: idSchema,
  nodeId: idSchema,
  version: z.number().int().positive(),
  content: z.string(),
  contentHash: z.string().min(1),
  actor: actorSchema,
  runId: z.string().nullable().optional(),
  createdAt: z.string().min(1),
});

const linkSchema = z.object({
  id: idSchema,
  fromNodeId: idSchema,
  toPath: z.string().min(1),
  relation: z.enum(['wiki', 'reference']),
  createdAt: z.string().min(1),
});

const reviewSchema = z.object({
  id: idSchema,
  assistantId: z.string().min(1),
  action: z.enum(['delete', 'promote', 'correct', 'bulk', 'import', 'refute']),
  path: z.string().nullable().optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
  status: z.enum([...MEMORY_WORKSPACE_REVIEW_STATUSES] as [
    MemoryWorkspaceReviewStatus,
    ...MemoryWorkspaceReviewStatus[],
  ]),
  createdAt: z.string().min(1),
  expiresAt: z.string().nullable().optional(),
  resolvedAt: z.string().nullable().optional(),
  resolvedBy: z.string().nullable().optional(),
});

const eventSchema = z.object({
  id: idSchema,
  assistantId: z.string().min(1),
  nodeId: idSchema.nullable().optional(),
  path: z.string().nullable().optional(),
  action: z.string().min(1),
  actor: actorSchema,
  runId: z.string().nullable().optional(),
  before: z.record(z.string(), z.unknown()).nullable().optional(),
  after: z.record(z.string(), z.unknown()).nullable().optional(),
  createdAt: z.string().min(1),
});

export interface WorkspaceBackupPayload {
  nodes: unknown[];
  revisions: unknown[];
  links: unknown[];
  reviews: unknown[];
  events: unknown[];
}

export interface WorkspaceRestoreCount {
  imported: number;
  skipped: number;
}

export function restoreWorkspace(
  db: DatabaseInstance,
  payload: WorkspaceBackupPayload,
): WorkspaceRestoreCount {
  const count: WorkspaceRestoreCount = { imported: 0, skipped: 0 };
  const insertNode = db.prepare(
    `INSERT OR IGNORE INTO memory_workspace_nodes
       (id, assistant_id, path, title, kind, content, content_hash, version,
        status, created_at, updated_at, last_indexed_at)
     VALUES (@id, @assistantId, @path, @title, @kind, @content, @contentHash, @version,
             @status, @createdAt, @updatedAt, @lastIndexedAt)`,
  );
  const insertRevision = db.prepare(
    `INSERT OR IGNORE INTO memory_workspace_revisions
       (id, node_id, version, content, content_hash, actor, run_id, created_at)
     VALUES (@id, @nodeId, @version, @content, @contentHash, @actor, @runId, @createdAt)`,
  );
  const insertLink = db.prepare(
    `INSERT OR IGNORE INTO memory_workspace_links
       (id, from_node_id, to_path, relation, created_at)
     VALUES (@id, @fromNodeId, @toPath, @relation, @createdAt)`,
  );
  const insertReview = db.prepare(
    `INSERT OR IGNORE INTO memory_workspace_reviews
       (id, assistant_id, action, path, payload_json, status, created_at,
        expires_at, resolved_at, resolved_by)
     VALUES (@id, @assistantId, @action, @path, @payload, @status, @createdAt,
             @expiresAt, @resolvedAt, @resolvedBy)`,
  );
  const insertEvent = db.prepare(
    `INSERT OR IGNORE INTO memory_workspace_events
       (id, assistant_id, node_id, path, action, actor, run_id,
        before_json, after_json, created_at)
     VALUES (@id, @assistantId, @nodeId, @path, @action, @actor, @runId,
             @before, @after, @createdAt)`,
  );
  // 增量链：同一节点的新版本需覆盖旧行；以 updatedAt 较新的一方为准
  const findExistingNode = db.prepare(
    `SELECT updated_at AS updatedAt FROM memory_workspace_nodes WHERE id = ?`,
  );
  const updateNode = db.prepare(
    `UPDATE memory_workspace_nodes
     SET assistant_id = @assistantId, path = @path, title = @title, kind = @kind,
         content = @content, content_hash = @contentHash, version = @version,
         status = @status, created_at = @createdAt, updated_at = @updatedAt,
         last_indexed_at = @lastIndexedAt
     WHERE id = @id`,
  );

  for (const raw of payload.nodes) {
    const parsed = nodeSchema.safeParse(raw);
    if (!parsed.success) {
      count.skipped++;
      continue;
    }
    const row = parsed.data;
    const params = { ...row, lastIndexedAt: row.lastIndexedAt ?? null };
    const existing = findExistingNode.get(row.id) as { updatedAt: string } | undefined;
    if (existing) {
      if (row.updatedAt <= existing.updatedAt) {
        count.skipped++;
        continue;
      }
      updateNode.run(params);
      count.imported++;
      if (row.status === 'active') {
        upsertWorkspaceFts(db, { nodeId: row.id, content: row.content });
      } else {
        deleteWorkspaceFts(db, row.id);
      }
      continue;
    }
    const result = insertNode.run(params);
    if (result.changes > 0) {
      count.imported++;
      if (row.status === 'active') {
        upsertWorkspaceFts(db, { nodeId: row.id, content: row.content });
      }
    } else count.skipped++;
  }

  count.imported += restoreList(payload.revisions, revisionSchema, insertRevision, (row) => ({
    ...row,
    runId: row.runId ?? null,
  }));
  count.imported += restoreList(payload.links, linkSchema, insertLink, (row) => row);
  count.imported += restoreList(payload.reviews, reviewSchema, insertReview, (row) => ({
    ...row,
    path: row.path ?? null,
    payload: JSON.stringify(row.payload ?? {}),
    expiresAt: row.expiresAt ?? null,
    resolvedAt: row.resolvedAt ?? null,
    resolvedBy: row.resolvedBy ?? null,
  }));
  count.imported += restoreList(payload.events, eventSchema, insertEvent, (row) => ({
    ...row,
    nodeId: row.nodeId ?? null,
    path: row.path ?? null,
    runId: row.runId ?? null,
    before: row.before ? JSON.stringify(row.before) : null,
    after: row.after ? JSON.stringify(row.after) : null,
  }));

  return count;
}

function restoreList<T>(
  items: unknown[],
  schema: z.ZodType<T>,
  stmt: { run: (params: Record<string, unknown>) => { changes: number } },
  map: (row: T) => Record<string, unknown>,
): number {
  let imported = 0;
  for (const raw of items) {
    const parsed = schema.safeParse(raw);
    if (!parsed.success) continue;
    try {
      if (stmt.run(map(parsed.data)).changes > 0) imported++;
    } catch {
      // 单条损坏不阻断整轨恢复
    }
  }
  return imported;
}
