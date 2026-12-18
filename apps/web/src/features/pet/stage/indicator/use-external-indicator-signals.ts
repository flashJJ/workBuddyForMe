'use client';

import * as React from 'react';
import { getPetBridge } from '../../pet-bridge';
import {
  normalizeExternalGateSignals,
  resolveExternalIndicatorSignal,
  type IndicatorExternalGateSignals,
  type IndicatorExternalInvalidationReason,
} from './external-indicator-signals';

export interface UseExternalIndicatorSignalsOptions {
  /** 当前 active approach session 键（deriveIndicatorSessionKey）；null 表示无活跃会话。 */
  sessionKey: string | null;
  /** 外部失效回调，通常直接接 useTargetIndicator().invalidate；当前会话仅触发一次。 */
  onInvalidate?: (reason: IndicatorExternalInvalidationReason) => void;
  /** 可选只读外部门控（meeting/game）；严格布尔校验，非法值不生效。 */
  gateSignals?: unknown;
  /** 可选只读信号订阅；卸载或 session 切换时取消订阅并屏蔽迟到回调。 */
  subscribe?: (emit: (raw: unknown) => void) => (() => void) | void;
}

export interface ExternalIndicatorSignalController {
  gateSignals: IndicatorExternalGateSignals;
  /** 注入外部只读信号；返回 true 表示被当前 active session 接受。 */
  ingest: (raw: unknown) => boolean;
}

interface IngestedGateState extends IndicatorExternalGateSignals {
  sessionKey: string | null;
}

/** 未显式注入 subscribe 时默认订阅 preload 暴露的只读外部信号；非桌面/旧桥为 no-op。 */
function subscribeViaBridge(emit: (raw: unknown) => void): (() => void) | void {
  const bridge = getPetBridge();
  const onSignal = bridge?.onApproachExternalSignal;
  if (!bridge || typeof onSignal !== 'function') return;
  try {
    return onSignal.call(bridge, emit);
  } catch {
    return;
  }
}

/**
 * v7.9 Task 6：外部只读信号适配 hook。
 * 仅对当前 active approach session 生效；旧 session/非法/重复/迟到/卸载后信号不影响新会话。
 * 门控只做加法（meeting/game 只能新增阻断），不会让 background 建议绕过既有 gate。
 */
export function useExternalIndicatorSignals(
  options: UseExternalIndicatorSignalsOptions,
): ExternalIndicatorSignalController {
  const sessionKey = typeof options.sessionKey === 'string' && options.sessionKey
    ? options.sessionKey
    : null;
  const optionsRef = React.useRef(options);
  optionsRef.current = options;
  const sessionKeyRef = React.useRef(sessionKey);
  sessionKeyRef.current = sessionKey;
  const mountedRef = React.useRef(false);
  const epochRef = React.useRef(0);
  const invalidatedRef = React.useRef<string | null>(null);
  const [ingested, setIngested] = React.useState<IngestedGateState>({
    sessionKey,
    meeting: false,
    game: false,
  });

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      epochRef.current += 1;
    };
  }, []);

  // 会话切换：清空旧会话注入的门控状态与失效去重，旧 session 信号不再生效。
  React.useEffect(() => {
    invalidatedRef.current = null;
    setIngested((current) => (
      current.sessionKey === sessionKey && !current.meeting && !current.game
        ? current
        : { sessionKey, meeting: false, game: false }
    ));
  }, [sessionKey]);

  const ingest = React.useCallback((raw: unknown): boolean => {
    if (!mountedRef.current) return false;
    const activeSessionKey = sessionKeyRef.current;
    if (!activeSessionKey) return false;
    const effect = resolveExternalIndicatorSignal(raw, activeSessionKey);
    if (!effect) return false;
    if (effect.invalidate) {
      if (invalidatedRef.current === activeSessionKey) return false;
      invalidatedRef.current = activeSessionKey;
      optionsRef.current.onInvalidate?.(effect.invalidate);
      return true;
    }
    const gate = effect.gate;
    if (!gate) return false;
    setIngested((current) => {
      const base = current.sessionKey === activeSessionKey
        ? current
        : { sessionKey: activeSessionKey, meeting: false, game: false };
      if (base[gate.key] === gate.active) return base;
      return { ...base, [gate.key]: gate.active };
    });
    return true;
  }, []);

  const subscribe = typeof options.subscribe === 'function' ? options.subscribe : subscribeViaBridge;
  React.useEffect(() => {
    if (typeof subscribe !== 'function' || !sessionKey) return;
    const epoch = ++epochRef.current;
    let active = true;
    const emit = (raw: unknown) => {
      if (!active || epoch !== epochRef.current) return;
      if (sessionKeyRef.current !== sessionKey) return;
      ingest(raw);
    };
    let unsubscribe: (() => void) | void;
    try {
      unsubscribe = subscribe(emit);
    } catch {
      return;
    }
    return () => {
      active = false;
      epochRef.current += 1;
      if (typeof unsubscribe === 'function') {
        try {
          unsubscribe();
        } catch {
          /* 取消失败不影响本地清理。 */
        }
      }
    };
  }, [subscribe, sessionKey, ingest]);

  const declared = normalizeExternalGateSignals(options.gateSignals);
  const ingestedActive = ingested.sessionKey === sessionKey ? ingested : null;
  const active = sessionKey !== null;
  const gateSignals: IndicatorExternalGateSignals = active
    ? {
        meeting: declared.meeting || ingestedActive?.meeting === true,
        game: declared.game || ingestedActive?.game === true,
      }
    : { meeting: false, game: false };

  return { gateSignals, ingest };
}
