/**
 * v6.2 M4：衣橱试点 → 舞台 cast 的贴图 outfit。
 *
 * 只给试点角色返回贴图 id，其余席位返回 null（默认服装）。
 */

import type { StageCastMember, StageOutfitId } from '@wbfm/shared/schemas';
import type { VrmOutfitId } from '@/features/avatar';

const OUTFIT_ACTORS: Partial<Record<StageOutfitId, { actor: string; outfit: VrmOutfitId }>> = {
  'xuetuan-night': { actor: 'xuetuan', outfit: 'xuetuan-night' },
};

export function outfitForMember(
  member: Pick<StageCastMember, 'refId'>,
  outfit: StageOutfitId | null | undefined,
): VrmOutfitId | null {
  const entry = outfit ? OUTFIT_ACTORS[outfit] : undefined;
  return entry && entry.actor === member.refId ? entry.outfit : null;
}
