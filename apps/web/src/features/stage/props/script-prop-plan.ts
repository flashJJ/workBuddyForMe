/**
 * v6.2 M3：道具 cue → 座位指令 + 舞台共享道具计划。
 *
 * 规则：
 * - 场景类道具（桌/凳/垫/灯）不再由单个席位渲染，而是收进共享计划，
 *   由舞台按 stage 坐标挑一个席位（中槽优先）统一渲染，避免三席各摆一张桌；
 * - `place` 消费 `slot / position / pair.base`：手持件落到承托件台面（或地面/指定槽位），
 *   同时把该席位的手持通道切到 detach；
 * - `give / hold / attach` 会把同 id 的落点件收回（相当于从桌上拿起）；
 * - 收承托件（hide）会连同放在它上面的道具一起移除。
 */

import {
  STAGE_SLOT_POINTS,
  isVrmAvatarId,
  stageSlotToPoint,
  type PropCue,
  type StageSlot,
} from '@wbfm/shared/schemas';
import { PROPS, PROP_PAIRS, type PropRegistry } from '@/features/avatar';
import { actorSlot, type ScriptCast } from '../script/script-cast';
import { resolvePropCue, type StagePropOp } from '../script/script-prop';

/** 舞台共享道具落点（stage 坐标系，米制；y = 原点高度） */
export interface StagePropPlanItem {
  id: string;
  x: number;
  y: number;
  z: number;
  rotationY: number;
  scale: number;
  /** 放在承托件上时为承托件 id（收桌时一并移除） */
  base?: string;
}

export interface PropCuePlan {
  /** 每席手持/场景通道（StageActor 消费） */
  ops: StagePropOp[];
  /** 舞台共享道具（单实例） */
  stage: readonly StagePropPlanItem[];
}

const STAGE_KINDS = new Set(['stage']);

function upsert(
  list: readonly StagePropPlanItem[],
  item: StagePropPlanItem,
): readonly StagePropPlanItem[] {
  const index = list.findIndex((entry) => entry.id === item.id);
  if (index < 0) return [...list, item];
  const next = [...list];
  next[index] = item;
  return next;
}

/** 移除道具本身以及所有以它为承托的落点件 */
function removeTree(list: readonly StagePropPlanItem[], id: string): readonly StagePropPlanItem[] {
  return list.filter((entry) => entry.id !== id && entry.base !== id);
}

/** 承托件默认落点：manifest 的场景坐标即 stage 坐标（原点在底部中心） */
function baseItem(id: string, registry: PropRegistry): StagePropPlanItem {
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

/** 没带 pair 的 place/hold：按 PROP_PAIRS 反查默认承托件 */
function defaultBase(prop: string, registry: PropRegistry): string | undefined {
  const pair = PROP_PAIRS.find((entry) => entry.on === prop);
  return pair && registry[pair.base]?.kind === 'stage' ? pair.base : undefined;
}

function placementPoint(
  cue: PropCue,
): { x: number; z: number } | null {
  if (cue.position) return { x: cue.position.x, z: cue.position.z };
  if (cue.slot) return stageSlotToPoint(cue.slot);
  return null;
}

function placedItem(
  cue: PropCue,
  registry: PropRegistry,
  cast: ScriptCast,
): StagePropPlanItem {
  const spec = registry[cue.prop]!;
  const slot = actorSlot(cast, cue.actor);
  const baseId = cue.pair?.base ?? defaultBase(cue.prop, registry);
  const baseSpec = baseId ? registry[baseId] : undefined;
  const offset = spec.placeOffset ?? [0, 0];
  const restY = spec.restY ?? 0;
  const explicit = placementPoint(cue);
  if (explicit) {
    return {
      id: cue.prop,
      x: explicit.x,
      y: restY,
      z: explicit.z,
      rotationY: spec.yaw ?? 0,
      scale: spec.scale ?? 1,
      base: baseId,
    };
  }
  // 默认落到承托件台面；没有承托件就在持有者面前落地
  const anchor = baseId && baseSpec ? baseItem(baseId, registry) : STAGE_SLOT_POINTS[slot];
  return {
    id: cue.prop,
    x: anchor.x + offset[0],
    y: (baseSpec?.topY ?? 0) + restY,
    z: anchor.z + offset[1],
    rotationY: spec.yaw ?? 0,
    scale: spec.scale ?? 1,
    base: baseId,
  };
}

/**
 * 把一条 prop cue 合并进「座位指令 + 共享计划」。
 * 返回的 `stage` 在无变化时复用上一份引用，避免无谓重渲染。
 */
export function planPropCue(
  cue: PropCue,
  cast: ScriptCast,
  previous: readonly StagePropPlanItem[],
  registry: PropRegistry = PROPS,
): PropCuePlan {
  const spec = registry[cue.prop];
  const ops = resolvePropCue(cue, cast);
  if (!spec) return { ops, stage: previous };

  // 场景类道具：默认进共享计划；座椅属于演员本地实例，不能由 owner 统一渲染。
  if (STAGE_KINDS.has(spec.kind)) {
    if (spec.seat) {
      if (cue.action === 'hide' || cue.action === 'put-away' || cue.action === 'detach') {
        // VrmPropLayer.hide 会按资产 id 清理全部实例；广播到各席才能覆盖多演员。
        const seats = cast.members.map((member) => ({
          slot: member.slot,
          cue: { action: 'hide' as const, prop: cue.prop, seat: true as const },
        }));
        return { ops: seats, stage: removeTree(previous, cue.prop) };
      }
      if (cue.action === 'show' || cue.action === 'place') {
        // 座椅是演员本地交互实例：不能同时进唯一共享计划，否则 sit 再补显示会出现两把。
        return {
          ops: [{ slot: actorSlot(cast, cue.actor), cue: { action: 'show', prop: cue.prop, seat: true } }],
          stage: previous,
        };
      }
      // use/hold/give 等不是座椅交互：保持普通舞台道具的“不派单”语义。
      return {
        ops: cue.action === 'sit' || cue.action === 'stand' ? ops : [],
        stage: previous,
      };
    }
    if (cue.action === 'show') {
      return { ops: [], stage: upsert(previous, baseItem(cue.prop, registry)) };
    }
    if (cue.action === 'hide' || cue.action === 'put-away' || cue.action === 'detach') {
      return { ops: [], stage: removeTree(previous, cue.prop) };
    }
    return { ops: [], stage: previous };
  }

  if (cue.action === 'place') {
    const slot = actorSlot(cast, cue.actor);
    return {
      ops: [{ slot, cue: { action: 'detach', prop: cue.prop } }],
      stage: upsert(previous, placedItem(cue, registry, cast)),
    };
  }

  let stage = previous;
  if (cue.action === 'give' || cue.action === 'hold' || cue.action === 'attach') {
    stage = stage.filter((entry) => entry.id !== cue.prop);
    const baseId = cue.pair?.base ?? defaultBase(cue.prop, registry);
    if (baseId && registry[baseId]?.kind === 'stage') {
      stage = upsert(stage, baseItem(baseId, registry));
    }
  }
  if (cue.action === 'hide' || cue.action === 'put-away' || cue.action === 'detach') {
    stage = stage.filter((entry) => entry.id !== cue.prop);
  }
  return { ops, stage };
}

/** 共享道具的渲染席位：中槽优先，其次右/左/最右，且必须是 VRM */
export function pickStagePropOwner(
  members: readonly { slot: StageSlot; avatarModelId: string }[],
): StageSlot | null {
  const vrmSlots = new Set(
    members.filter((member) => isVrmAvatarId(member.avatarModelId)).map((member) => member.slot),
  );
  const order: StageSlot[] = ['center', 'right', 'left', 'farRight'];
  return order.find((slot) => vrmSlots.has(slot)) ?? null;
}

/** stage 坐标 → 渲染席位本地坐标（各席场景以自己脚下为原点） */
export function localizeStageProps(
  items: readonly StagePropPlanItem[],
  owner: StageSlot | null,
  /** 渲染席位当前的 stage 坐标（米）；缺省退回槽位锚点 */
  ownerMetersX?: number | null,
): StagePropPlanItem[] {
  const anchor = owner ? (STAGE_SLOT_POINTS[owner]?.x ?? 0) : 0;
  const originX = ownerMetersX ?? anchor;
  return items.map((item) => ({ ...item, x: item.x - originX }));
}
