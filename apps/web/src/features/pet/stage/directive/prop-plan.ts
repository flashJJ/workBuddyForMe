/**
 * v6.3 M2：prop 指令 → 手持动作 + 舞台共享落点计划（纯函数，可单测）。
 *
 * 口径与舞台 `script-prop-plan` 一致：
 * - 场景类道具进共享计划，由渲染层按落点统一挂载；
 * - 手持件 `place` 时先从手放开，再落到承托件台面（默认按 `PROP_PAIRS` 反查）；
 * - `show`/`hide` 对承托件做 upsert / 连带移除，保证收桌时杯子一起收走。
 */
import {
  type PetPerformanceAction,
  type StagePoint,
} from '@wbfm/shared/schemas';
import { PROPS, PROP_PAIRS, type PropRegistry } from '@/features/avatar';
import { petSlotToPoint } from './stage-points';

/** 桌宠单窗的舞台落点（场景坐标，米制；y = 道具原点高度） */
export interface PetStagePropPlacement {
  id: string;
  x: number;
  y: number;
  z: number;
  rotationY: number;
  scale: number;
  /** 放在承托件上时为承托件 id（收承托件时一并移除） */
  base?: string;
}

export type PetPropAction = Extract<PetPerformanceAction, { kind: 'prop' }>;

export interface PetPropPlanContext {
  registry?: PropRegistry;
  /** 角色当前站位；无承托件时作为落地锚点 */
  current?: StagePoint;
}

export type PetPropPlanOutcome =
  | {
      ok: true;
      plan: readonly PetStagePropPlacement[];
      /** 需要同步的持物手动作；null = 不动手 */
      hand: 'attach' | 'detach' | null;
    }
  | { ok: false; reason: 'unknown_capability'; detail: string };

function upsert(
  list: readonly PetStagePropPlacement[],
  item: PetStagePropPlacement,
): readonly PetStagePropPlacement[] {
  const index = list.findIndex((entry) => entry.id === item.id);
  if (index < 0) return [...list, item];
  const next = [...list];
  next[index] = item;
  return next;
}

/** 移除道具本身以及所有以它为承托的落点件 */
function removeTree(
  list: readonly PetStagePropPlacement[],
  id: string,
): readonly PetStagePropPlacement[] {
  return list.filter((entry) => entry.id !== id && entry.base !== id);
}

/** 承托件默认落点：manifest 的场景坐标即舞台坐标 */
function baseItem(id: string, registry: PropRegistry): PetStagePropPlacement {
  const spec = registry[id]!;
  return {
    id,
    x: spec.position?.[0] ?? 0,
    y: spec.position?.[1] ?? 0,
    z: spec.position?.[2] ?? 0,
    rotationY: spec.rotationY ?? 0,
    scale: spec.scale ?? 1,
  };
}

/** 没带 pair 的 place：按 `PROP_PAIRS` 反查默认承托件 */
function defaultBase(prop: string, registry: PropRegistry): string | undefined {
  const pair = PROP_PAIRS.find((entry) => entry.on === prop);
  return pair && registry[pair.base]?.kind === 'stage' ? pair.base : undefined;
}

type PlacedOutcome =
  | { ok: true; item: PetStagePropPlacement; baseId?: string }
  | { ok: false; reason: 'unknown_capability'; detail: string };

function placedItem(
  action: PetPropAction,
  registry: PropRegistry,
  current: StagePoint,
): PlacedOutcome {
  const spec = registry[action.prop]!;
  const baseId = defaultBase(action.prop, registry);
  const baseSpec = baseId ? registry[baseId] : undefined;
  const offset = spec.placeOffset ?? [0, 0];
  const restY = spec.restY ?? 0;
  const common = {
    id: action.prop,
    rotationY: spec.yaw ?? 0,
    scale: spec.scale ?? 1,
    base: baseId,
  };
  if (action.position) {
    return {
      ok: true,
      baseId,
      item: { ...common, x: action.position.x, y: restY, z: action.position.z },
    };
  }
  if (action.slot) {
    const point = petSlotToPoint(action.slot);
    if (!point) {
      return { ok: false, reason: 'unknown_capability', detail: `未知槽位 ${action.slot}` };
    }
    return { ok: true, baseId, item: { ...common, x: point.x, y: restY, z: point.z } };
  }
  // 默认落到承托件台面；没有承托件就落在角色当前站位面前
  const anchor = baseId && baseSpec ? baseItem(baseId, registry) : { x: current.x, z: current.z };
  return {
    ok: true,
    baseId,
    item: {
      ...common,
      x: anchor.x + offset[0],
      y: (baseSpec?.topY ?? 0) + restY,
      z: anchor.z + offset[1],
    },
  };
}

export function planPetPropAction(
  action: PetPropAction,
  previous: readonly PetStagePropPlacement[],
  ctx: PetPropPlanContext = {},
): PetPropPlanOutcome {
  const registry = ctx.registry ?? PROPS;
  const current = ctx.current ?? { x: 0, z: 0 };
  const spec = registry[action.prop];
  if (!spec) {
    return { ok: false, reason: 'unknown_capability', detail: `未登记道具 ${action.prop}` };
  }
  switch (action.action) {
    // sit/stand 由执行器直接编排演员；不改变舞台共享道具计划，也不把手持件卸下
    case 'sit':
    case 'stand':
      return { ok: true, hand: null, plan: previous };
    case 'attach':
    case 'hold':
    case 'give':
      return { ok: true, hand: 'attach', plan: previous.filter((item) => item.id !== action.prop) };
    case 'detach':
    case 'put-away':
      return { ok: true, hand: 'detach', plan: previous.filter((item) => item.id !== action.prop) };
    case 'use':
      return { ok: true, hand: null, plan: previous };
    case 'show':
      // 场景件出场；手持件按「拿在手里」处理
      if (spec.kind === 'stage') {
        return { ok: true, hand: null, plan: upsert(previous, baseItem(action.prop, registry)) };
      }
      return { ok: true, hand: 'attach', plan: previous.filter((item) => item.id !== action.prop) };
    case 'hide':
      return { ok: true, hand: 'detach', plan: removeTree(previous, action.prop) };
    case 'place': {
      const placed = placedItem(action, registry, current);
      if (!placed.ok) return placed;
      let plan = previous;
      if (placed.baseId && registry[placed.baseId]) {
        plan = upsert(plan, baseItem(placed.baseId, registry));
      }
      plan = upsert(plan, placed.item);
      return { ok: true, hand: 'detach', plan };
    }
  }
}
