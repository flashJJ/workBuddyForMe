'use client';

import * as React from 'react';
import type { ExpressionTag } from '@/features/avatar';

/** 开始输入时的「注意到了」表情时长 */
export const TYPING_START_FLASH_MS = 700;
/** 停止输入后的收尾表情时长 */
export const TYPING_STOP_FLASH_MS = 900;
/** 连续输入期间的轻反馈间隔 */
export const TYPING_PULSE_INTERVAL_MS = 16_000;
/** 轻反馈表情时长 */
export const TYPING_PULSE_FLASH_MS = 450;
/** 连续输入多久触发一次陪伴短句 */
export const TYPING_LONG_MS = 60_000;

interface TypingControllerLike {
  flashExpression?: (tag: ExpressionTag, durationMs: number, intensity?: 1 | 2 | 3) => void;
  /** Live2D：播一次待机组动作；VRM 无此方法（由 playBehavior 承担） */
  playIdleMotion?: () => void;
}

export interface PetTypingReactionOptions {
  /** 当前是否处于连续输入 */
  typing: boolean;
  /** 是否允许表情反馈（表情开关、非安静、非勿扰、语音空闲、未睡） */
  enabled: boolean;
  controllerRef: React.RefObject<unknown>;
  /** 剧本播放期间不抢占表情 */
  isScriptPlaying?: () => boolean;
  /** 连续输入达到阈值时回调一次（用于低频陪伴短句） */
  onLongTyping?: () => void;
}

/**
 * v5.7 打字反应（Tier 2 的可见反馈）：
 * - 开始输入：轻惊讶表情 + 待机组动作（Live2D 身体有反应）；
 * - 持续输入：每隔一段时间轻微笑并换一次待机动作，避免只有三点指示；
 * - 停止输入：一个收尾的微笑后回到基线表情。
 *
 * 全部走 controller 的可选方法，Live2D / VRM 都能生效；不新增资源，
 * 剧本/语音/安静/勿扰期间由 enabled 与 isScriptPlaying 挡住。
 */
export function usePetTypingReaction(options: PetTypingReactionOptions): void {
  const { typing, enabled, controllerRef } = options;
  const enabledRef = React.useRef(enabled);
  enabledRef.current = enabled;
  const scriptRef = React.useRef(options.isScriptPlaying);
  scriptRef.current = options.isScriptPlaying;
  const longRef = React.useRef(options.onLongTyping);
  longRef.current = options.onLongTyping;
  const wasTyping = React.useRef(false);
  const timers = React.useRef<{
    pulse: ReturnType<typeof setInterval>;
    long: ReturnType<typeof setTimeout>;
  } | null>(null);

  const clearTimers = React.useCallback(() => {
    if (!timers.current) return;
    clearInterval(timers.current.pulse);
    clearTimeout(timers.current.long);
    timers.current = null;
  }, []);

  React.useEffect(() => {
    if (typing === wasTyping.current) return;
    wasTyping.current = typing;
    const controller = () => controllerRef.current as TypingControllerLike | null;
    const allowed = () => enabledRef.current && scriptRef.current?.() !== true;

    if (!typing) {
      clearTimers();
      if (allowed()) controller()?.flashExpression?.('joy', TYPING_STOP_FLASH_MS, 2);
      return;
    }

    if (allowed()) {
      controller()?.flashExpression?.('surprise', TYPING_START_FLASH_MS, 1);
      controller()?.playIdleMotion?.();
    }
    timers.current = {
      pulse: setInterval(() => {
        if (!allowed()) return;
        controller()?.flashExpression?.('joy', TYPING_PULSE_FLASH_MS, 1);
        controller()?.playIdleMotion?.();
      }, TYPING_PULSE_INTERVAL_MS),
      long: setTimeout(() => {
        if (!allowed()) return;
        longRef.current?.();
      }, TYPING_LONG_MS),
    };
  }, [clearTimers, controllerRef, typing]);

  React.useEffect(() => clearTimers, [clearTimers]);
}
