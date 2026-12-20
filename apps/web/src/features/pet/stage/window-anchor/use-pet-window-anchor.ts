'use client';

import * as React from 'react';
import {
  PetWindowAnchorStateTracker,
  type PetWindowAnchorStateEvent,
} from '@wbfm/shared/pet';
import { mapWindowAnchorToEdgePose, type WindowEdgeSeatPose } from '@/features/avatar';
import { getPetBridge } from '../../pet-bridge';

interface WindowEdgeControllerLike {
  setWindowEdgeAnchor?: (pose: WindowEdgeSeatPose | null) => void;
}

function poseKey(pose: WindowEdgeSeatPose | null): string | null {
  if (!pose) return null;
  return `${pose.kind}:${pose.edge}:${pose.anchorGeneration}:${pose.petWindowGeneration}:${pose.contact.toleranceDip}`;
}

/**
 * v7.11 Task 4：订阅主进程窗口边缘锚点状态并送入 VrmController（经 rAF 读取，不逐帧写 React state）。
 * - 经共享 PetWindowAnchorStateTracker 幂等归约：旧 anchorGeneration/旧 movement/乱序迟到事件不会覆盖；
 * - 非 attached（transitioning/paused/detached/idle）或超时归 idle 时清空姿态，交还淡出站立；
 * - modelId 切换/卸载立即清空旧姿态并重置 tracker；ready=false 期间丢弃旧状态，避免旧模型坐姿套到新模型。
 */
export function usePetWindowAnchor(
  controllerRef: { readonly current: unknown },
  modelId: string,
  ready = true,
): void {
  const trackerRef = React.useRef<PetWindowAnchorStateTracker | null>(null);
  if (!trackerRef.current) trackerRef.current = new PetWindowAnchorStateTracker();
  const readyRef = React.useRef(ready);
  readyRef.current = ready;
  React.useEffect(() => {
    const tracker = trackerRef.current!;
    tracker.reset();
    const bridge = getPetBridge();
    const unsubscribe = bridge?.onWindowAnchorState?.((event: PetWindowAnchorStateEvent) => {
      tracker.apply(event, performance.now());
    });
    let raf = 0;
    let applied = false;
    let appliedKey: string | null = null;
    let appliedController: WindowEdgeControllerLike | null = null;
    const sync = () => {
      const controller = controllerRef.current as WindowEdgeControllerLike | null;
      if (!readyRef.current) {
        tracker.reset();
        if (applied) {
          applied = false;
          appliedKey = null;
          appliedController?.setWindowEdgeAnchor?.(null);
          appliedController = null;
        }
      } else if (controller?.setWindowEdgeAnchor) {
        const pose = mapWindowAnchorToEdgePose(tracker.read(performance.now()));
        const key = poseKey(pose);
        if (!applied || key !== appliedKey || appliedController !== controller) {
          applied = true;
          appliedKey = key;
          appliedController = controller;
          controller.setWindowEdgeAnchor(pose);
        }
      }
      raf = requestAnimationFrame(sync);
    };
    raf = requestAnimationFrame(sync);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      unsubscribe?.();
      tracker.reset();
      if (applied) appliedController?.setWindowEdgeAnchor?.(null);
    };
  }, [controllerRef, modelId]);
}
