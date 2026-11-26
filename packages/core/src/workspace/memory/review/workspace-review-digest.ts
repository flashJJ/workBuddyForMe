import { getMeta, type MemoryWorkspaceRepository } from '@wbfm/database';
import type { MemoryDreamSummary } from '@wbfm/shared/types';
import { MEMORY_WORKSPACE_DREAM_SUMMARY_META_KEY } from '@wbfm/shared/constants';
import type { ServiceDeps } from '../../../services/base/deps';

/** v5.3 工作区摘要：事件计数 + 待复核 + 最近整理（从 review-actions 拆出）。 */
export function readWorkspaceDigest(
  deps: ServiceDeps,
  repo: MemoryWorkspaceRepository,
  assistantId: string,
  sinceIso: string,
) {
  const events = repo.listEvents(assistantId, 200).filter((event) => event.createdAt >= sinceIso);
  const counts = new Map<string, number>();
  for (const event of events) counts.set(event.action, (counts.get(event.action) ?? 0) + 1);
  let lastDream: MemoryDreamSummary | null = null;
  try {
    const raw = getMeta(deps.db, MEMORY_WORKSPACE_DREAM_SUMMARY_META_KEY);
    lastDream = raw ? (JSON.parse(raw) as MemoryDreamSummary) : null;
  } catch {
    lastDream = null;
  }
  return {
    assistantId,
    since: sinceIso,
    counts: Object.fromEntries(counts),
    pendingReviews: repo.listPendingReviews(assistantId),
    lastDream,
  };
}
