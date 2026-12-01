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
  reset: () => void;
}

/** 剧本道具状态：座位手持 cue + 舞台共享计划，换场/重播时一起清空 */
export function useScriptProps(): ScriptPropControls {
  const [cues, setCues] = React.useState<ScriptPropState['cues']>({});
  const [keys, setKeys] = React.useState<ScriptPropState['keys']>({});
  const [stage, setStage] = React.useState<readonly StagePropPlanItem[]>([]);
  const stageRef = React.useRef<readonly StagePropPlanItem[]>([]);

  const apply = React.useCallback((cue: PropCue, cast: ScriptCast) => {
    const plan = planPropCue(cue, cast, stageRef.current);
    if (plan.stage !== stageRef.current) {
      stageRef.current = plan.stage;
      setStage(plan.stage);
    }
    if (plan.ops.length === 0) return;
    setCues((prev) => {
      const next = { ...prev };
      for (const op of plan.ops) next[op.slot] = op.cue;
      return next;
    });
    setKeys((prev) => {
      const next = { ...prev };
      for (const op of plan.ops) next[op.slot] = (prev[op.slot] ?? 0) + 1;
      return next;
    });
  }, []);

  const reset = React.useCallback(() => {
    stageRef.current = [];
    setStage([]);
    setCues({});
    setKeys({});
  }, []);

  return { cues, keys, stage, apply, reset };
}
