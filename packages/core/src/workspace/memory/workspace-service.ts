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
  MEMORY_WORKSPACE_EVENT_RETENTION,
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
import { createWorkspaceT2Reviews } from './review/workspace-t2-review';
import { listPendingReviewsForConversation } from './review/workspace-review-pending';
import { createWorkspaceIoActions } from './io/workspace-io-actions';
import { pruneNodeRevisions } from './io/workspace-retention';
import { assertWorkspaceLimits } from './io/workspace-write-limits';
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
    // v5.4：限额每次读取设置，修改后立即生效
    const settings = readMemoryWorkspaceSettings(deps);
    const existing = assertWorkspaceLimits(repo, input.assistantId, path, input.content, {
      maxFileBytes: settings.maxFileBytes,
      maxTotalBytes: settings.maxTotalBytes,
      maxFiles: settings.maxFiles,
    });
    const node = existing
      ? repo.updateNode({
          assistantId: input.assistantId,
          path,
          content: input.content,
          contentHash: hashWorkspaceContent(input.content),
          expectedVersion: input.expectedVersion,
          actor: input.actor,
          runId: input.runId,
        })
      : repo.createNode({
          assistantId: input.assistantId,
          path,
          title: deriveWorkspaceTitle(input.content, path),
          kind: deriveWorkspaceKind(path),
          content: input.content,
          contentHash: hashWorkspaceContent(input.content),
          actor: input.actor,
          runId: input.runId,
        });
    if (!node) throw new ApiError('WORKSPACE_NOT_FOUND', `工作区页面不存在：${path}`);
    // v5.4：写入触发版本保留与事件保留裁剪
    pruneNodeRevisions(repo, String(node.id), settings.revisionRetention);
    repo.pruneEvents(input.assistantId, MEMORY_WORKSPACE_EVENT_RETENTION);
    return node;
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
    const deleted = repo.archiveNode(assistantId, path, actor);
    if (deleted) repo.pruneEvents(assistantId, MEMORY_WORKSPACE_EVENT_RETENTION);
    return deleted;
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

  /** v5.4：跨助手复制页面（走 write，路径/版本/审计全部生效） */
  function copyPages(
    sourceAssistantId: string,
    targetAssistantId: string,
    paths: string[],
  ): number {
    let copied = 0;
    for (const path of paths) {
      const node = read(sourceAssistantId, path);
      if (!node) continue;
      write({ assistantId: targetAssistantId, path, content: node.content, actor: 'user' });
      copied += 1;
    }
    return copied;
  }

  function t2Actions() {
    return createWorkspaceT2Reviews(repo, {
      read,
      write,
      deletePage: (assistantId, path) => deletePage(assistantId, path, 'user'),
      copyPages,
    });
  }

  // 复核动作按调用读取设置，避免容器单例把设置快照固化到进程生命周期
  function reviewActions(): ReviewActions {
    const settings = readMemoryWorkspaceSettings(deps);
    return createWorkspaceReviewActions(deps, repo, { write }, {
      autoApproveT1: settings.autoApproveT1,
      t1ReviewHours: settings.t1ReviewHours,
    }, t2Actions());
  }

  const reviewApi = {
    correctNote: (input: Parameters<ReviewActions['correctNote']>[0]) =>
      reviewActions().correctNote(input),
    promoteFact: (input: Parameters<ReviewActions['promoteFact']>[0]) =>
      reviewActions().promoteFact(input),
    requestRuleRefute: (input: Parameters<ReviewActions['requestRuleRefute']>[0]) =>
      reviewActions().requestRuleRefute(input),
    /** v5.4 T2：只创建复核项，不落盘 */
    requestBulkMerge: (assistantId: string, paths: string[], targetPath: string) =>
      t2Actions().requestBulkMerge(assistantId, paths, targetPath),
    requestCrossImport: (assistantId: string, sourceAssistantId: string, paths: string[]) =>
      t2Actions().requestCrossImport(assistantId, sourceAssistantId, paths),
    listReviews: (assistantId: string) => reviewActions().listReviews(assistantId),
    /** v5.5：对话级待确认 T1 复核（按来源会话过滤） */
    pendingReviewsForConversation: (assistantId: string, conversationId: string, limit?: number) =>
      listPendingReviewsForConversation(repo, assistantId, conversationId, limit),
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
  const io = createWorkspaceIoActions(deps, repo, { write });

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
    ...io,
  };
}

export type MemoryWorkspaceService = ReturnType<typeof createMemoryWorkspaceService>;
