import type { MemoryWorkspaceRepository } from '@wbfm/database';
import type { MemoryWorkspaceDiff, MemoryWorkspaceNode } from '@wbfm/shared/types';
import { ApiError } from '@wbfm/shared/errors';
import { diffWorkspaceContent } from './workspace-diff';

/** v5.4 工作区写入门槛：限额来自设置，超限返回当前值/上限/建议。 */

export interface WorkspaceLimits {
  maxFileBytes: number;
  maxTotalBytes: number;
  maxFiles: number;
}

function kb(bytes: number): string {
  return `${Math.ceil(bytes / 1024)}KB`;
}

/**
 * 校验单文件/总量/文件数；返回已存在节点（不存在为 null），供写入方复用。
 */
export function assertWorkspaceLimits(
  repo: MemoryWorkspaceRepository,
  assistantId: string,
  path: string,
  content: string,
  limits: WorkspaceLimits,
): MemoryWorkspaceNode | null {
  const existing = repo.findNode(assistantId, path);
  const bytes = Buffer.byteLength(content, 'utf8');
  if (bytes > limits.maxFileBytes) {
    throw new ApiError(
      'WORKSPACE_LIMIT_EXCEEDED',
      `单个页面 ${kb(bytes)} 超过上限 ${kb(limits.maxFileBytes)}，请拆分或精简内容`,
    );
  }
  if (!existing && repo.countNodes(assistantId) >= limits.maxFiles) {
    throw new ApiError(
      'WORKSPACE_LIMIT_EXCEEDED',
      `页面数已达上限 ${limits.maxFiles} 个，请归档不用的页面后再试`,
    );
  }
  const delta = existing ? bytes - Buffer.byteLength(existing.content, 'utf8') : bytes;
  const total = repo.totalBytes(assistantId) + delta;
  if (total > limits.maxTotalBytes) {
    throw new ApiError(
      'WORKSPACE_LIMIT_EXCEEDED',
      `工作区总体积 ${kb(total)} 超过上限 ${kb(limits.maxTotalBytes)}，请归档或精简页面`,
    );
  }
  return existing;
}

/** v5.4：单页两版本 diff（后端计算；版本不在保留期时报 404）。 */
export function buildWorkspaceDiff(
  repo: MemoryWorkspaceRepository,
  assistantId: string,
  path: string,
  fromVersion: number,
  toVersion?: number,
): MemoryWorkspaceDiff {
  const node = repo.findNode(assistantId, path);
  if (!node) throw new ApiError('WORKSPACE_NOT_FOUND', `工作区页面不存在：${path}`);
  const to = toVersion ?? node.version;
  const from = repo.findRevision(node.id, fromVersion);
  const target = repo.findRevision(node.id, to);
  if (!from || !target) {
    throw new ApiError('WORKSPACE_NOT_FOUND', `工作区版本不在保留期内：v${fromVersion}→v${to}`);
  }
  const result = diffWorkspaceContent(from.content, target.content);
  return {
    path,
    fromVersion,
    toVersion: to,
    lines: result.lines,
    truncated: result.truncated,
  };
}
