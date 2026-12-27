'use client';

import * as React from 'react';
import type { ObservationDesktopStatus, ObservationSceneEvent } from '@wbfm/shared/observation';
import type { ObservationSceneSummary } from '@wbfm/shared/schemas';
import { observationSceneStore } from './observation-scene-store';
import { createObservationResponder, type ObservationResponderGates } from './observation-responder';

/** v7.67 M3：订阅桌面主进程运行态（观察中/暂停/权限/审计）与停止在途观察 */
export function useObservationBridgeStatus(): {
  status: ObservationDesktopStatus | null;
  stop: () => void;
} {
  const [status, setStatus] = React.useState<ObservationDesktopStatus | null>(null);
  React.useEffect(() => {
    const bridge = typeof window === 'undefined' ? undefined : window.wbfm?.observation;
    if (!bridge) return;
    let alive = true;
    void bridge.getStatus()
      .then((next) => { if (alive) setStatus(next); })
      .catch(() => { /* 忽略：旧壳无观察桥 */ });
    const off = bridge.onStatus((next) => setStatus(next));
    return () => { alive = false; off(); };
  }, []);
  const stop = React.useCallback(() => {
    const bridge = typeof window === 'undefined' ? undefined : window.wbfm?.observation;
    if (!bridge) return;
    void bridge.stop().catch(() => { /* 忽略：窗口关闭途中主进程已回收 */ });
  }, []);
  return { status, stop };
}

/**
 * v7.67 M3/M4：接收主进程场景事件 → 写入短 TTL store → 门控后触发深度回应表现。
 * 同一指纹冷却期不重复刷屏；显式单次请求绕过冷却但仍受让位门控；暂停/卸载清理 store 与冷却状态。
 */
export function useObservationSceneResponder(input: {
  onSurfaced: (scene: ObservationSceneSummary, trigger: 'scheduled' | 'user_once') => void;
  /** v7.67 M5：场景失效（清除/暂停/敏感/不可用）回调，供舞台清理提案/高亮 */
  onCleared?: () => void;
  gates: ObservationResponderGates;
  paused: boolean;
}): void {
  const responderRef = React.useRef(createObservationResponder());
  const gatesRef = React.useRef(input.gates);
  gatesRef.current = input.gates;
  const pausedRef = React.useRef(input.paused);
  pausedRef.current = input.paused;
  const onSurfacedRef = React.useRef(input.onSurfaced);
  onSurfacedRef.current = input.onSurfaced;
  const onClearedRef = React.useRef(input.onCleared);
  onClearedRef.current = input.onCleared;

  React.useEffect(() => {
    if (!input.paused) return;
    observationSceneStore.clear();
    responderRef.current.clear();
    onClearedRef.current?.();
  }, [input.paused]);

  React.useEffect(() => {
    const bridge = typeof window === 'undefined' ? undefined : window.wbfm?.observation;
    if (!bridge?.onScene) return;
    const off = bridge.onScene((event: ObservationSceneEvent) => {
      const scene = event?.scene ?? null;
      if (!scene || scene.sensitive) {
        observationSceneStore.clear();
        responderRef.current.clear();
        onClearedRef.current?.();
        return;
      }
      observationSceneStore.set(scene);
      if (pausedRef.current) return;
      const trigger = event.trigger === 'user_once' ? 'user_once' : 'scheduled';
      const surfaced = responderRef.current.consider(scene, Date.now(), gatesRef.current, trigger);
      if (surfaced) onSurfacedRef.current(surfaced, trigger);
    });
    return () => {
      off();
      observationSceneStore.clear();
      responderRef.current.clear();
    };
  }, []);
}
