/**
 * U3-2：把统一动作目录中“当前 rig 可用于剧情”的 VRMA 合并进 pet manifest。
 * 只做元数据投影，不读取/解码动作文件，也不把 preview 或 idlePool 当作 story。
 */
import {
  buildPetCapabilityManifest,
  type PetCapabilityManifest,
} from '@wbfm/shared/schemas';
import {
  evaluateAccess,
  resolveCatalogReference,
  type MotionDraft,
  type UnifiedMotionCatalog,
  type UnifiedRig,
} from '@/features/avatar/motion/catalog';
import { getPetPlayableSceneEntries } from './manifest';

export interface DynamicManifestOptions {
  rig: UnifiedRig | null;
  catalog: UnifiedMotionCatalog;
}

/**
 * 返回带当前 rig 的新清单；rig 未知或 Live2D 时不加入 VRMA。
 * 仅接受稳定且可唯一解析的 vrma: ID；catalogKey 的指纹消歧形式不是播放引用。
 * durationMs=0 表示目录尚未记录真实时长；动态条目默认不自动循环，
 * loopQuality 只决定能否用于 idlePool，不改写剧情单次播放语义。
 */
export function withCatalogMotions(
  base: PetCapabilityManifest,
  options: DynamicManifestOptions,
): PetCapabilityManifest {
  const { rig, catalog } = options;
  const existing = new Set(base.motions.map((motion) => motion.id));
  const additions: PetCapabilityManifest['motions'] = [];
  for (const entry of catalog.entries) {
    if (!rig || rig === 'live2d') continue;
    if (entry.sourceKind !== 'vrma' || !entry.fileRef) continue;
    if (!entry.id.startsWith('vrma:') || entry.id.slice('vrma:'.length).trim().length === 0 ||
        entry.id.length > 127 || existing.has(entry.id)) continue;
    // 同 ID 多文件/歧义引用不能作为导演台动作；播放解析会再次拒绝。
    if (resolveCatalogReference(catalog, entry.id)?.catalogKey !== entry.catalogKey) continue;
    const gate = evaluateAccess(entry as unknown as MotionDraft, 'story', rig);
    if (!gate.ok) continue;
    existing.add(entry.id);
    additions.push({
      id: entry.id,
      durationMs: Number.isInteger(entry.durationMs) && (entry.durationMs ?? -1) >= 0
        ? entry.durationMs!
        : 0,
      loop: false,
      source: 'catalog',
    });
  }
  const availableMotions = new Set([
    ...base.motions.map((motion) => motion.id),
    ...additions.map((motion) => motion.id),
  ]);
  return buildPetCapabilityManifest({
    rig,
    motions: [...base.motions, ...additions],
    poses: base.poses,
    expressions: base.expressions,
    props: base.props,
    // 动态清单按当前可用动作重算场戏：目录 VRMA 到位后，引用 vrma:* 的场戏才可被列出/播放。
    scenes: getPetPlayableSceneEntries(availableMotions),
    stage: base.stage,
    say: base.say,
  });
}
