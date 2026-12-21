'use client';

import * as React from 'react';
import { useI18nOptional } from '@/lib/i18n/i18n-context';
import {
  INDICATOR_COPY,
  deriveIndicatorSessionKey,
  evaluateIndicatorGate,
  normalizeIndicatorCandidates,
  readIndicatorExpiresAt,
  readIndicatorTarget,
  resolveIndicatorCopy,
  resolveTargetIndicatorView,
  type IndicatorInvalidationReason,
  type TargetIndicatorActionPayload,
  type TargetIndicatorController,
  type TargetIndicatorView,
  type UseTargetIndicatorOptions,
} from './indicator-contract';
import {
  projectIndicatorGeometry,
  resolveIndicatorLabelPlacement,
  resolveIndicatorPromptPlacement,
} from './indicator-geometry';
import { useIndicatorSpatialContext } from './use-indicator-spatial-context';

/**
 * v7.9 Task 6：指示会话 hook。
 * 绑定同一 approach session/generation 的高亮、确认/重选/取消、TTL 定时器与清理；
 * 旧 generation/session 的 Promise 与回调不驱动新 UI。
 */
export function useTargetIndicator(options: UseTargetIndicatorOptions): TargetIndicatorController {
  const optionsRef = React.useRef(options);
  optionsRef.current = options;
  const readNow = React.useCallback(() => {
    const clock = optionsRef.current.now;
    return clock ? clock() : Date.now();
  }, []);

  const snapshot = options.snapshot;
  const generation = options.generation;
  const sessionKey = deriveIndicatorSessionKey(snapshot, generation);
  const usesBridgeContext = options.spatialContext === undefined;
  const bridgeContext = useIndicatorSpatialContext(sessionKey !== null, usesBridgeContext);
  const spatialContext = usesBridgeContext ? bridgeContext : options.spatialContext ?? null;

  const [selection, setSelection] = React.useState<{ sessionKey: string; candidateId: string } | null>(null);
  const [confirmedKey, setConfirmedKey] = React.useState<string | null>(null);
  const [dismissedKey, setDismissedKey] = React.useState<string | null>(null);

  const gate = evaluateIndicatorGate({ origin: options.origin ?? 'background', ...(options.gate ?? {}) });
  const now = readNow();
  const i18n = useI18nOptional();
  const copy = React.useMemo(
    () => (i18n ? resolveIndicatorCopy(i18n.t) : INDICATOR_COPY),
    [i18n],
  );
  const candidates = normalizeIndicatorCandidates(options.candidates);
  const selectedCandidateId = selection && selection.sessionKey === sessionKey &&
    candidates.some((candidate) => candidate.candidateId === selection.candidateId)
    ? selection.candidateId
    : null;
  const view = resolveTargetIndicatorView({
    snapshot,
    generation,
    now,
    gate,
    candidates,
    selectedCandidateId,
    confirmedSessionKey: confirmedKey,
    dismissedSessionKey: dismissedKey,
    copy,
  });
  const viewport = options.viewport ?? (typeof window !== 'undefined'
    ? { width: window.innerWidth, height: window.innerHeight }
    : { width: 0, height: 0 });
  const geometry = view
    ? projectIndicatorGeometry({ rect: view.rect, viewport, context: spatialContext })
    : null;
  const promptPlacement = view && view.promptVisible
    ? resolveIndicatorPromptPlacement({
        viewport,
        avoid: geometry?.frame ?? null,
        candidateCount: view.candidates.length,
      })
    : null;
  const labelAnchor = geometry?.marker ?? (geometry?.frame
    ? { x: geometry.frame.x + geometry.frame.width / 2, y: geometry.frame.y + geometry.frame.height }
    : null);
  const labelPlacement = view
    ? resolveIndicatorLabelPlacement({
        anchor: labelAnchor,
        viewport,
        rows: view.confirmed ? 2 : 1,
      })
    : null;

  const stateRef = React.useRef({ sessionKey, generation, view, selectedCandidateId });
  stateRef.current = { sessionKey, generation, view, selectedCandidateId };
  const mountedRef = React.useRef(false);
  const actionEpochRef = React.useRef(0);
  const cancelHandledRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      actionEpochRef.current += 1;
    };
  }, []);

  // 会话/代际切换即令旧 Promise 失效。
  React.useEffect(() => {
    actionEpochRef.current += 1;
  }, [sessionKey]);

  const runAction = React.useCallback((
    action: ((payload: TargetIndicatorActionPayload) => void | PromiseLike<unknown>) | undefined,
    payload: TargetIndicatorActionPayload,
    onResolved: () => void,
    requireActiveView: boolean,
  ) => {
    const epoch = actionEpochRef.current;
    const settle = () => {
      if (!mountedRef.current || epoch !== actionEpochRef.current) return;
      const current = stateRef.current;
      if (current.sessionKey !== payload.sessionKey || current.generation !== payload.generation) return;
      if (requireActiveView && current.view === null) return;
      onResolved();
    };
    if (!action) {
      settle();
      return;
    }
    let result: void | PromiseLike<unknown>;
    try {
      result = action(payload);
    } catch {
      return;
    }
    if (!result || typeof (result as PromiseLike<unknown>).then !== 'function') {
      settle();
      return;
    }
    void Promise.resolve(result).then(settle, () => undefined);
  }, []);

  const buildPayload = React.useCallback((
    currentView: TargetIndicatorView,
    candidateId: string | null,
  ): TargetIndicatorActionPayload => {
    const selected = candidateId
      ? currentView.candidates.find((candidate) => candidate.candidateId === candidateId) ?? null
      : null;
    return {
      sessionKey: currentView.sessionKey,
      generation: currentView.generation,
      targetId: selected ? selected.target.targetId : currentView.targetId,
      observationGeneration: selected
        ? selected.target.observationGeneration
        : currentView.observationGeneration,
      candidateId: selected ? selected.candidateId : null,
    };
  }, []);

  const selectCandidate = React.useCallback((candidateId: string): boolean => {
    const current = stateRef.current;
    if (!current.view || !current.sessionKey) return false;
    if (!current.view.candidates.some((candidate) => candidate.candidateId === candidateId)) return false;
    setSelection({ sessionKey: current.sessionKey, candidateId });
    return true;
  }, []);

  const confirm = React.useCallback((): boolean => {
    const current = stateRef.current;
    const currentView = current.view;
    if (!currentView || currentView.confirmed || currentView.confirmDisabled) return false;
    // 多义候选必须由用户显式选择，绝不自动选第一个；候选不可用时禁止确认。
    if (currentView.requiresSelection && !current.selectedCandidateId) return false;
    const payload = buildPayload(currentView, current.selectedCandidateId);
    actionEpochRef.current += 1;
    runAction(optionsRef.current.actions?.onConfirm, payload, () => {
      if (stateRef.current.sessionKey !== payload.sessionKey) return;
      setConfirmedKey(payload.sessionKey);
    }, true);
    return true;
  }, [buildPayload, runAction]);

  const reselect = React.useCallback((): boolean => {
    const current = stateRef.current;
    if (!current.view) return false;
    const payload = buildPayload(current.view, null);
    actionEpochRef.current += 1;
    setSelection(null);
    setConfirmedKey(null);
    runAction(optionsRef.current.actions?.onReselect, payload, () => undefined, false);
    return true;
  }, [buildPayload, runAction]);

  const cancelWith = React.useCallback((reason: string) => {
    const current = stateRef.current;
    if (!current.sessionKey) return;
    if (cancelHandledRef.current === current.sessionKey) return;
    cancelHandledRef.current = current.sessionKey;
    actionEpochRef.current += 1;
    setSelection(null);
    setConfirmedKey(null);
    setDismissedKey(current.sessionKey);
    const action = optionsRef.current.actions?.onCancel;
    if (!action) return;
    const target = readIndicatorTarget(optionsRef.current.snapshot);
    const payload = {
      sessionKey: current.sessionKey,
      generation: current.generation,
      targetId: target?.targetId ?? current.view?.targetId ?? null,
      observationGeneration: target?.observationGeneration ?? current.view?.observationGeneration ?? null,
      candidateId: null,
      reason,
    };
    try {
      const result = action(payload);
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
        void Promise.resolve(result).catch(() => { /* 上层停止通知失败不影响本地高亮清理 */ });
      }
    } catch {
      /* 回调异常不影响本地高亮清理。 */
    }
  }, []);

  // TTL 定时器：过期即清理本地 UI 并通知上层停止当前 approach 会话；卸载/取消/会话切换清定时器。
  const expiresAt = readIndicatorExpiresAt(snapshot);
  const cancelled = sessionKey !== null &&
    (dismissedKey === sessionKey || cancelHandledRef.current === sessionKey);
  React.useEffect(() => {
    if (!sessionKey || expiresAt === null || cancelled) return;
    const fire = () => {
      if (!mountedRef.current) return;
      if (stateRef.current.sessionKey !== sessionKey) return;
      cancelWith('expired');
    };
    const remaining = expiresAt - readNow();
    if (remaining <= 0) {
      fire();
      return;
    }
    const timer = setTimeout(fire, remaining);
    return () => clearTimeout(timer);
  }, [sessionKey, expiresAt, cancelled, readNow, cancelWith]);

  // 用户点击 pet 窗口内别处（非确认控件）即取消指示；桌面其他应用点击无事件源，边界见交接。
  const viewActive = view !== null;
  React.useEffect(() => {
    if (!viewActive || options.cancelOnOutsidePointer === false) return;
    if (typeof window === 'undefined') return;
    const onPointerDown = (event: Event) => {
      const target = event.target;
      if (target instanceof Element && target.closest('[data-pet-indicator-interactive="true"]')) return;
      cancelWith('user-clicked-elsewhere');
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  }, [viewActive, options.cancelOnOutsidePointer, cancelWith]);

  const cancel = React.useCallback((reason = 'user-cancelled') => {
    cancelWith(typeof reason === 'string' && reason.trim() ? reason.trim() : 'user-cancelled');
  }, [cancelWith]);
  const invalidate = React.useCallback((reason: IndicatorInvalidationReason) => {
    cancelWith(reason);
  }, [cancelWith]);

  return {
    view,
    geometry,
    promptPlacement,
    labelPlacement,
    selectedCandidateId: view ? view.selectedCandidateId : null,
    selectCandidate,
    confirm,
    reselect,
    cancel,
    invalidate,
  };
}
