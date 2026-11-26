import type { MemoryWorkspaceSearchHit } from '@wbfm/shared/types';
import type { DatabaseInstance } from '../../../../client';
import { searchWorkspaceFts } from './workspace-fts';
import { mapWorkspaceNode, type WorkspaceNodeRow } from './workspace-mapper';

/** v5.3 工作区搜索与统计：FTS → 节点正文片段。 */
export function createMemoryWorkspaceSearchRepository(db: DatabaseInstance) {
  function search(assistantId: string, query: string, limit: number): MemoryWorkspaceSearchHit[] {
    return searchWorkspaceFts(db, { assistantId, query, limit }).flatMap((hit) => {
      const row = db
        .prepare(
          `SELECT * FROM memory_workspace_nodes
           WHERE id = ? AND assistant_id = ? AND status = 'active'`,
        )
        .get(hit.nodeId, assistantId) as WorkspaceNodeRow | undefined;
      if (!row) return [];
      const node = mapWorkspaceNode(row);
      return [
        {
          path: node.path,
          title: node.title,
          snippet: buildSnippet(node.content, query),
          score: Math.round((1 / (1 + Math.abs(hit.rank))) * 1000) / 1000,
          updatedAt: node.updatedAt,
        },
      ];
    });
  }

  function countNodes(assistantId: string): number {
    const row = db
      .prepare(
        `SELECT COUNT(*) AS n FROM memory_workspace_nodes
         WHERE assistant_id = ? AND status = 'active'`,
      )
      .get(assistantId) as { n: number };
    return row.n;
  }

  function totalBytes(assistantId: string): number {
    const row = db
      .prepare(
        `SELECT COALESCE(SUM(LENGTH(CAST(content AS BLOB))), 0) AS n FROM memory_workspace_nodes
         WHERE assistant_id = ? AND status = 'active'`,
      )
      .get(assistantId) as { n: number };
    return row.n;
  }

  return { search, countNodes, totalBytes };
}

/** 简易片段：优先围绕 query 首次出现位置截取。 */
function buildSnippet(content: string, query: string, maxChars = 200): string {
  const trimmed = query.trim().toLowerCase();
  const index = trimmed ? content.toLowerCase().indexOf(trimmed) : -1;
  const start = index > 40 ? index - 40 : 0;
  const slice = content.slice(start, start + maxChars).replace(/\s+/g, ' ').trim();
  if (!slice) return '';
  return `${start > 0 ? '…' : ''}${slice}${start + maxChars < content.length ? '…' : ''}`;
}

export type MemoryWorkspaceSearchRepository = ReturnType<
  typeof createMemoryWorkspaceSearchRepository
>;
