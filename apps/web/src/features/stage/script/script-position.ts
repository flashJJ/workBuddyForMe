import type { Cue, Scene, StageSlot, StageSlotPlacement } from '@wbfm/shared/schemas';
import { metersToStageRatio } from '@wbfm/shared/schemas';
import { DEFAULT_SLOT_PLACEMENTS } from '../stage-runtime/stage-layout';
import { actorSlot, actorSlotStrict, type ScriptCast } from './script-cast';

/**
 * v6.0 M5 验收修复：move cue → 舞台比例站位。
 *
 * `near` 不再沿用「目标 x ± 0.08」，而是按角色盒宽留出固定间距，
 * 避免靠近说话时头发/手臂互相穿透（真机 R3）。
 */

/** near 落点与对手的最小水平间距：角色盒宽约 0.24，留出头发/手臂余量 */
export const NEAR_STAND_GAP = 0.3;
const STAGE_MIN_X = 0.08;
const STAGE_MAX_X = 0.92;

function clampStageX(value: number): number {
  return Math.min(STAGE_MAX_X, Math.max(STAGE_MIN_X, value));
}

/** 其他演员当前 x（含未显式移动的默认槽位），用于落点避让 */
function otherActorXs(
  cast: ScriptCast,
  positions: Partial<Record<StageSlot, StageSlotPlacement>>,
  slot: StageSlot,
): number[] {
  return cast.members
    .filter((member) => member.slot !== slot)
    .map((member) => (positions[member.slot] ?? DEFAULT_SLOT_PLACEMENTS[member.slot]).x);
}

/** 落点与其他人重叠时，在候选位置中选「最空且离目标最近」的一处 */
function avoidOverlap(
  x: number,
  cast: ScriptCast,
  positions: Partial<Record<StageSlot, StageSlotPlacement>>,
  slot: StageSlot,
): number {
  const others = otherActorXs(cast, positions, slot);
  if (others.length === 0) return clampStageX(x);
  const wanted = clampStageX(x);
  const candidates = new Set<number>([wanted]);
  for (const other of others) {
    for (const value of [other - NEAR_STAND_GAP, other + NEAR_STAND_GAP, wanted]) {
      const clamped = clampStageX(value);
      if (clamped >= STAGE_MIN_X && clamped <= STAGE_MAX_X) candidates.add(clamped);
    }
  }
  for (const value of [wanted - NEAR_STAND_GAP, wanted + NEAR_STAND_GAP]) {
    const clamped = clampStageX(value);
    if (clamped >= STAGE_MIN_X && clamped <= STAGE_MAX_X) candidates.add(clamped);
  }
  let best = wanted;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const candidate of candidates) {
    const minDistance = Math.min(...others.map((other) => Math.abs(candidate - other)));
    // 可行（不挤）优先，其次尽量贴近原目标；不可行时才退而求「尽量远离他人」
    const feasible = minDistance >= NEAR_STAND_GAP - 0.001;
    const score = feasible
      ? 1_000_000 - Math.abs(candidate - wanted)
      : minDistance * 1_000 - Math.abs(candidate - wanted);
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best;
}

function slotFromString(value: string): StageSlot {
  return value === 'left' ||
    value === 'center' ||
    value === 'right' ||
    value === 'farRight' ||
    value === 'guest1' ||
    value === 'guest2'
    ? value
    : 'center';
}

/**
 * 剧本开场站位：按 `scene.stage.positions` 的米制坐标落位，
 * 未声明的 cast 成员沿用槽位默认值。此前完全忽略该字段，
 * 导致两人戏被挤在默认 left/center 槽位，靠近 cue 无位移且易穿模。
 */
export function initialStagePositions(
  scene: Scene,
  cast: ScriptCast,
): Partial<Record<StageSlot, StageSlotPlacement>> {
  const next: Partial<Record<StageSlot, StageSlotPlacement>> = {};
  for (const actor of scene.cast ?? []) {
    const slot = actorSlot(cast, actor);
    next[slot] = DEFAULT_SLOT_PLACEMENTS[slot];
  }
  for (const [actor, point] of Object.entries(scene.stage?.positions ?? {})) {
    const slot = actorSlot(cast, actor);
    const ratio = metersToStageRatio(point);
    next[slot] = {
      x: clampStageX(ratio.x),
      y: clampStageX(ratio.y),
      scale: DEFAULT_SLOT_PLACEMENTS[slot].scale,
    };
  }
  return next;
}

/**
 * v6.16 真机：剧本模式的布局覆盖。
 *
 * 走位 x/y 以剧本 positions 为准；缩放取滚轮写入的 payload 槽位 scale，
 * 否则 StageActor 的 onActorScale 会被站位覆盖完全忽略（滚轮缩放无效）。
 */
export function scriptLayoutPlacement(
  base: StageSlotPlacement | undefined,
  wheelScale: number | undefined,
): StageSlotPlacement | null {
  if (!base) return null;
  return wheelScale === undefined ? base : { ...base, scale: wheelScale };
}

export function resolveMovePosition(
  cue: Extract<Cue, { kind: 'move' }>,
  cast: ScriptCast,
  positions: Partial<Record<StageSlot, StageSlotPlacement>>,
  slot: StageSlot,
): StageSlotPlacement | null {
  if (!cue.to) return null;
  if ('slot' in cue.to) {
    const base = DEFAULT_SLOT_PLACEMENTS[slotFromString(cue.to.slot)] ?? null;
    if (!base) return null;
    return { ...base, x: avoidOverlap(base.x, cast, positions, slot) };
  }
  if ('near' in cue.to) {
    const target = actorSlotStrict(cast, cue.to.near);
    if (!target) return null;
    const base = positions[target] ?? DEFAULT_SLOT_PLACEMENTS[target];
    const self = positions[slot] ?? DEFAULT_SLOT_PLACEMENTS[slot];
    // 站在对手更空的一侧；越界时翻到另一侧，仍保持最小间距
    const side = self.x <= base.x ? -1 : 1;
    let x = base.x + side * NEAR_STAND_GAP;
    if (x < STAGE_MIN_X || x > STAGE_MAX_X) x = base.x - side * NEAR_STAND_GAP;
    return { x: avoidOverlap(x, cast, positions, slot), y: base.y, scale: base.scale };
  }
  return {
    x: avoidOverlap(0.5 + cue.to.x / 10, cast, positions, slot),
    y: clampStageX(0.66 + cue.to.z * 0.02),
    scale: 0.95,
  };
}
