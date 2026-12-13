/**
 * v6.0 M2：舞台空间与走位解析（纯函数，不依赖渲染）。
 *
 * 坐标系：x 向右、z 向观众（米制，原点在舞台中线地面）。
 * `stagePositionSchema` 允许 ±5m 的建模范围；真正可走区域更小（WALKABLE），
 * 走位越界在编译/校验期拒绝，运行时不再纠正。
 */

import type { MoveCue, MoveFacing, MoveSpeed } from '../../cues';

export type StageSlotKey = 'left' | 'center' | 'right' | 'farRight' | 'guest1' | 'guest2';

export interface StagePoint {
  x: number;
  z: number;
}

/** 可行走区域（米）；比建模范围小，保证角色不穿背景/出画 */
export const STAGE_WALKABLE = {
  minX: -2.4,
  maxX: 2.4,
  minZ: -1.2,
  maxZ: 1.2,
} as const;

/** 桌宠竖窗的更窄可视范围；座椅走近等内部走位也必须遵守。 */
export const PET_WALKABLE = {
  minX: -0.5,
  maxX: 0.5,
  minZ: -0.25,
  maxZ: 0.25,
} as const;

/** 槽位 → 米制站位（与 2D 默认槽位一一对应） */
export const STAGE_SLOT_POINTS: Readonly<Record<StageSlotKey, StagePoint>> = {
  left: { x: -1.2, z: 0 },
  center: { x: 0, z: 0 },
  right: { x: 1.2, z: 0 },
  farRight: { x: 1.8, z: 0 },
  // v6.12：客串席靠两侧站，避开常驻三席
  guest1: { x: -2, z: 0.2 },
  guest2: { x: 2, z: 0.2 },
};

/** 2D 百分比 ↔ 米制换算：0.5 对应中线，1 比例 = 4.8m */
export const STAGE_METERS_PER_RATIO = 4.8;

export const MOVE_SPEED_DURATION_MS: Readonly<Record<MoveSpeed, number>> = {
  walk: 1200,
  run: 700,
  shuffle: 2000,
};
export const DEFAULT_MOVE_DURATION_MS = MOVE_SPEED_DURATION_MS.walk;

export function isWithinWalkable(point: StagePoint): boolean {
  return (
    Number.isFinite(point.x) &&
    Number.isFinite(point.z) &&
    point.x >= STAGE_WALKABLE.minX &&
    point.x <= STAGE_WALKABLE.maxX &&
    point.z >= STAGE_WALKABLE.minZ &&
    point.z <= STAGE_WALKABLE.maxZ
  );
}

export function clampToWalkable(point: StagePoint): StagePoint {
  return {
    x: Math.min(STAGE_WALKABLE.maxX, Math.max(STAGE_WALKABLE.minX, point.x)),
    z: Math.min(STAGE_WALKABLE.maxZ, Math.max(STAGE_WALKABLE.minZ, point.z)),
  };
}

/** 槽位名 → 米制站位；未知槽位返回 null（由调用方拒绝） */
export function stageSlotToPoint(slot: string): StagePoint | null {
  if (slot in STAGE_SLOT_POINTS) return { ...STAGE_SLOT_POINTS[slot as StageSlotKey] };
  return null;
}

/** 米制 → 2D 舞台百分比（x 比例；y 以 0.66 为基准，向观众走略上移） */
export function metersToStageRatio(point: StagePoint): { x: number; y: number } {
  return {
    x: 0.5 + point.x / STAGE_METERS_PER_RATIO,
    y: 0.66 - point.z * 0.08,
  };
}

/** 2D 舞台百分比 → 米制；只取 x，z 由调用方按场景给出 */
export function stageRatioToMeters(ratioX: number, z = 0): StagePoint {
  return { x: (ratioX - 0.5) * STAGE_METERS_PER_RATIO, z };
}

export interface MoveResolutionContext {
  random?: () => number;
  /** 归一化指针 x（-1..1），用于 v1 的 away-from-pointer */
  pointerX?: number | null;
}

export type MoveResolution =
  | { ok: true; point: StagePoint }
  | { ok: false; reason: string };

function resolveDestination(
  destination: MoveCue['to'],
  current: StagePoint,
): MoveResolution {
  if (!destination) return { ok: false, reason: 'move 缺少目标' };
  if ('slot' in destination) {
    const point = stageSlotToPoint(destination.slot);
    return point ? { ok: true, point } : { ok: false, reason: `未知槽位 ${destination.slot}` };
  }
  if ('near' in destination) {
    // 三席坐标属于 cast（M4）；单角色场景保持当前位置，避免凭空瞬移
    void current;
    return { ok: true, point: { ...current } };
  }
  const point = { x: destination.x, z: destination.z };
  return isWithinWalkable(point)
    ? { ok: true, point }
    : { ok: false, reason: `走位目标越界 (${point.x}, ${point.z})` };
}

/** 解析 move cue 的目标点（v1 target 与 v2 to 都支持） */
export function resolveMoveDestination(
  cue: MoveCue,
  current: StagePoint,
  ctx: MoveResolutionContext = {},
): MoveResolution {
  if (cue.to) return resolveDestination(cue.to, current);
  if (!cue.target) return { ok: false, reason: 'move 缺少目标' };
  if (cue.target === 'center') return { ok: true, point: { ...STAGE_SLOT_POINTS.center } };
  const random = ctx.random ?? Math.random;
  if (cue.target === 'random') {
    const x = STAGE_WALKABLE.minX + random() * (STAGE_WALKABLE.maxX - STAGE_WALKABLE.minX);
    return { ok: true, point: clampToWalkable({ x, z: 0 }) };
  }
  // away-from-pointer：指针在右侧就走到左侧
  const pointer = ctx.pointerX ?? 0;
  const x = -Math.max(-1, Math.min(1, pointer)) * 1.2;
  return { ok: true, point: clampToWalkable({ x, z: 0 }) };
}

/**
 * 朝向解析：camera = 面向观众（0）；angle 直接用；actor 按目标方向转身。
 * 单角色场景没有对手坐标，actor 目标按「朝目标点」近似。
 */
export function facingYawFor(
  facing: MoveFacing | undefined,
  current: StagePoint,
  target: StagePoint,
): number | null {
  if (!facing) return null;
  if (facing === 'camera') return 0;
  if ('angle' in facing) return facing.angle;
  const dx = target.x - current.x;
  const dz = target.z - current.z;
  if (dx === 0 && dz === 0) return 0;
  return Math.atan2(dx, dz);
}

export function moveDurationMs(speed?: MoveSpeed, explicit?: number): number {
  if (explicit !== undefined && explicit >= 0) return explicit;
  return speed ? MOVE_SPEED_DURATION_MS[speed] : DEFAULT_MOVE_DURATION_MS;
}

/** 进度 0..1（duration <= 0 视为瞬时完成） */
export function moveProgress(elapsedMs: number, durationMs: number): number {
  if (!(durationMs > 0)) return 1;
  return Math.min(1, Math.max(0, elapsedMs / durationMs));
}

/** 平滑插值（smoothstep），避免起步/停止突兀 */
export function sampleStagePoint(from: StagePoint, to: StagePoint, progress: number): StagePoint {
  const t = Math.min(1, Math.max(0, progress));
  const eased = t * t * (3 - 2 * t);
  return {
    x: from.x + (to.x - from.x) * eased,
    z: from.z + (to.z - from.z) * eased,
  };
}
