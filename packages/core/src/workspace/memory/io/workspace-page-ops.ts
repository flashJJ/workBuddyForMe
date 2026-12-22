import { ApiError } from '@wbfm/shared/errors';
import type { MemoryWorkspaceTreeEntry } from '@wbfm/shared/types';
import type { MemoryWorkspaceRepository } from '@wbfm/database';
import { hashWorkspaceContent } from '../workspace-hash';
import {
  deriveWorkspaceKind,
  deriveWorkspaceTitle,
  parseWorkspacePath,
  workspaceTemplate,
} from '../workspace-path';

/** 工作区页面初始化/树/历史/链接操作（从 workspace-service.ts 拆出守行数门禁） */
export function ensureWorkspacePage(repo: MemoryWorkspaceRepository, assistantId: string): void {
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

export function workspaceTree(
  repo: MemoryWorkspaceRepository,
  assistantId: string,
): MemoryWorkspaceTreeEntry[] {
  ensureWorkspacePage(repo, assistantId);
  return repo.listNodes(assistantId).map((node) => ({
    path: node.path,
    title: node.title,
    kind: node.kind,
    sizeBytes: Buffer.byteLength(node.content, 'utf8'),
    version: node.version,
    updatedAt: node.updatedAt,
  }));
}

export function workspaceHistory(
  repo: MemoryWorkspaceRepository,
  assistantId: string,
  rawPath: string,
  limit = 20,
) {
  const path = parseWorkspacePath(rawPath);
  const node = repo.findNode(assistantId, path);
  if (!node) return [];
  return repo.listRevisions(node.id, Math.max(1, Math.min(50, limit)));
}

export function linkWorkspacePage(
  repo: MemoryWorkspaceRepository,
  assistantId: string,
  rawFrom: string,
  rawTo: string,
): void {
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
