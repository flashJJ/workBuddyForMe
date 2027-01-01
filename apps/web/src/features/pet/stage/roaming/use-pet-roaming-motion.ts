'use client';

import * as React from 'react';
import {
  PetRoamingMotionTracker, type PetRoamingMotionEvent, type PetRoamingMotionState,
} from '@wbfm/shared/pet';
import { getPetBridge } from '../../pet-bridge';

interface RoamingControllerLike {
  setRoamingMotion?: (state: PetRoamingMotionState | null) => void;
  roamingDebug?: { blocked?: boolean };
}

/**
 * v7.8 Task 5：订阅主进程漫游移动事件并逐帧送入 VrmController。
 * 使用 ref + rAF 读取，不用 React state 驱动骨骼；订阅缺失/卸载/换模型时归 null。
 */
export function usePetRoamingMotion(
  controllerRef: { readonly current: unknown },
  modelId: string,
  ready = true,
): void {
  const trackerRef = React.useRef<PetRoamingMotionTracker | null>(null);
  if (!trackerRef.current) trackerRef.current = new PetRoamingMotionTracker();
  const readyRef = React.useRef(ready);
  readyRef.current = ready;
  React.useEffect(() => {
    const tracker = trackerRef.current!;
    tracker.reset();
    const bridge = getPetBridge();
    const unsubscribe = bridge?.onRoamingMotion?.((event: PetRoamingMotionEvent) => {
      tracker.apply(event, performance.now());
    });
    let raf = 0;
    let reportedBlocked: boolean | null = null;
    let lastController: RoamingControllerLike | null = null;
    const sync = () => {
      const controller = controllerRef.current as RoamingControllerLike | null;
      lastController = controller;
      if (!readyRef.current) {
        // 页面/模型未加载完：不驱动步态，等待 ready=true 后再恢复
        controller?.setRoamingMotion?.(null);
      } else {
        controller?.setRoamingMotion?.(tracker.read(performance.now()));
        const blocked = Boolean(controller?.roamingDebug?.blocked);
        if (blocked !== reportedBlocked) {
          reportedBlocked = blocked;
          bridge?.reportRoamingBlocked?.(blocked);
        }
      }
      raf = requestAnimationFrame(sync);
    };
    raf = requestAnimationFrame(sync);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      unsubscribe?.();
      if (reportedBlocked === true) bridge?.reportRoamingBlocked?.(false);
      bridge?.reportRoamingReady?.(false);
      // 用本 effect 实际驱动过的最后一个控制器清理（cleanup 时不再读 ref.current）
      lastController?.setRoamingMotion?.(null);
    };
  }, [controllerRef, modelId]);
  React.useEffect(() => {
    getPetBridge()?.reportRoamingReady?.(ready);
  }, [ready]);
}
