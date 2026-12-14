'use client';

import * as React from 'react';
import type { WbfmPetBridge } from '@wbfm/shared/pet';

export type PetDragEndPhase = 'end' | 'cancel';

/** 只有真正越过阈值的拖拽才建立 active；所有收尾路径共享一次性 end/cancel。 */
export function usePetDragLifecycle(options: {
  bridge: WbfmPetBridge | null;
  onBegin?: () => void;
  onEnd?: (phase: PetDragEndPhase) => void;
}) {
  const activeRef = React.useRef(false);
  const begin = React.useCallback(() => {
    if (activeRef.current) return;
    activeRef.current = true;
    options.onBegin?.();
  }, [options.onBegin]);
  const finishRef = React.useRef<(phase: PetDragEndPhase) => boolean>(() => false);
  const finish = React.useCallback((phase: PetDragEndPhase) => {
    if (!activeRef.current) return false;
    activeRef.current = false;
    options.bridge?.dragEnd();
    options.onEnd?.(phase);
    return true;
  }, [options.bridge, options.onEnd]);
  finishRef.current = finish;
  React.useEffect(() => () => { finishRef.current('cancel'); }, []);
  return { activeRef, begin, finish };
}
