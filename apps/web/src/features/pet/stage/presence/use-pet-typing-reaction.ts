'use client';

import * as React from 'react';
import type { ExpressionTag } from '@/features/avatar';
import type { PetPresenceState } from '@wbfm/shared/pet';

/** 开始输入时的「注意到了」表情时长 */
export const TYPING_START_FLASH_MS = 700;
/** 停止输入后的收尾表情时长 */
export const TYPING_STOP_FLASH_MS = 900;
/** v7.66：连续输入期间的轻反馈间隔（由 16s 调到 8s，让打字陪伴更有存在感） */
export const TYPING_PULSE_INTERVAL_MS = 8_000;
/** 轻反馈表情时长 */
export const TYPING_PULSE_FLASH_MS = 450;
/** 连续输入多久触发一次陪伴短句 */
export const TYPING_LONG_MS = 60_000;
/** v7.66：用户从闲置/离开回到活跃时的轻问候表情时长与冷却 */
export const PRESENCE_RETURN_FLASH_MS = 900;
export const PRESENCE_RETURN_COOLDOWN_MS = 20_000;
/** v7.66：鼠标活动脉冲的轻反馈时长与冷却 */
export const MOUSE_PULSE_FLASH_MS = 420;
export const MOUSE_REACTION_COOLDOWN_MS = 5_000;
const TYPING_PULSE_EXPRESSIONS: readonly ExpressionTag[] = ['joy', 'smirk', 'surprise'];
const MOUSE_PULSE_EXPRESSIONS: readonly ExpressionTag[] = ['joy', 'smirk'];

interface TypingControllerLike {
  flashExpression?: (tag: ExpressionTag, durationMs: number, intensity?: 1 | 2 | 3) => void;
  /** Live2D：播一次待机组动作；VRM 无此方法（由 playBehavior / playSquash 承担） */
  playIdleMotion?: () => void;
  /** v7.66：VRM/Live2D 都有，用于打字/鼠标脉冲的轻弹跳 */
  playSquash?: () => void;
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
  /** v7.66：在场状态；idle/away → active 时给轻问候反馈 */
  presenceState?: PetPresenceState;
  /** v7.66：鼠标活动脉冲计数（递增触发轻量互动） */
  mousePulse?: number;
  /** v7.66：用户回来时的轻问候台词回调（由调用方做台词/勿扰/冷却门控） */
  onReturn?: () => void;
}

/**
 * v5.7 打字反应 + v7.66 在场互动：让鼠标/键盘监听不只是三个点。
 * - 开始输入：轻惊讶表情 + 弹跳 + 待机组动作（Live2D 身体有反应，VRM 也有 playSquash）；
 * - 持续输入：每 8s 轮换 joy / smirk / surprise 轻表情并轻弹一下；
 * - 停止输入：收尾微笑 + 轻弹；
 * - 回到活跃：从闲置/离开回来给轻问候表情/弹跳，可选低频道候台词；
 * - 鼠标活动脉冲：活跃期鼠标移动按主进程 9s 节流发脉冲，触发轻表情/弹跳。
 * 全部走 controller 可选方法，Live2D / VRM 都能生效；不新增资源。
 */
export function usePetTypingReaction(options: PetTypingReactionOptions): void {
  const { typing, enabled, controllerRef } = options;
  const enabledRef = React.useRef(enabled);
  enabledRef.current = enabled;
  const scriptRef = React.useRef(options.isScriptPlaying);
  scriptRef.current = options.isScriptPlaying;
  const longRef = React.useRef(options.onLongTyping);
  longRef.current = options.onLongTyping;
  const onReturnRef = React.useRef(options.onReturn);
  onReturnRef.current = options.onReturn;
  const typingRef = React.useRef(typing);
  typingRef.current = typing;
  const wasTyping = React.useRef(false);
  const pulseIndex = React.useRef(0);
  const timers = React.useRef<{
    pulse: ReturnType<typeof setInterval>;
    long: ReturnType<typeof setTimeout>;
  } | null>(null);

  const controller = React.useCallback(
    () => controllerRef.current as TypingControllerLike | null,
    [controllerRef],
  );
  const allowed = React.useCallback(
    () => enabledRef.current && scriptRef.current?.() !== true,
    [],
  );
  const clearTimers = React.useCallback(() => {
    if (!timers.current) return;
    clearInterval(timers.current.pulse);
    clearTimeout(timers.current.long);
    timers.current = null;
  }, []);

  React.useEffect(() => {
    if (typing === wasTyping.current) return;
    wasTyping.current = typing;

    if (!typing) {
      clearTimers();
      if (allowed()) {
        controller()?.flashExpression?.('joy', TYPING_STOP_FLASH_MS, 2);
        controller()?.playSquash?.();
      }
      return;
    }

    pulseIndex.current = 0;
    if (allowed()) {
      controller()?.flashExpression?.('surprise', TYPING_START_FLASH_MS, 1);
      controller()?.playSquash?.();
      controller()?.playIdleMotion?.();
    }
    timers.current = {
      pulse: setInterval(() => {
        if (!allowed()) return;
        const tag = TYPING_PULSE_EXPRESSIONS[pulseIndex.current % TYPING_PULSE_EXPRESSIONS.length]!;
        pulseIndex.current += 1;
        controller()?.flashExpression?.(tag, TYPING_PULSE_FLASH_MS, 1);
        controller()?.playSquash?.();
        controller()?.playIdleMotion?.();
      }, TYPING_PULSE_INTERVAL_MS),
      long: setTimeout(() => {
        if (!allowed()) return;
        longRef.current?.();
      }, TYPING_LONG_MS),
    };
  }, [allowed, clearTimers, controller, typing]);

  // v7.66：用户从闲置/离开回到活跃 → 轻问候表情/弹跳 + 低频道候台词
  const lastPresenceRef = React.useRef<PetPresenceState | null>(null);
  const lastReturnAtRef = React.useRef(Number.NEGATIVE_INFINITY);
  React.useEffect(() => {
    const state = options.presenceState;
    if (!state) return;
    const prev = lastPresenceRef.current;
    lastPresenceRef.current = state;
    if (state !== 'active' || (prev !== 'idle' && prev !== 'away')) return;
    if (typingRef.current) return;
    const now = Date.now();
    if (now - lastReturnAtRef.current < PRESENCE_RETURN_COOLDOWN_MS) return;
    if (!allowed()) return;
    lastReturnAtRef.current = now;
    controller()?.flashExpression?.('joy', PRESENCE_RETURN_FLASH_MS, 1);
    controller()?.playSquash?.();
    controller()?.playIdleMotion?.();
    onReturnRef.current?.();
  }, [allowed, controller, options.presenceState]);

  // v7.66：活跃期鼠标活动脉冲 → 轻量表情/弹跳（打字中让位给打字反馈）
  const lastMousePulseRef = React.useRef(options.mousePulse ?? 0);
  const lastMouseReactionAtRef = React.useRef(Number.NEGATIVE_INFINITY);
  React.useEffect(() => {
    const next = options.mousePulse ?? 0;
    if (next === lastMousePulseRef.current) return;
    lastMousePulseRef.current = next;
    if (typingRef.current) return;
    const now = Date.now();
    if (now - lastMouseReactionAtRef.current < MOUSE_REACTION_COOLDOWN_MS) return;
    if (!allowed()) return;
    lastMouseReactionAtRef.current = now;
    const tag = MOUSE_PULSE_EXPRESSIONS[(next - 1) % MOUSE_PULSE_EXPRESSIONS.length]!;
    controller()?.flashExpression?.(tag, MOUSE_PULSE_FLASH_MS, 1);
    controller()?.playSquash?.();
  }, [allowed, controller, options.mousePulse]);

  React.useEffect(() => clearTimers, [clearTimers]);
}
