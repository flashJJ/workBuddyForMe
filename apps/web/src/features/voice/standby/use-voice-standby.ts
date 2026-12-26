'use client';

import * as React from 'react';
import { PcmRingBuffer, float32ToPcm16 } from './ring-buffer';
import {
  DEFAULT_STANDBY_IDLE_MS,
  createStandbyState,
  enterStandby,
  noteStandbyActivity,
  setStandbyMode,
  shouldEnterStandby,
  standbyAllowsUpload,
  wakeStandby,
  type VoiceStandbyMode,
  type VoiceStandbyPhase,
  type VoiceStandbyState,
} from './standby-gate';

export interface UseVoiceStandbyOptions {
  /** 当前是否处于可采集态（免手武装且条件满足） */
  active: boolean;
  mode?: VoiceStandbyMode;
  idleMs?: number;
}

export interface VoiceStandbyControl {
  phase: VoiceStandbyPhase;
  fallback: boolean;
  isStandby(): boolean;
  noteActivity(): void;
  /** active 返回原样本（允许上传）；待机期间入本地环形缓冲并返回 null（不上传） */
  acceptSegment(samples: Float32Array): Float32Array | null;
  /** 手动唤醒：清空待机缓冲并回到 active（待机期音频不上传） */
  wake(): void;
}

/**
 * v7.39 待机隐私门 React 包装（候选 31）：
 * 空闲计时 → 进入待机；待机期 VAD 段只写本地 6 秒环形缓冲、不触发识别上传；
 * 手动唤醒清空缓冲并恢复上传；关闭/失配自动复位。
 */
export function useVoiceStandby(options: UseVoiceStandbyOptions): VoiceStandbyControl {
  const { active, mode = 'off', idleMs } = options;
  const windowMs = Number.isFinite(idleMs) && (idleMs as number) > 0 ? (idleMs as number) : DEFAULT_STANDBY_IDLE_MS;
  const now = React.useCallback(() => Date.now(), []);
  const stateRef = React.useRef<VoiceStandbyState>(createStandbyState(mode, now()));
  const ringRef = React.useRef<PcmRingBuffer | null>(null);
  if (!ringRef.current) ringRef.current = new PcmRingBuffer();
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const [visible, setVisible] = React.useState<{ phase: VoiceStandbyPhase; fallback: boolean }>({
    phase: 'active',
    fallback: false,
  });

  const sync = React.useCallback(() => {
    const state = stateRef.current;
    setVisible((prev) =>
      prev.phase === state.phase && prev.fallback === state.fallback
        ? prev
        : { phase: state.phase, fallback: state.fallback },
    );
  }, []);

  const clearTimer = React.useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const armTimer = React.useCallback(() => {
    clearTimer();
    if (!active || stateRef.current.mode !== 'standby' || stateRef.current.phase !== 'active') return;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (!active || stateRef.current.mode !== 'standby' || stateRef.current.phase !== 'active') return;
      if (!shouldEnterStandby(stateRef.current, now(), windowMs)) return;
      stateRef.current = enterStandby(stateRef.current);
      sync();
    }, windowMs);
  }, [active, clearTimer, now, sync, windowMs]);

  React.useEffect(() => {
    stateRef.current = setStandbyMode(stateRef.current, mode, now());
    if (!active || mode === 'off') {
      clearTimer();
      ringRef.current?.clear();
      stateRef.current = { ...stateRef.current, phase: 'active', fallback: false };
    }
    sync();
    armTimer();
    return clearTimer;
  }, [active, mode, armTimer, clearTimer, now, sync]);

  const noteActivity = React.useCallback(() => {
    stateRef.current = noteStandbyActivity(stateRef.current, now());
    armTimer();
  }, [armTimer, now]);

  const acceptSegment = React.useCallback(
    (samples: Float32Array): Float32Array | null => {
      if (standbyAllowsUpload(stateRef.current)) {
        stateRef.current = noteStandbyActivity(stateRef.current, now());
        armTimer();
        return samples;
      }
      ringRef.current?.push(float32ToPcm16(samples));
      return null;
    },
    [armTimer, now],
  );

  const wake = React.useCallback(() => {
    ringRef.current?.clear();
    stateRef.current = wakeStandby(stateRef.current, now());
    sync();
    armTimer();
  }, [armTimer, now, sync]);

  const isStandby = React.useCallback(() => stateRef.current.phase === 'standby', []);

  return { phase: visible.phase, fallback: visible.fallback, isStandby, noteActivity, acceptSegment, wake };
}
