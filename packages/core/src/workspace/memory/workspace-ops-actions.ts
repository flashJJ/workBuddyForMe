import { strToU8, zipSync } from 'fflate';
import { getMeta, type MemoryWorkspaceRepository } from '@wbfm/database';
import { MEMORY_WORKSPACE_DREAM_SUMMARY_META_KEY } from '@wbfm/shared/constants';
import type {
  MemoryDreamSummary,
  MemoryLifecycleStats,
  MemoryWorkspaceActor,
  MemoryWorkspaceEvent,
} from '@wbfm/shared/types';
import { ApiError } from '@wbfm/shared/errors';
import type { ServiceDeps } from '../../services/base/deps';
import { isReservedWorkspacePath } from './workspace-path';
import type { WorkspaceWritePort } from './workspace-review-actions';

/** v5.3 工作区运维动作：统计、一键撤销、Markdown 导出。 */

type WorkspaceStats = Pick<
  MemoryLifecycleStats,
  | 'workspaceFiles'
  | 'workspaceBytes'
  | 'workspaceRevisions'
  | 'workspacePendingReviews'
  | 'workspaceAutoApproved'
  | 'workspaceRolledBack'
  | 'lastDream'
>;

export function createWorkspaceOpsActions(
  deps: Pick<ServiceDeps, 'db'>,
  repo: MemoryWorkspaceRepository,
  workspace: WorkspaceWritePort,
) {
  function getStats(assistantId: string): WorkspaceStats {
    let lastDream: MemoryDreamSummary | null = null;
    try {
      const raw = getMeta(deps.db, MEMORY_WORKSPACE_DREAM_SUMMARY_META_KEY);
      lastDream = raw ? (JSON.parse(raw) as MemoryDreamSummary) : null;
    } catch {
      lastDream = null;
    }
    return {
      workspaceFiles: repo.listNodes(assistantId).length,
      workspaceBytes: repo.totalBytes(assistantId),
      workspaceRevisions: repo.countRevisions(assistantId),
      workspacePendingReviews: repo.listPendingReviews(assistantId).length,
      workspaceAutoApproved: repo.countEvents(assistantId, 'workspace_auto_approved'),
      workspaceRolledBack: repo.countEvents(assistantId, 'workspace_rolled_back'),
      lastDream,
    };
  }

  function listEvents(assistantId: string, limit = 50): MemoryWorkspaceEvent[] {
    return repo.listEvents(assistantId, Math.max(1, Math.min(200, limit)));
  }

  /** 一键撤销：update 回到上一版本、create 归档、delete 恢复；撤销本身也写审计。 */
  function undo(assistantId: string, eventId: string, actor: MemoryWorkspaceActor = 'user'): {
    ok: boolean;
    path: string | null;
  } {
    const event = repo.findEvent(eventId);
    if (!event || event.assistantId !== assistantId) {
      throw new ApiError('WORKSPACE_NOT_FOUND', `工作区事件不存在：${eventId}`);
    }
    const path = event.path;
    if (!path || isReservedWorkspacePath(path)) {
      throw new ApiError('WORKSPACE_CONFLICT', '该事件不支持一键撤销');
    }
    if (event.action === 'workspace_update') {
      const node = repo.findNode(assistantId, path);
      const beforeVersion = Number(event.before?.version ?? 0);
      const revision =
        node && beforeVersion > 0 ? repo.findRevision(node.id, beforeVersion) : null;
      if (!node || !revision) {
        throw new ApiError('WORKSPACE_NOT_FOUND', '撤销所需的旧版本已不在保留期内');
      }
      workspace.write({
        assistantId,
        path,
        content: revision.content,
        expectedVersion: node.version,
        actor,
      });
    } else if (event.action === 'workspace_create') {
      if (!repo.archiveNode(assistantId, path, actor)) {
        throw new ApiError('WORKSPACE_NOT_FOUND', `工作区页面不存在：${path}`);
      }
    } else if (event.action === 'workspace_delete') {
      if (!repo.restoreNode(assistantId, path, actor)) {
        throw new ApiError('WORKSPACE_NOT_FOUND', `工作区页面不存在：${path}`);
      }
    } else {
      throw new ApiError('WORKSPACE_CONFLICT', '该事件不支持一键撤销');
    }
    repo.recordEvent({
      assistantId,
      nodeId: event.nodeId ? Number(event.nodeId) : null,
      path,
      action: 'workspace_rolled_back',
      actor,
      after: { undoneEventId: event.id, undoneAction: event.action },
    });
    return { ok: true, path };
  }

  /** 只导出：把当前活动页面打包为 Markdown zip，不提供反向导入。 */
  function exportMarkdown(assistantId: string): {
    filename: string;
    bytes: Uint8Array;
    fileCount: number;
  } {
    const nodes = repo.listNodes(assistantId);
    const files: Record<string, Uint8Array> = {};
    for (const node of nodes) {
      files[node.path.replace(/^\/memory\//, '')] = strToU8(node.content);
    }
    const stamp = new Date().toISOString().slice(0, 10);
    return {
      filename: `memory-workspace-${stamp}.zip`,
      bytes: zipSync(files, { level: 6 }),
      fileCount: nodes.length,
    };
  }

  return { getStats, listEvents, undo, exportMarkdown };
}

export type WorkspaceOpsActions = ReturnType<typeof createWorkspaceOpsActions>;
