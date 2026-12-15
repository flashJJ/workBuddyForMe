import type { UnifiedMotionCatalog } from '@/features/avatar/motion/catalog';
import type { MotionAsset } from '@wbfm/shared/schemas';

/** 目录行键可能是 canonicalId 或旧 motion:<fileRef>；只用于展示，不改变播放身份。 */
export function findCatalogEntry(
  catalog: UnifiedMotionCatalog | undefined,
  motion: MotionAsset,
) {
  if (!catalog) return undefined;
  return catalog.entries.find((entry) =>
    entry.id === motion.canonicalId ||
    entry.sourceIds.includes(motion.id) ||
    (Boolean(motion.canonicalId) && entry.id === motion.canonicalId));
}

export function playabilityLabel(
  entry: ReturnType<typeof findCatalogEntry>,
  rig: 'vrm0' | 'vrm1',
): string {
  if (!entry) return `${rig}: 目录未匹配`;
  const story = entry.playability.story;
  return `${rig}: ${story.ok ? 'story 可播放' : story.reason}`;
}
