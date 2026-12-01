'use client';

import * as React from 'react';
import type { PropCue, StageSlot } from '@wbfm/shared/schemas';
import type { ScriptCast } from '../script/script-cast';
import type { StagePropCue } from '../script/script-prop';
import { planPropCue, type StagePropPlanItem } from './script-prop-plan';

export interface ScriptPropState {
  /** v6.1 L1：每个槽最近一次手持道具指令（仅 VRM 执行） */
  cues: Partial<Record<StageSlot, StagePropCue>>;
  keys: Partial<Record<StageSlot, number>>;
  /** v6.2 M3：舞台共享道具计划（单实例，按 stage 坐标） */
  stage: readonly StagePropPlanItem[];
}

export interface ScriptPropControls extends ScriptPropState {
  apply: (cue: PropCue, cast: ScriptCast) => void;
  /** v6.3：收场/重播把仍拿着或摆着的道具切到收势 cue，并清空共享计划；可重复调用 */
  clear: () => void;
}

function isClosing(cue: StagePropCue): boolean {
  return cue.action === 'detach' || cue.action === 'hide';
}

/** 收势 cue：手持件 detach、场景件 hide；use 也按手持件收回 */
function closingCue(cue: StagePropCue): StagePropCue {
  return { ...cue, action: cue.action === 'show' ? 'hide' : 'detach' };
}

/** 剧本道具状态：座位手持 cue + 舞台共享计划，换场/重播/收场时一起清空 */
export function useScriptProps(): ScriptPropControls {
  const [cues, setCues] = React.useState<ScriptPropState['cues']>({});
  const [keys, setKeys] = React.useState<ScriptPropState['keys']>({});
  const [stage, setStage] = React.useState<readonly StagePropPlanItem[]>([]);
  /** 与 state 同步的权威副本：apply/clear 是事件式调用，不能等渲染再读 */
  const cuesRef = React.useRef<ScriptPropState['cues']>({});
  const stageRef = React.useRef<readonly StagePropPlanItem[]>([]);

  const apply = React.useCallback((cue: PropCue, cast: ScriptCast) => {
    const plan = planPropCue(cue, cast, stageRef.current);
    if (plan.stage !== stageRef.current) {
      stageRef.current = plan.stage;
      setStage(plan.stage);
    }
    if (plan.ops.length === 0) return;
    const nextCues = { ...cuesRef.current };
    for (const op of plan.ops) nextCues[op.slot] = op.cue;
    cuesRef.current = nextCues;
    setCues(nextCues);
    setKeys((prev) => {
      const next = { ...prev };
      for (const op of plan.ops) next[op.slot] = (prev[op.slot] ?? 0) + 1;
      return next;
    });
  }, []);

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
      setKeys((prev) => {
        const next = { ...prev };
        for (const slot of closingSlots) next[slot] = (prev[slot] ?? 0) + 1;
        return next;
      });
    }
    if (stageRef.current.length > 0) {
      stageRef.current = [];
      setStage([]);
    }
  }, []);

  return { cues, keys, stage, apply, clear };
}
