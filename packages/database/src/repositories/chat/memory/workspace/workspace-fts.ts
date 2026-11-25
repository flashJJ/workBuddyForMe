import type { DatabaseInstance } from '../../../../client';
import { buildFtsQuery, normalizeForFtsIndex } from '../../../../fts-tokenize';

/** v5.3 工作区关键词索引：与 memory_workspace_fts 同 id 关联，写入前做 CJK uni-gram 归一化。 */

export interface WorkspaceFtsHit {
  nodeId: number;
  rank: number;
}

export function upsertWorkspaceFts(
  db: DatabaseInstance,
  row: { nodeId: number; content: string },
): void {
  deleteWorkspaceFts(db, row.nodeId);
  db.prepare(`INSERT INTO memory_workspace_fts(content, node_id) VALUES (?, ?)`).run(
    normalizeForFtsIndex(row.content),
    row.nodeId,
  );
}

export function deleteWorkspaceFts(db: DatabaseInstance, nodeId: number): void {
  db.prepare(`DELETE FROM memory_workspace_fts WHERE node_id = ?`).run(nodeId);
}

export function searchWorkspaceFts(
  db: DatabaseInstance,
  params: { assistantId: string; query: string; limit: number },
): WorkspaceFtsHit[] {
  const match = buildFtsQuery(params.query);
  if (!match) return [];
  return db
    .prepare(
      `SELECT f.node_id AS nodeId, bm25(memory_workspace_fts) AS rank
       FROM memory_workspace_fts f
       JOIN memory_workspace_nodes n ON n.id = f.node_id
       WHERE memory_workspace_fts MATCH @match
         AND n.assistant_id = @assistantId
         AND n.status = 'active'
       ORDER BY rank LIMIT @limit`,
    )
    .all({ match, assistantId: params.assistantId, limit: params.limit }) as WorkspaceFtsHit[];
}
