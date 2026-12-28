'use client';

import * as React from 'react';
import type { ObservationDesktopStatus, ObservationSceneEvent } from '@wbfm/shared/observation';
import type { ObservationSceneSummary } from '@wbfm/shared/schemas';
import { observationSceneStore } from './observation-scene-store';
import {
  createObservationResponder,
  observationGatesSignature,
  resolveObservationHardGate,
  type ObservationResponderGates,
  type ObservationSurfaced,
} from './observation-responder';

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
 * v7.68 M1：接收主进程场景事件 → 写入短 TTL store → 入优先级队列并择机 drain 展示。
 * - 硬门禁清空队列且不补播；软门禁/槽忙暂缓，解除后继续按优先级出队；
 * - 定时器只用于过期清理/冷却到期（不每帧轮询）；暂停/清除/卸载清空队列与冷却账本。
 */
export function useObservationSceneResponder(input: {
  onSurfaced: (scene: ObservationSceneSummary, trigger: 'scheduled' | 'user_once') => void;
  /** v7.67 M5：场景失效（清除/暂停/敏感/硬门禁清队）回调，供舞台清理提案/高亮/气泡 */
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
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevSlotBusyRef = React.useRef(Boolean(input.gates.slotBusy));
  const gateSignature = observationGatesSignature(input.gates);

  const clearTimer = React.useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const emit = React.useCallback((outcome: ObservationSurfaced | null) => {
    if (outcome) onSurfacedRef.current(outcome.scene, outcome.trigger);
  }, []);

  const armTimer = React.useCallback(() => {
    clearTimer();
    if (pausedRef.current) return;
    const now = Date.now();
    const wake = responderRef.current.nextWakeAt(now, gatesRef.current);
    if (wake === null) return;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (pausedRef.current) return;
      emit(responderRef.current.drain(Date.now(), gatesRef.current));
      armTimer();
    }, Math.max(0, wake - now));
  }, [clearTimer, emit]);

  React.useEffect(() => {
    if (!input.paused) return;
    clearTimer();
    observationSceneStore.clear();
    responderRef.current.clear();
    onClearedRef.current?.();
  }, [input.paused, clearTimer]);

  React.useEffect(() => {
    if (pausedRef.current) return;
    const gates = gatesRef.current;
    const slotBusy = Boolean(gates.slotBusy);
    if (resolveObservationHardGate(gates)) {
      prevSlotBusyRef.current = slotBusy;
      clearTimer();
      observationSceneStore.clear();
      if (responderRef.current.clearQueue(Date.now())) onClearedRef.current?.();
      return;
    }
    if (prevSlotBusyRef.current && !slotBusy) responderRef.current.releaseSlot();
    prevSlotBusyRef.current = slotBusy;
    emit(responderRef.current.drain(Date.now(), gates));
    armTimer();
  }, [gateSignature, input.paused, clearTimer, emit, armTimer]);

  React.useEffect(() => {
    const bridge = typeof window === 'undefined' ? undefined : window.wbfm?.observation;
    if (!bridge?.onScene) return;
    const responder = responderRef.current;
    const off = bridge.onScene((event: ObservationSceneEvent) => {
      const scene = event?.scene ?? null;
      if (!scene || event.trigger === 'cleared' || scene.sensitive) {
        observationSceneStore.clear();
        responder.clear();
        clearTimer();
        onClearedRef.current?.();
        return;
      }
      const trigger = event.trigger === 'user_once' ? 'user_once' : 'scheduled';
      // 暂停/硬门禁期间即使收到迟到事件也不写入短 TTL store，避免引用已屏蔽内容
      if (pausedRef.current || resolveObservationHardGate(gatesRef.current)) {
        observationSceneStore.clear();
        return;
      }
      observationSceneStore.set(scene);
      emit(responder.consider(scene, Date.now(), gatesRef.current, trigger));
      armTimer();
    });
    return () => {
      off();
      clearTimer();
      observationSceneStore.clear();
      responder.clear();
    };
  }, [armTimer, clearTimer, emit]);
}
