import { ApiError } from '@wbfm/shared/errors';
import type {
  MemoryWorkspaceActor,
  MemoryWorkspaceNode,
  MemoryWorkspaceSearchHit,
  MemoryWorkspaceTreeEntry,
  MemoryWorkspaceWriteInput,
  MemoryWorkspaceAppendInput,
} from '@wbfm/shared/types';
import {
  MEMORY_WORKSPACE_MAX_FILE_BYTES,
  MEMORY_WORKSPACE_MAX_FILES,
  MEMORY_WORKSPACE_MAX_TOTAL_BYTES,
  MEMORY_WORKSPACE_RECALL_MAX_ITEMS,
} from '@wbfm/shared/constants';
import { createMemoryWorkspaceRepository, type MemoryWorkspaceRepository } from '@wbfm/database';
import type { ServiceDeps } from '../../services/base/deps';
import { hashWorkspaceContent } from './workspace-hash';
import {
  deriveWorkspaceKind,
  deriveWorkspaceTitle,
  isReservedWorkspacePath,
  parseWorkspacePath,
  workspaceTemplate,
} from './workspace-path';
import { buildDashboardBlock, buildRecallBlock } from './workspace-render';
import { createWorkspaceReviewActions } from './workspace-review-actions';
import { createWorkspaceOpsActions } from './workspace-ops-actions';
import { readMemoryWorkspaceSettings } from './workspace-settings';

type ReviewActions = ReturnType<typeof createWorkspaceReviewActions>;

/** v5.3 工作区服务：路径/配额/版本/信任/渲染的统一入口。 */
export function createMemoryWorkspaceService(deps: ServiceDeps) {
  const repo: MemoryWorkspaceRepository = createMemoryWorkspaceRepository(deps.db);

  function ensureWorkspace(assistantId: string): void {
    for (const path of ['/memory/global.md', '/memory/wiki/index.md']) {
      if (repo.findNode(assistantId, path)) continue;
      const content = workspaceTemplate(path);
      repo.createNode({
        assistantId,
        path,
        title: deriveWorkspaceTitle(content, path),
        kind: deriveWorkspaceKind(path),
        content,
        contentHash: hashWorkspaceContent(content),
        actor: 'system',
      });
    }
  }

  function tree(assistantId: string): MemoryWorkspaceTreeEntry[] {
    ensureWorkspace(assistantId);
    return repo.listNodes(assistantId).map((node) => ({
      path: node.path,
      title: node.title,
      kind: node.kind,
      sizeBytes: Buffer.byteLength(node.content, 'utf8'),
      version: node.version,
      updatedAt: node.updatedAt,
    }));
  }

  function read(assistantId: string, rawPath: string): MemoryWorkspaceNode | null {
    const path = parseWorkspacePath(rawPath);
    ensureWorkspace(assistantId);
    return repo.findNode(assistantId, path);
  }

  function search(assistantId: string, query: string, limit = 8): MemoryWorkspaceSearchHit[] {
    if (!query.trim()) return [];
    ensureWorkspace(assistantId);
    return repo.search(assistantId, query.trim(), Math.max(1, Math.min(20, limit)));
  }

  function write(input: MemoryWorkspaceWriteInput): MemoryWorkspaceNode {
    const path = parseWorkspacePath(input.path);
    ensureWorkspace(input.assistantId);
    const bytes = Buffer.byteLength(input.content, 'utf8');
    if (bytes > MEMORY_WORKSPACE_MAX_FILE_BYTES) {
      throw new ApiError('WORKSPACE_LIMIT_EXCEEDED', '单个工作区文件超过 64KB 上限');
    }
    const existing = repo.findNode(input.assistantId, path);
    if (!existing) {
      const count = repo.countNodes(input.assistantId);
      if (count >= MEMORY_WORKSPACE_MAX_FILES) {
        throw new ApiError('WORKSPACE_LIMIT_EXCEEDED', '工作区文件数已达上限');
      }
      if (repo.totalBytes(input.assistantId) + bytes > MEMORY_WORKSPACE_MAX_TOTAL_BYTES) {
        throw new ApiError('WORKSPACE_LIMIT_EXCEEDED', '工作区总体积已达上限');
      }
      return repo.createNode({
        assistantId: input.assistantId,
        path,
        title: deriveWorkspaceTitle(input.content, path),
        kind: deriveWorkspaceKind(path),
        content: input.content,
        contentHash: hashWorkspaceContent(input.content),
        actor: input.actor,
        runId: input.runId,
      });
    }
    const delta = bytes - Buffer.byteLength(existing.content, 'utf8');
    if (repo.totalBytes(input.assistantId) + delta > MEMORY_WORKSPACE_MAX_TOTAL_BYTES) {
      throw new ApiError('WORKSPACE_LIMIT_EXCEEDED', '工作区总体积已达上限');
    }
    const updated = repo.updateNode({
      assistantId: input.assistantId,
      path,
      content: input.content,
      contentHash: hashWorkspaceContent(input.content),
      expectedVersion: input.expectedVersion,
      actor: input.actor,
      runId: input.runId,
    });
    if (!updated) throw new ApiError('WORKSPACE_NOT_FOUND', `工作区页面不存在：${path}`);
    return updated;
  }

  function append(input: MemoryWorkspaceAppendInput): MemoryWorkspaceNode {
    const path = parseWorkspacePath(input.path);
    const existing = repo.findNode(input.assistantId, path);
    if (!existing) {
      return write({
        assistantId: input.assistantId,
        path,
        content: input.content,
        actor: input.actor,
        runId: input.runId,
      });
    }
    const separator = existing.content.endsWith('\n') ? '' : '\n';
    return write({
      assistantId: input.assistantId,
      path,
      content: `${existing.content}${separator}${input.content}`,
      expectedVersion: existing.version,
      actor: input.actor,
      runId: input.runId,
    });
  }

  function deletePage(assistantId: string, rawPath: string, actor: 'agent' | 'user' | 'system' | 'dream'): boolean {
    const path = parseWorkspacePath(rawPath);
    if (isReservedWorkspacePath(path)) {
      throw new ApiError('WORKSPACE_PATH_INVALID', '仪表盘与 wiki 目录不可删除');
    }
    return repo.archiveNode(assistantId, path, actor);
  }

  function restore(
    assistantId: string,
    rawPath: string,
    version: number,
    actor: 'agent' | 'user' | 'system' | 'dream',
  ): MemoryWorkspaceNode {
    const path = parseWorkspacePath(rawPath);
    const node = repo.findNode(assistantId, path);
    if (!node) throw new ApiError('WORKSPACE_NOT_FOUND', `工作区页面不存在：${path}`);
    const revision = repo.findRevision(node.id, version);
    if (!revision) throw new ApiError('WORKSPACE_NOT_FOUND', `工作区版本不存在：v${version}`);
    return write({
      assistantId,
      path,
      content: revision.content,
      expectedVersion: node.version,
      actor,
    });
  }

  function history(assistantId: string, rawPath: string, limit = 20) {
    const path = parseWorkspacePath(rawPath);
    const node = repo.findNode(assistantId, path);
    if (!node) return [];
    return repo.listRevisions(node.id, Math.max(1, Math.min(50, limit)));
  }

  function link(assistantId: string, rawFrom: string, rawTo: string): void {
    const from = parseWorkspacePath(rawFrom);
    const to = parseWorkspacePath(rawTo);
    const node = repo.findNode(assistantId, from);
    if (!node) throw new ApiError('WORKSPACE_NOT_FOUND', `工作区页面不存在：${from}`);
    const existing = repo.listLinks(node.id).map((item) => ({
      toPath: item.toPath,
      relation: item.relation,
    }));
    const next = existing.some((item) => item.toPath === to)
      ? existing
      : [...existing, { toPath: to, relation: 'wiki' as const }];
    repo.replaceLinks(node.id, next);
  }

  function buildPromptBlock(assistantId: string): { block: string | null; tokens: number } {
    ensureWorkspace(assistantId);
    return buildDashboardBlock(repo.listNodes(assistantId));
  }

  function recall(assistantId: string, query: string): {
    items: MemoryWorkspaceSearchHit[];
    block: string | null;
    tokens: number;
  } {
    const items = search(assistantId, query).slice(0, MEMORY_WORKSPACE_RECALL_MAX_ITEMS);
    const rendered = buildRecallBlock(items);
    return { items, ...rendered };
  }

  // 复核动作按调用读取设置，避免容器单例把设置快照固化到进程生命周期
  function reviewActions(): ReviewActions {
    const settings = readMemoryWorkspaceSettings(deps);
    return createWorkspaceReviewActions(deps, repo, { write }, {
      autoApproveT1: settings.autoApproveT1,
      t1ReviewHours: settings.t1ReviewHours,
    });
  }

  const reviewApi = {
    correctNote: (input: Parameters<ReviewActions['correctNote']>[0]) =>
      reviewActions().correctNote(input),
    promoteFact: (input: Parameters<ReviewActions['promoteFact']>[0]) =>
      reviewActions().promoteFact(input),
    listReviews: (assistantId: string) => reviewActions().listReviews(assistantId),
    approveReview: (id: string, actor?: MemoryWorkspaceActor) =>
      reviewActions().approveReview(id, actor),
    rejectReview: (id: string, actor?: MemoryWorkspaceActor) =>
      reviewActions().rejectReview(id, actor),
    expireReviews: (assistantId: string, now?: Date) =>
      reviewActions().expireReviews(assistantId, now),
    getDigest: (assistantId: string, sinceIso: string) =>
      reviewActions().getDigest(assistantId, sinceIso),
  };

  const ops = createWorkspaceOpsActions(deps, repo, { write });

  return {
    ensureWorkspace,
    tree,
    read,
    search,
    write,
    append,
    delete: deletePage,
    restore,
    history,
    link,
    buildPromptBlock,
    recall,
    ...reviewApi,
    ...ops,
  };
}

export type MemoryWorkspaceService = ReturnType<typeof createMemoryWorkspaceService>;
