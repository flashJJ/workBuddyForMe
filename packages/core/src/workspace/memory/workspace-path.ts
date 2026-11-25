import { ApiError } from '@wbfm/shared/errors';
import type { MemoryWorkspaceNodeKind } from '@wbfm/shared/types';
import { workspacePathSchema } from '@wbfm/shared/schemas';

/** v5.3 工作区路径/标题/类型纯函数；不访问数据库。 */

export const WORKSPACE_RESERVED_PATHS = ['/memory/global.md', '/memory/wiki/index.md'] as const;

export function parseWorkspacePath(raw: string): string {
  const parsed = workspacePathSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ApiError(
      'WORKSPACE_PATH_INVALID',
      `工作区路径不合法：${parsed.error.issues.map((issue) => issue.message).join('；')}`,
    );
  }
  return parsed.data;
}

export function isReservedWorkspacePath(path: string): boolean {
  return (WORKSPACE_RESERVED_PATHS as readonly string[]).includes(path);
}

export function deriveWorkspaceKind(path: string): MemoryWorkspaceNodeKind {
  if (path === '/memory/global.md') return 'dashboard';
  if (path === '/memory/wiki/index.md') return 'index';
  if (path.startsWith('/memory/journal/')) return 'journal';
  return 'page';
}

/** 标题取首个 H1；没有则用文件名（去 .md）。 */
export function deriveWorkspaceTitle(content: string, path: string): string {
  const heading = content.match(/^#\s+(.+)$/m)?.[1]?.trim();
  if (heading) return heading.slice(0, 120);
  const name = path.split('/').pop()?.replace(/\.md$/, '') ?? 'note';
  return name.slice(0, 120);
}

/** 标题模板：dashboard 与 wiki index 首次访问时播种，避免空工作区。 */
export function workspaceTemplate(path: string): string {
  if (path === '/memory/global.md') {
    return [
      '# 记忆仪表盘',
      '',
      '## 当前目标',
      '- （待补充）',
      '',
      '## 活跃项目',
      '- （待补充）',
      '',
      '## 偏好与约定',
      '- （待补充）',
      '',
      '## 规则入口',
      '- （待补充）',
      '',
      '## 最近变更',
      '- （由 dreaming 维护）',
      '',
    ].join('\n');
  }
  return ['# Wiki 目录', '', '- （主题页会出现在这里）', ''].join('\n');
}
