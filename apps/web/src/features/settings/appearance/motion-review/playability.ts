import type { UnifiedMotionCatalog } from '@/features/avatar/motion/catalog';
import type { MotionAsset } from '@wbfm/shared/schemas';

const IDLE_POOL_REASON_LABELS: Record<string, string> = {
  allowed: '可进入',
  'rig-unknown': 'rig 未知或未通过',
  'rig-incompatible': 'rig 不兼容',
  'review-incomplete': '评审未完成',
  'review-required': '评审或动态检测未通过',
  'loop-quality': '循环质量未合格',
  usage: '用途不是 idle',
  access: '未授权 idlePool',
  'license-unknown': '许可未知',
  'license-denied': '许可拒绝',
  'metadata-invalid': '元数据损坏',
  'metadata-conflict': '元数据冲突',
  rejected: '已拒绝',
};

export function idlePoolReasonLabel(reason: string): string {
  return IDLE_POOL_REASON_LABELS[reason] ?? reason;
}

function storyReasonLabel(reason: string): string {
  if (reason === 'access') return '未授权 story';
  if (reason === 'usage') return '用途不支持 story';
  return IDLE_POOL_REASON_LABELS[reason] ?? reason;
}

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
  const idle = entry.playability.idlePool;
  return `${rig}: story ${story.ok ? '可播放' : storyReasonLabel(story.reason)}；` +
    `idlePool ${idle.ok ? '可进入待机池' : idlePoolReasonLabel(idle.reason)}`;
}
