/**
 * v6.3 M2：桌宠单窗的走位坐标。
 *
 * 舞台槽位按 ±1.2m 设计，而桌宠画布可视宽度约 1m（fit 距离 3、FOV 35、竖窗），
 * 直接复用会让角色走出画面。这里把槽位压缩到单窗可视范围；
 * 米制坐标先按舞台可行走区校验（拒绝越界），再夹到单窗框内。
 */
import type { StagePoint } from '@wbfm/shared/schemas';

export type PetSlotKey = 'left' | 'center' | 'right' | 'farRight';

/** 桌宠单窗槽位 → 米制站位（相对角色原点；数值按可视宽度压缩） */
export const PET_SLOT_POINTS: Readonly<Record<PetSlotKey, StagePoint>> = {
  left: { x: -0.32, z: 0 },
  center: { x: 0, z: 0 },
  right: { x: 0.32, z: 0 },
  farRight: { x: 0.4, z: 0 },
};

/** 单窗可视走位框（米）；z 向观众移动会放大模型，留更小余量 */
export const PET_WALKABLE = { minX: -0.5, maxX: 0.5, minZ: -0.25, maxZ: 0.25 } as const;

export function petSlotToPoint(slot: string): StagePoint | null {
  if (!(slot in PET_SLOT_POINTS)) return null;
  const point = PET_SLOT_POINTS[slot as PetSlotKey];
  return { ...point };
}

export function clampToPetWalkable(point: StagePoint): StagePoint {
  return {
    x: Math.min(PET_WALKABLE.maxX, Math.max(PET_WALKABLE.minX, point.x)),
    z: Math.min(PET_WALKABLE.maxZ, Math.max(PET_WALKABLE.minZ, point.z)),
  };
}
