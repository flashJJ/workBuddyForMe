'use client';

import * as React from 'react';
import {
  PetRoamingMotionTracker, type PetRoamingMotionEvent, type PetRoamingMotionState,
} from '@wbfm/shared/pet';
import { getPetBridge } from '../../pet-bridge';

interface RoamingControllerLike {
  setRoamingMotion?: (state: PetRoamingMotionState | null) => void;
}

/**
 * v7.8 Task 5：订阅主进程漫游移动事件并逐帧送入 VrmController。
 * 使用 ref + rAF 读取，不用 React state 驱动骨骼；订阅缺失/卸载/换模型时归 null。
 */
export function usePetRoamingMotion(
  controllerRef: { readonly current: unknown },
  modelId: string,
): void {
  const trackerRef = React.useRef<PetRoamingMotionTracker | null>(null);
  if (!trackerRef.current) trackerRef.current = new PetRoamingMotionTracker();
  React.useEffect(() => {
    const tracker = trackerRef.current!;
    tracker.reset();
    const bridge = getPetBridge();
    const unsubscribe = bridge?.onRoamingMotion?.((event: PetRoamingMotionEvent) => {
      tracker.apply(event, performance.now());
    });
    let raf = 0;
    const sync = () => {
      const state = tracker.read(performance.now());
      const controller = controllerRef.current as RoamingControllerLike | null;
      controller?.setRoamingMotion?.(state);
      raf = requestAnimationFrame(sync);
    };
    raf = requestAnimationFrame(sync);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      unsubscribe?.();
      const controller = controllerRef.current as RoamingControllerLike | null;
      controller?.setRoamingMotion?.(null);
    };
  }, [controllerRef, modelId]);
}
