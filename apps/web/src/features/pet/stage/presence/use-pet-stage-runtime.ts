'use client';

import * as React from 'react';
import type { PetWorkBase } from '@wbfm/shared';
import type { PetPresenceState } from '@wbfm/shared/pet';
import { getPetBridge } from '../../pet-bridge';
import { performanceSession } from '@/features/stage/session';
import { usePetPresence } from './use-pet-presence';

export interface PetStageRuntime {
  presenceState: PetPresenceState;
  /** v5.7：连续输入中（驱动行为切换与 data-typing） */
  typing: boolean;
  quiet: boolean;
  /** 首次摸头只上报一次；主进程落 pet-first-run.json */
  reportFirstTouch: () => void;
}

/** v5.6：把在场/首次互动从 PetStage 编排中抽出，减少舞台组件体积 */
export function usePetStageRuntime(options: {
  workState: PetWorkBase;
  canPlay: boolean;
  quiet: boolean;
  isScriptPlaying?: () => boolean;
  controllerRef: React.RefObject<unknown>;
}): PetStageRuntime {
  const playBehavior = React.useCallback(
    (id: string) => {
      const controller = options.controllerRef.current as {
        playBehavior?: (behavior: string) => boolean;
      } | null;
      controller?.playBehavior?.(id);
      // v6.13 M0：presence 行为切换只上报会话（观测），不改变执行
      performanceSession.submitBehavior('presence', id);
    },
    [options.controllerRef],
  );
  // v6.9.2：场景组由道具层按当前行为绑定（behavior.work-focus → scene.desk-work），
  // presence 不再自己记账挂载，避免换模型/打断后「行为还在、桌子丢了」。
  const presence = usePetPresence({
    workState: options.workState,
    canPlay: options.canPlay,
    isScriptPlaying: options.isScriptPlaying,
    playBehavior,
  });
  const fired = React.useRef(false);
  const reportFirstTouch = React.useCallback(() => {
    if (fired.current) return;
    fired.current = true;
    getPetBridge()?.reportFirstInteraction('touch');
  }, []);
  return {
    presenceState: presence.state,
    typing: presence.typing,
    quiet: options.quiet,
    reportFirstTouch,
  };
}
