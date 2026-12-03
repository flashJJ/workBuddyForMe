'use client';

import * as React from 'react';
import type { StageSlot } from '@wbfm/shared/schemas';
import type { StageSceneCue } from '../script-prop';

/**
 * v6.10：舞台场景组 cue 状态（按席位每个槽只保留最近一条）。
 *
 * 用递增 key 触发 StageActor 执行；clear 会给所有出过场的席位发 null，
 * 保证收场/换场时家具真的收掉，而不是等下一次 cue。
 */
export function useStageSceneCues(): {
  cues: Partial<Record<StageSlot, StageSceneCue>>;
  show: (slot: StageSlot, scene: string) => void;
  hide: (slot: StageSlot) => void;
  clear: () => void;
} {
  const [cues, setCues] = React.useState<Partial<Record<StageSlot, StageSceneCue>>>({});
  const keyRef = React.useRef(0);

  const emit = React.useCallback((slot: StageSlot, scene: string | null) => {
    keyRef.current += 1;
    const key = keyRef.current;
    setCues((prev) => ({ ...prev, [slot]: { scene, key } }));
  }, []);
  const show = React.useCallback((slot: StageSlot, scene: string) => emit(slot, scene), [emit]);
  const hide = React.useCallback((slot: StageSlot) => emit(slot, null), [emit]);
  const clear = React.useCallback(() => {
    keyRef.current += 1;
    const key = keyRef.current;
    setCues((prev) => {
      const next: Partial<Record<StageSlot, StageSceneCue>> = {};
      for (const slot of Object.keys(prev) as StageSlot[]) next[slot] = { scene: null, key };
      return next;
    });
  }, []);

  return { cues, show, hide, clear };
}
