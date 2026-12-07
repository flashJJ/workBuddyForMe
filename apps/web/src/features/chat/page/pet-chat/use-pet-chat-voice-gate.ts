'use client';

import * as React from 'react';
import { resolvePetChatVoiceGate, type PetChatVoiceGate } from '@wbfm/shared/pet';
import { usePetChatWindowBridge } from './use-pet-chat-window-bridge';

/** v6.5 M3：失焦降级阈值——失焦且 10 分钟无输入，只暂停主动搭话 */
export const PET_CHAT_UNFOCUS_DEGRADE_MS = 10 * 60 * 1000;

export interface PetChatVoiceGateState {
  /** 窗口级静音（随窗口状态 v2 记忆） */
  muted: boolean;
  setMuted(next: boolean): Promise<void>;
  toggleMuted(): void;
  gate: PetChatVoiceGate;
}

/**
 * v6.5 M3：私聊窗语音门控。
 *
 * - 只有独立私聊窗（enabled=true）才读取窗口静音与失焦降级；
 * - 主窗/普通浏览器只看全局安静（quiet），不碰窗外状态；
 * - 静音落盘走 M2 的 pet-chat:set-muted，不写全局 ttsEnabled。
 */
export function usePetChatVoiceGate(input: {
  enabled: boolean;
  /** 全局安静/勿扰（petQuietMode），与主窗同口径 */
  quiet: boolean;
  /** 静音生效时立即停播在途 TTS */
  onMuted?: () => void;
}): PetChatVoiceGateState {
  const { enabled, quiet } = input;
  const bridge = usePetChatWindowBridge();
  const [muted, setMutedState] = React.useState(false);
  const [unfocused, setUnfocused] = React.useState(false);
  const onMutedRef = React.useRef(input.onMuted);
  onMutedRef.current = input.onMuted;

  // 挂载后同步落盘的静音状态；旧壳没有 getState 时保持未静音
  React.useEffect(() => {
    if (!enabled || !bridge?.getState) return;
    let alive = true;
    void bridge.getState().then(
      (state) => {
        if (alive && state) setMutedState(state.muted);
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [enabled, bridge]);

  // 失焦降级：失焦满 10 分钟且期间无输入 → 只暂停主动搭话；聚焦立即恢复
  React.useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const clearTimer = () => {
      if (timer) clearTimeout(timer);
      timer = null;
    };
    const schedule = () => {
      clearTimer();
      timer = setTimeout(() => {
        timer = null;
        if (!document.hasFocus()) setUnfocused(true);
      }, PET_CHAT_UNFOCUS_DEGRADE_MS);
    };
    const onFocus = () => {
      clearTimer();
      setUnfocused(false);
    };
    const onBlur = () => schedule();
    const onActivity = () => {
      setUnfocused(false);
      if (!document.hasFocus()) schedule();
    };
    if (!document.hasFocus()) schedule();
    window.addEventListener('focus', onFocus);
    window.addEventListener('blur', onBlur);
    window.addEventListener('pointerdown', onActivity, true);
    window.addEventListener('keydown', onActivity, true);
    window.addEventListener('wheel', onActivity, true);
    return () => {
      clearTimer();
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('pointerdown', onActivity, true);
      window.removeEventListener('keydown', onActivity, true);
      window.removeEventListener('wheel', onActivity, true);
    };
  }, [enabled]);

  const setMuted = React.useCallback(
    async (next: boolean) => {
      setMutedState(next);
      if (next) onMutedRef.current?.();
      if (!bridge?.setMuted) return;
      try {
        const state = await bridge.setMuted(next);
        setMutedState(state.muted);
      } catch {
        // 旧桌面端/IPC 失败：保持本地状态，不弹错
      }
    },
    [bridge],
  );

  const toggleMuted = React.useCallback(() => {
    void setMuted(!muted);
  }, [setMuted, muted]);

  const gate = React.useMemo(
    () =>
      resolvePetChatVoiceGate({
        quiet,
        muted: enabled && muted,
        unfocused: enabled && unfocused,
      }),
    [quiet, enabled, muted, unfocused],
  );

  return { muted, setMuted, toggleMuted, gate };
}
