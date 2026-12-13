'use client';

import * as React from 'react';
import type { StagePropCue } from '../script/script-prop';
import { applyStagePropCue, type StagePropCueController } from './stage-prop-cue';

/**
 * 道具 cue 的异步就绪重试：控制器或座椅资产尚未就绪时，每 200ms 再试。
 * 触发只看 cueKey；cue 对象每次渲染都会重建，不能进入依赖。
 */
export function useStagePropCue(args: {
  enabled: boolean;
  cue: StagePropCue | null | undefined;
  cueKey?: number;
  getController: () => unknown;
}): void {
  const getControllerRef = React.useRef(args.getController);
  getControllerRef.current = args.getController;
  const { enabled, cue, cueKey } = args;

  React.useEffect(() => {
    if (!enabled || !cue || cueKey === undefined) return;
    let cancelled = false;
    let attempts = 0;
    const apply = (): boolean => {
      const controller = getControllerRef.current() as StagePropCueController | null;
      return controller ? applyStagePropCue(controller, cue) : false;
    };
    if (apply()) return;
    const timer = window.setInterval(() => {
      attempts += 1;
      if (cancelled || apply() || attempts >= 20) window.clearInterval(timer);
    }, 200);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // cue 在 key 变化的那次渲染固化，后续对象重建不重放
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, cueKey]);
}
