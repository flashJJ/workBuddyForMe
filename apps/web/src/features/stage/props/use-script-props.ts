'use client';

import * as React from 'react';
import type { PropCue, StageCastMember, StageSlot } from '@wbfm/shared/schemas';
import type { ScriptCast } from '../script/script-cast';
import type { StagePropCue } from '../script/script-prop';
import { pickStagePropOwner, planPropCue, type StagePropPlanItem } from './script-prop-plan';

const NO_MEMBERS: readonly StageCastMember[] = [];

/** v6.17：道具镜头解析席位的固定优先顺序 */
const PROP_SLOT_ORDER: readonly StageSlot[] = [
  'left',
  'center',
  'right',
  'farRight',
  'guest1',
  'guest2',
];

/** 视为「仍在手里」的道具指令；show 属于落点/摆放，不算持有 */
function isHeld(cue: StagePropCue): boolean {
  return cue.action === 'attach' || cue.action === 'use';
}

export interface ScriptPropState {
  /** v6.1 L1：每个槽最近一次手持道具指令（仅 VRM 执行） */
  cues: Partial<Record<StageSlot, StagePropCue>>;
  keys: Partial<Record<StageSlot, number>>;
  /** S3：座椅独立通道，避免后续端杯/使用道具覆盖 sit 状态 */
  seatCues: Partial<Record<StageSlot, StagePropCue>>;
  seatKeys: Partial<Record<StageSlot, number>>;
  /** v6.2 M3：舞台共享道具计划（单实例，按 stage 坐标） */
  stage: readonly StagePropPlanItem[];
}

export interface ScriptPropControls extends ScriptPropState {
  apply: (cue: PropCue, cast: ScriptCast) => void;
  /** v6.3：收场/重播把仍拿着或摆着的道具切到收势 cue，并清空共享计划；可重复调用 */
  clear: () => void;
  /**
   * v6.17：镜头对准道具时解析当前席位。
   * 舞台共享计划优先（返回渲染席位），其次手持 attach/use，否则 null。
   */
  resolveSlot: (prop: string) => StageSlot | null;
}

function isClosing(cue: StagePropCue): boolean {
  return cue.action === 'detach' || cue.action === 'hide';
}

/** 收势 cue：手持件 detach、场景件 hide；use 也按手持件收回 */
function closingCue(cue: StagePropCue): StagePropCue {
  return { ...cue, action: cue.action === 'show' ? 'hide' : 'detach' };
}

function bumpKeys(
  prev: Partial<Record<StageSlot, number>>,
  slots: readonly StageSlot[],
): Partial<Record<StageSlot, number>> {
  const next = { ...prev };
  for (const slot of slots) next[slot] = (prev[slot] ?? 0) + 1;
  return next;
}

/** 剧本道具状态：座位手持 cue + 舞台共享计划，换场/重播/收场时一起清空 */
export function useScriptProps(
  members: readonly StageCastMember[] = NO_MEMBERS,
): ScriptPropControls {
  const [cues, setCues] = React.useState<ScriptPropState['cues']>({});
  const [keys, setKeys] = React.useState<ScriptPropState['keys']>({});
  const [seatCues, setSeatCues] = React.useState<ScriptPropState['seatCues']>({});
  const [seatKeys, setSeatKeys] = React.useState<ScriptPropState['seatKeys']>({});
  const [stage, setStage] = React.useState<readonly StagePropPlanItem[]>([]);
  /** 与 state 同步的权威副本：apply/clear 是事件式调用，不能等渲染再读 */
  const cuesRef = React.useRef<ScriptPropState['cues']>({});
  const seatCuesRef = React.useRef<ScriptPropState['seatCues']>({});
  const stageRef = React.useRef<readonly StagePropPlanItem[]>([]);

  const apply = React.useCallback((cue: PropCue, cast: ScriptCast) => {
    const plan = planPropCue(cue, cast, stageRef.current);
    if (plan.stage !== stageRef.current) {
      stageRef.current = plan.stage;
      setStage(plan.stage);
    }
    if (plan.ops.length === 0) return;
    const handOps = plan.ops.filter((op) => !op.cue.seat);
    const seatOps = plan.ops.filter((op) => op.cue.seat);
    if (handOps.length > 0) {
      const nextCues = { ...cuesRef.current };
      for (const op of handOps) nextCues[op.slot] = op.cue;
      cuesRef.current = nextCues;
      setCues(nextCues);
      setKeys((prev) => bumpKeys(prev, handOps.map((op) => op.slot)));
    }
    if (seatOps.length > 0) {
      const nextSeatCues = { ...seatCuesRef.current };
      for (const op of seatOps) nextSeatCues[op.slot] = op.cue;
      seatCuesRef.current = nextSeatCues;
      setSeatCues(nextSeatCues);
      setSeatKeys((prev) => bumpKeys(prev, seatOps.map((op) => op.slot)));
    }
  }, []);

  /** v6.17：读同步权威副本，cue 执行期（同一帧道具→镜头）也能拿到最新状态 */
  const resolveSlot = React.useCallback(
    (prop: string): StageSlot | null => {
      if (stageRef.current.some((item) => item.id === prop)) {
        return pickStagePropOwner(members);
      }
      for (const slot of PROP_SLOT_ORDER) {
        const cue = cuesRef.current[slot];
        if (cue?.prop === prop && isHeld(cue)) return slot;
      }
      for (const slot of PROP_SLOT_ORDER) {
        const cue = seatCuesRef.current[slot];
        if (cue?.prop === prop && cue.action !== 'hide') return slot;
      }
      return null;
    },
    [members],
  );

  const clear = React.useCallback(() => {
    const current = cuesRef.current;
    const nextCues: ScriptPropState['cues'] = { ...current };
    const closingSlots: StageSlot[] = [];
    for (const slot of Object.keys(current) as StageSlot[]) {
      const cue = current[slot];
      if (!cue || isClosing(cue)) continue;
      nextCues[slot] = closingCue(cue);
      closingSlots.push(slot);
    }
    if (closingSlots.length > 0) {
      cuesRef.current = nextCues;
      setCues(nextCues);
      setKeys((prev) => bumpKeys(prev, closingSlots));
    }
    const nextSeatCues = { ...seatCuesRef.current };
    const closingSeats: StageSlot[] = [];
    for (const slot of Object.keys(nextSeatCues) as StageSlot[]) {
      const cue = nextSeatCues[slot];
      if (!cue || cue.action === 'hide') continue;
      nextSeatCues[slot] = { ...cue, action: 'hide' };
      closingSeats.push(slot);
    }
    if (closingSeats.length > 0) {
      seatCuesRef.current = nextSeatCues;
      setSeatCues(nextSeatCues);
      setSeatKeys((prev) => bumpKeys(prev, closingSeats));
    }
    if (stageRef.current.length > 0) {
      stageRef.current = [];
      setStage([]);
    }
  }, []);

  return { cues, keys, seatCues, seatKeys, stage, apply, clear, resolveSlot };
}
