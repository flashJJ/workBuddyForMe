'use client';

import * as React from 'react';
import type { StagePropPlanItem } from './script-prop-plan';

/** VRM 控制器最小同步面（避免 stage 域依赖 avatar 内部实现） */
interface StagePropSyncTarget {
  syncStageProps?: (placements: readonly StagePropPlanItem[]) => void;
}

/**
 * v6.2 M3：把舞台共享道具计划下发给渲染席位。
 *
 * 模型异步就绪：未拿到控制器时小步重试；`placements === undefined`
 * 表示当前席位不负责渲染共享道具（不抢占、不清场）。
 */
export function useSharedStageProps(args: {
  enabled: boolean;
  placements: readonly StagePropPlanItem[] | undefined;
  getController: () => unknown;
}): void {
  const { enabled, placements } = args;
  const getControllerRef = React.useRef(args.getController);
  getControllerRef.current = args.getController;

  React.useEffect(() => {
    if (!enabled || placements === undefined) return;
    let cancelled = false;
    let attempts = 0;
    const apply = (): boolean => {
      const controller = getControllerRef.current() as StagePropSyncTarget | null;
      if (!controller?.syncStageProps) return false;
      controller.syncStageProps(placements);
      return true;
    };
    if (apply()) return;
    const timer = window.setInterval(() => {
      attempts += 1;
      if (cancelled || apply() || attempts >= 40) window.clearInterval(timer);
    }, 250);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [enabled, placements]);
}
