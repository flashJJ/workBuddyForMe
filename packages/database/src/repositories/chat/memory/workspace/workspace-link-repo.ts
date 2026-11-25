import type { MemoryWorkspaceLink } from '@wbfm/shared/types';
import type { DatabaseInstance } from '../../../../client';
import { nowIso } from '../../../ops/mappers';
import { mapWorkspaceLink, type WorkspaceLinkRow } from './workspace-mapper';
import type { WorkspaceLinkInput } from './workspace-types';

/** v5.3 工作区 wiki/reference 链接。 */
export function createMemoryWorkspaceLinkRepository(db: DatabaseInstance) {
  function replaceLinks(fromNodeId: string, links: WorkspaceLinkInput[]): void {
    const tx = db.transaction(() => {
      db.prepare(`DELETE FROM memory_workspace_links WHERE from_node_id = ?`).run(
        Number(fromNodeId),
      );
      const insert = db.prepare(
        `INSERT OR IGNORE INTO memory_workspace_links
           (from_node_id, to_path, relation, created_at)
         VALUES (?, ?, ?, ?)`,
      );
      const ts = nowIso();
      for (const link of links) {
        insert.run(Number(fromNodeId), link.toPath, link.relation, ts);
      }
    });
    tx();
  }

  function listLinks(fromNodeId: string): MemoryWorkspaceLink[] {
    const rows = db
      .prepare(`SELECT * FROM memory_workspace_links WHERE from_node_id = ? ORDER BY to_path`)
      .all(Number(fromNodeId)) as WorkspaceLinkRow[];
    return rows.map(mapWorkspaceLink);
  }

  function listBacklinks(toPath: string, assistantId: string): MemoryWorkspaceLink[] {
    const rows = db
      .prepare(
        `SELECT l.* FROM memory_workspace_links l
         JOIN memory_workspace_nodes n ON n.id = l.from_node_id
         WHERE l.to_path = ? AND n.assistant_id = ? AND n.status = 'active'
         ORDER BY l.from_node_id`,
      )
      .all(toPath, assistantId) as WorkspaceLinkRow[];
    return rows.map(mapWorkspaceLink);
  }

  return { replaceLinks, listLinks, listBacklinks };
}

export type MemoryWorkspaceLinkRepository = ReturnType<typeof createMemoryWorkspaceLinkRepository>;
