import type { MemoryWorkspaceRepository } from '@wbfm/database';
import { MEMORY_WORKSPACE_EVENT_RETENTION } from '@wbfm/shared/constants';

/** v5.4 工作区保留裁剪：写入后按节点裁版本，事件按助手保留 1000 条。 */

export function pruneNodeRevisions(
  repo: MemoryWorkspaceRepository,
  nodeId: string,
  retention: number,
): number {
  return repo.pruneRevisions(nodeId, retention);
}

export function pruneWorkspaceRetention(
  repo: MemoryWorkspaceRepository,
  assistantId: string,
  revisionRetention: number,
): number {
  let removed = repo.pruneEvents(assistantId, MEMORY_WORKSPACE_EVENT_RETENTION);
  for (const node of repo.listNodes(assistantId)) {
    removed += repo.pruneRevisions(String(node.id), revisionRetention);
  }
  return removed;
}
