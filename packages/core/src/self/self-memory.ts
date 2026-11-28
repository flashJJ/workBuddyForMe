import { createSelfRepository } from '@wbfm/database';
import type { SelfMemory, SelfMemoryKind, SelfMemoryStatus } from '@wbfm/shared/types';
import type { ServiceDeps } from '../services/base/deps';
import { recordSelfEvent } from './self-audit';
import { resolveSelfKey } from './self-key';

/**
 * v5.8 自传体记忆的用户侧操作（M7 面板）：
 * 列表、确认候选、归档、提升、删除；全部写 `user` 审计，不触碰注入逻辑。
 */

export interface ListSelfMemoriesOptions {
  selfKey?: string;
  status?: SelfMemoryStatus;
  kind?: SelfMemoryKind;
  limit?: number;
  /** v5.9：关键词搜索（内容 LIKE） */
  search?: string;
  /** v5.9：排序，默认最近 */
  sort?: 'recent' | 'importance';
  /** v5.9：偏移分页 */
  offset?: number;
}

export interface ListSelfMemoriesResult {
  memories: SelfMemory[];
  total: number;
  nextOffset: number | null;
}

/** 列表：`total` 为过滤后的总量；分页统一用 offset，返回下一页偏移 */
export function listSelfMemories(
  deps: ServiceDeps,
  options: ListSelfMemoriesOptions = {},
): ListSelfMemoriesResult {
  const selfKey = options.selfKey ?? resolveSelfKey(deps);
  const repo = createSelfRepository(deps.db);
  return repo.memories.listPage(selfKey, {
    status: options.status,
    kind: options.kind,
    search: options.search,
    sort: options.sort,
    limit: options.limit ?? 50,
    offset: options.offset ?? 0,
  });
}

export type SelfMemoryAction = 'confirm' | 'archive' | 'promote';

/**
 * 候选处置：
 * - confirm：candidate → active（可注入）；
 * - archive：任意状态 → archived（软遗忘，保留行）；
 * - promote：candidate → active 并把重要度抬到至少 0.8。
 */
export function actOnSelfMemory(
  deps: ServiceDeps,
  id: string,
  action: SelfMemoryAction,
  options: { selfKey?: string } = {},
): SelfMemory | null {
  const selfKey = options.selfKey ?? resolveSelfKey(deps);
  const repo = createSelfRepository(deps.db);
  const existing = repo.memories.findById(id);
  if (!existing || existing.selfKey !== selfKey) return null;

  const fields =
    action === 'archive'
      ? { status: 'archived' as const, reviewRequired: false }
      : action === 'promote'
        ? {
            status: 'active' as const,
            reviewRequired: false,
            importance: Math.min(1, Math.max(existing.importance, 0.8)),
          }
        : { status: 'active' as const, reviewRequired: false };
  const updated = repo.memories.update(id, fields);
  if (!updated) return null;

  recordSelfEvent(deps, {
    selfKey,
    actor: 'user',
    action: action === 'archive' ? 'memory.archive' : 'memory.confirm',
    targetKind: 'memory',
    targetId: id,
    summary:
      action === 'archive'
        ? `归档：${existing.content}`
        : action === 'promote'
          ? `提升：${existing.content}`
          : `确认：${existing.content}`,
  });
  return updated;
}

/** 硬删除：面板里「彻底忘记」；返回 false 表示不存在或不属于当前形象 */
export function deleteSelfMemory(
  deps: ServiceDeps,
  id: string,
  options: { selfKey?: string } = {},
): boolean {
  const selfKey = options.selfKey ?? resolveSelfKey(deps);
  const repo = createSelfRepository(deps.db);
  const existing = repo.memories.findById(id);
  if (!existing || existing.selfKey !== selfKey) return false;
  if (!repo.memories.delete(id)) return false;
  recordSelfEvent(deps, {
    selfKey,
    actor: 'user',
    action: 'memory.delete',
    targetKind: 'memory',
    targetId: id,
    summary: existing.content,
  });
  return true;
}
