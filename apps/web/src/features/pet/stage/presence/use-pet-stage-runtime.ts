'use client';

import * as React from 'react';
import type { PetWorkBase } from '@wbfm/shared';
import type { PetPresenceState } from '@wbfm/shared/pet';
import { scenePlacements, type StagePropPlacement } from '@/features/avatar';
import { getPetBridge } from '../../pet-bridge';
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
    },
    [options.controllerRef],
  );
  // v6.8：场景组走场景通道；v6.9.1 起按占用者分槽（presence），
  // 剧本 cue 收起自己的场景组时不会把工作态的桌子一起删掉。
  const showScene = React.useCallback(
    (id: string) => {
      const controller = options.controllerRef.current as {
        syncStageScene?: (owner: string, placements: readonly StagePropPlacement[] | null) => void;
      } | null;
      const placements = scenePlacements(id, 'pet');
      if (placements) controller?.syncStageScene?.('presence', placements);
    },
    [options.controllerRef],
  );
  const hideScene = React.useCallback(() => {
    const controller = options.controllerRef.current as {
      syncStageScene?: (owner: string, placements: readonly StagePropPlacement[] | null) => void;
    } | null;
    controller?.syncStageScene?.('presence', null);
  }, [options.controllerRef]);
  const presence = usePetPresence({
    workState: options.workState,
    canPlay: options.canPlay,
    isScriptPlaying: options.isScriptPlaying,
    playBehavior,
    showScene,
    hideScene,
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
