/**
 * v6.3 M3b：导演台能力清单 → 可添加条目（纯逻辑）。
 *
 * 条目只描述「点击/拖拽后插入哪条单步指令」，与注册表无关；
 * 清单由 /api/pet/capabilities 提供，避免把 VRM 注册表打进聊天首屏。
 */
import type {
  CameraPreset,
  ExpressionTag,
  PetCapabilityManifest,
  PetPerformanceAction,
  StageLightingPreset,
} from '@wbfm/shared/schemas';

export const PALETTE_GROUPS = [
  'motion',
  'pose',
  'expression',
  'prop',
  'move',
  'camera',
  'lighting',
] as const;
export type PaletteGroup = (typeof PALETTE_GROUPS)[number];

export const PALETTE_GROUP_LABELS: Readonly<Record<PaletteGroup, string>> = {
  motion: '动作',
  pose: '姿势',
  expression: '表情',
  prop: '道具',
  move: '走位',
  camera: '镜头',
  lighting: '灯光',
};

export interface PaletteEntry {
  key: string;
  group: PaletteGroup;
  label: string;
  directive: PetPerformanceAction;
}

export function buildPaletteEntries(manifest: PetCapabilityManifest): PaletteEntry[] {
  const entries: PaletteEntry[] = [];
  for (const motion of manifest.motions) {
    entries.push({
      key: `motion:${motion.id}`,
      group: 'motion',
      label: motion.id,
      directive: { kind: 'motion', id: motion.id },
    });
  }
  for (const pose of manifest.poses) {
    entries.push({
      key: `pose:${pose}`,
      group: 'pose',
      label: pose,
      directive: { kind: 'pose', id: pose },
    });
  }
  for (const tag of manifest.expressions) {
    entries.push({
      key: `expression:${tag}`,
      group: 'expression',
      label: tag,
      directive: { kind: 'expression', tag: tag as ExpressionTag },
    });
  }
  for (const prop of manifest.props) {
    entries.push({
      key: `prop:${prop.id}`,
      group: 'prop',
      label: prop.id,
      directive: { kind: 'prop', prop: prop.id, action: 'attach' },
    });
  }
  for (const slot of manifest.stage.slots) {
    entries.push({
      key: `move:${slot}`,
      group: 'move',
      label: slot,
      directive: { kind: 'move', to: { slot }, facing: 'camera' },
    });
  }
  for (const preset of manifest.stage.camera) {
    entries.push({
      key: `camera:${preset}`,
      group: 'camera',
      label: preset,
      directive: { kind: 'camera', preset: preset as CameraPreset },
    });
  }
  for (const preset of manifest.stage.lighting) {
    entries.push({
      key: `lighting:${preset}`,
      group: 'lighting',
      label: preset,
      directive: { kind: 'lighting', preset: preset as StageLightingPreset },
    });
  }
  return entries;
}

/** 搜索只过滤展示，不改变分组顺序 */
export function filterPaletteEntries(
  entries: readonly PaletteEntry[],
  query: string,
): PaletteEntry[] {
  const keyword = query.trim().toLowerCase();
  if (!keyword) return [...entries];
  return entries.filter((entry) => entry.label.toLowerCase().includes(keyword));
}

/** 拖拽载荷类型：palette → timeline */
export const PET_DIRECTOR_DRAG_TYPE = 'application/x-wbfm-pet-step';
