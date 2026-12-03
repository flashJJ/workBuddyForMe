'use client';

import * as React from 'react';
import { scenePlacements, type StagePropPlacement } from '@/features/avatar';
import type { StageSceneCue } from '../script/script-prop';

/**
 * v6.10：舞台单席接收剧本 scene cue。
 *
 * 只在 key 变化时执行；scene=null 表示收起自己那一槽（其他 owner 不受影响）。
 */
export function useActorSceneCue(args: {
  enabled: boolean;
  cue: StageSceneCue | null | undefined;
  getController: () => unknown;
}): void {
  const getRef = React.useRef(args.getController);
  getRef.current = args.getController;
  const key = args.cue?.key;

  React.useEffect(() => {
    if (!args.enabled || !args.cue) return;
    const controller = getRef.current() as {
      syncStageScene?: (owner: string, placements: readonly StagePropPlacement[] | null) => void;
    } | null;
    const placements = args.cue.scene ? scenePlacements(args.cue.scene, 'stage') : null;
    controller?.syncStageScene?.('script', placements ?? null);
    // 只在触发序号变化时执行；cue 对象每次渲染重建
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [args.enabled, key]);
}
