import type { MemoryWorkspaceRepository } from '@wbfm/database';
import type {
  MemoryWorkspaceNode,
  MemoryWorkspaceReview,
  MemoryWorkspaceWriteInput,
} from '@wbfm/shared/types';
import { MEMORY_WORKSPACE_T2_REVIEW_HOURS } from '@wbfm/shared/constants';
import { ApiError } from '@wbfm/shared/errors';
import { isReservedWorkspacePath } from '../workspace-path';

/**
 * v5.4 T2 高风险动作：批量合并与跨助手导入。
 * 提交只创建复核项，永不自动通过、到期一律 rejected；确认后才落盘并留审计。
 */

/** v5.5：工作区 T2 与记忆 T2 的统一协调口 */
export interface WorkspaceT2Coordinator {
  owns(action: string): boolean;
  expire(review: MemoryWorkspaceReview): void;
  apply(review: MemoryWorkspaceReview): void | Promise<void>;
}

export interface WorkspaceT2Port {
  read(assistantId: string, path: string): MemoryWorkspaceNode | null;
  write(input: MemoryWorkspaceWriteInput): MemoryWorkspaceNode;
  deletePage(assistantId: string, path: string): boolean;
  copyPages(sourceAssistantId: string, targetAssistantId: string, paths: string[]): number;
}

const T2_ACTIONS = new Set<MemoryWorkspaceReview['action']>(['bulk', 'import']);

function t2ExpiresAt(): string {
  return new Date(Date.now() + MEMORY_WORKSPACE_T2_REVIEW_HOURS * 3600_000).toISOString();
}

function readPaths(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.length > 0);
}

export function createWorkspaceT2Reviews(
  repo: MemoryWorkspaceRepository,
  port: WorkspaceT2Port,
) {
  function assertSourcePages(assistantId: string, paths: string[]): void {
    for (const path of paths) {
      if (isReservedWorkspacePath(path)) {
        throw ApiError.validation('仪表盘与 wiki 目录不参与该操作');
      }
      if (!port.read(assistantId, path)) {
        throw new ApiError('WORKSPACE_NOT_FOUND', `工作区页面不存在：${path}`);
      }
    }
  }

  function requestBulkMerge(
    assistantId: string,
    paths: string[],
    targetPath: string,
  ): MemoryWorkspaceReview {
    const unique = [...new Set(paths)];
    if (unique.length < 3) throw ApiError.validation('批量合并至少需要 3 个不同页面');
    assertSourcePages(assistantId, unique);
    return repo.createReview({
      assistantId,
      action: 'bulk',
      path: targetPath,
      payload: { paths: unique, targetPath },
      expiresAt: t2ExpiresAt(),
    });
  }

  function requestCrossImport(
    assistantId: string,
    sourceAssistantId: string,
    paths: string[],
  ): MemoryWorkspaceReview {
    if (assistantId === sourceAssistantId) {
      throw ApiError.validation('源助手与目标助手不能相同');
    }
    const unique = [...new Set(paths)];
    if (unique.length === 0) throw ApiError.validation('至少选择一个页面');
    assertSourcePages(sourceAssistantId, unique);
    return repo.createReview({
      assistantId,
      action: 'import',
      path: null,
      payload: { sourceAssistantId, paths: unique },
      expiresAt: t2ExpiresAt(),
    });
  }

  function owns(action: string): boolean {
    return T2_ACTIONS.has(action as MemoryWorkspaceReview['action']);
  }

  /** T2 到期没有自动应用路径：一律标记 rejected，只留审计。 */
  function expire(review: MemoryWorkspaceReview): void {
    repo.resolveReview(review.id, 'rejected', 'system');
    repo.recordEvent({
      assistantId: review.assistantId,
      path: review.path,
      action: 'workspace_review_rejected',
      actor: 'system',
      after: { reviewId: review.id, kind: 't2-expired' },
    });
  }

  function apply(review: MemoryWorkspaceReview): void {
    if (review.action === 'bulk') return applyBulk(review);
    if (review.action === 'import') return applyImport(review);
  }

  function applyBulk(review: MemoryWorkspaceReview): void {
    const targetPath =
      typeof review.payload.targetPath === 'string' ? review.payload.targetPath : review.path;
    if (!targetPath) throw new ApiError('WORKSPACE_NOT_FOUND', '合并目标缺失');
    const paths = readPaths(review.payload.paths);
    const nodes = paths
      .map((path) => port.read(review.assistantId, path))
      .filter((node): node is MemoryWorkspaceNode => Boolean(node));
    if (nodes.length === 0) throw new ApiError('WORKSPACE_NOT_FOUND', '没有可合并的页面');
    port.write({
      assistantId: review.assistantId,
      path: targetPath,
      content: nodes.map((node) => `## ${node.title}\n${node.content}`).join('\n\n'),
      actor: 'user',
    });
    for (const path of paths) {
      if (path !== targetPath) port.deletePage(review.assistantId, path);
    }
    repo.recordEvent({
      assistantId: review.assistantId,
      path: targetPath,
      action: 'workspace_bulk_merge',
      actor: 'user',
      after: { paths, targetPath },
    });
  }

  function applyImport(review: MemoryWorkspaceReview): void {
    const sourceAssistantId =
      typeof review.payload.sourceAssistantId === 'string'
        ? review.payload.sourceAssistantId
        : '';
    const paths = readPaths(review.payload.paths);
    if (!sourceAssistantId || paths.length === 0) {
      throw new ApiError('WORKSPACE_NOT_FOUND', '导入负载损坏');
    }
    const imported = port.copyPages(sourceAssistantId, review.assistantId, paths);
    repo.recordEvent({
      assistantId: review.assistantId,
      path: null,
      action: 'workspace_import_cross',
      actor: 'user',
      after: { sourceAssistantId, paths, imported },
    });
  }

  return { requestBulkMerge, requestCrossImport, owns, expiresAt: t2ExpiresAt, expire, apply };
}

export type WorkspaceT2Reviews = ReturnType<typeof createWorkspaceT2Reviews>;
