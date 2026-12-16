import type { MotionAsset } from '@wbfm/shared/schemas';
import type {
  UnifiedMotionCatalog,
  UnifiedMotionCatalogEntry,
} from '@/features/avatar/motion/catalog';
import { findCatalogEntry, idlePoolReasonLabel } from '../motion-review/playability';

/** U3-2：待机池管理纯投影；复用统一目录门，不读文件不改变播放状态。 */

export type IdlePoolRig = 'vrm0' | 'vrm1';
export const IDLE_POOL_RIGS: readonly IdlePoolRig[] = ['vrm0', 'vrm1'];
export { idlePoolReasonLabel };

export interface IdlePoolStatus {
  ok: boolean;
  label: string;
  reason: string;
}

export function idlePoolStatus(
  catalog: UnifiedMotionCatalog | undefined,
  motion: MotionAsset,
): IdlePoolStatus {
  if (!catalog) return { ok: false, label: '目录未就绪', reason: 'catalog-missing' };
  const entry = findCatalogEntry(catalog, motion);
  if (!entry) return { ok: false, label: '目录未匹配', reason: 'not-in-catalog' };
  const state = entry.playability.idlePool;
  return {
    ok: state.ok,
    label: state.ok ? '可进入' : idlePoolReasonLabel(state.reason),
    reason: state.reason,
  };
}

export interface IdlePoolRigSummary {
  rig: IdlePoolRig;
  loaded: boolean;
  eligible: Array<{ motion: MotionAsset; entry: UnifiedMotionCatalogEntry }>;
}

export function summarizeIdlePool(
  catalogs: Partial<Record<IdlePoolRig, UnifiedMotionCatalog>>,
  motions: readonly MotionAsset[],
): IdlePoolRigSummary[] {
  return IDLE_POOL_RIGS.map((rig) => {
    const catalog = catalogs[rig];
    if (!catalog) return { rig, loaded: false, eligible: [] };
    const eligible = motions.flatMap((motion) => {
      const entry = findCatalogEntry(catalog, motion);
      return entry && entry.playability.idlePool.ok ? [{ motion, entry }] : [];
    });
    return { rig, loaded: true, eligible };
  });
}
