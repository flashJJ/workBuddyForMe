import {
  MEMORY_WORKSPACE_BACKUP_REVISION_LIMIT,
  MEMORY_WORKSPACE_EVENT_RETENTION,
} from '@wbfm/shared/constants';
import type {
  MemoryWorkspaceEvent,
  MemoryWorkspaceLink,
  MemoryWorkspaceNode,
  MemoryWorkspaceReview,
  MemoryWorkspaceRevision,
} from '@wbfm/shared/types';
import type { DatabaseInstance } from '../../../../client';
import { createMemoryWorkspaceEventRepository } from './workspace-event-repo';
import { createMemoryWorkspaceLinkRepository } from './workspace-link-repo';
import { createMemoryWorkspaceNodeRepository } from './workspace-node-repo';
import { createMemoryWorkspaceReviewRepository } from './workspace-review-repo';
import { createMemoryWorkspaceSearchRepository } from './workspace-search-repo';
import {
  mapWorkspaceEvent,
  mapWorkspaceLink,
  mapWorkspaceNode,
  mapWorkspaceReview,
  mapWorkspaceRevision,
  type WorkspaceEventRow,
  type WorkspaceLinkRow,
  type WorkspaceNodeRow,
  type WorkspaceReviewRow,
  type WorkspaceRevisionRow,
} from './workspace-mapper';

/**
 * v5.3 工作区仓储门面：节点/版本/链接、搜索、事件、复核。
 * 所有方法都要求调用方传 assistantId；跨助手隔离在下层 SQL 强制。
 */
export function createMemoryWorkspaceRepository(db: DatabaseInstance) {
  const nodes = createMemoryWorkspaceNodeRepository(db);
  const links = createMemoryWorkspaceLinkRepository(db);
  const search = createMemoryWorkspaceSearchRepository(db);
  const events = createMemoryWorkspaceEventRepository(db);
  const reviews = createMemoryWorkspaceReviewRepository(db);

  /** 备份专用：跨助手导出当前节点 + 限量的版本/事件。 */
  function exportAll(): {
    nodes: MemoryWorkspaceNode[];
    revisions: MemoryWorkspaceRevision[];
    links: MemoryWorkspaceLink[];
    reviews: MemoryWorkspaceReview[];
    events: MemoryWorkspaceEvent[];
    bytes: number;
  } {
    const nodeRows = db
      .prepare(`SELECT * FROM memory_workspace_nodes ORDER BY assistant_id, path`)
      .all() as WorkspaceNodeRow[];
    const nodeList = nodeRows.map(mapWorkspaceNode);

    const revisionRows = db
      .prepare(`SELECT * FROM memory_workspace_revisions ORDER BY node_id, version DESC`)
      .all() as WorkspaceRevisionRow[];
    const revisionCounts = new Map<number, number>();
    const revisions: MemoryWorkspaceRevision[] = [];
    for (const row of revisionRows) {
      const count = revisionCounts.get(row.node_id) ?? 0;
      if (count >= MEMORY_WORKSPACE_BACKUP_REVISION_LIMIT) continue;
      revisionCounts.set(row.node_id, count + 1);
      revisions.push(mapWorkspaceRevision(row));
    }

    const linkRows = db
      .prepare(`SELECT * FROM memory_workspace_links ORDER BY from_node_id, to_path`)
      .all() as WorkspaceLinkRow[];
    const reviewRows = db
      .prepare(`SELECT * FROM memory_workspace_reviews ORDER BY assistant_id, created_at`)
      .all() as WorkspaceReviewRow[];
    const eventRows = db
      .prepare(`SELECT * FROM memory_workspace_events ORDER BY assistant_id, id DESC`)
      .all() as WorkspaceEventRow[];
    const eventCounts = new Map<string, number>();
    const eventList: MemoryWorkspaceEvent[] = [];
    for (const row of eventRows) {
      const count = eventCounts.get(row.assistant_id) ?? 0;
      if (count >= MEMORY_WORKSPACE_EVENT_RETENTION) continue;
      eventCounts.set(row.assistant_id, count + 1);
      eventList.push(mapWorkspaceEvent(row));
    }

    return {
      nodes: nodeList,
      revisions,
      links: linkRows.map(mapWorkspaceLink),
      reviews: reviewRows.map(mapWorkspaceReview),
      events: eventList,
      bytes: nodeList.reduce((sum, node) => sum + node.content.length, 0),
    };
  }

  return {
    ...nodes,
    ...links,
    ...search,
    ...events,
    ...reviews,
    exportAll,
  };
}

export type MemoryWorkspaceRepository = ReturnType<typeof createMemoryWorkspaceRepository>;
