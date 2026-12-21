'use client';

import * as React from 'react';
import type { PetVoiceState } from '@wbfm/shared/pet';

/** 无交互多久进入睡眠（与 04-animation-behavior 的 10min 对齐） */
export const PET_SLEEP_AFTER_MS = 10 * 60 * 1000;
/** 检查间隔：不需要每秒轮询，30s 足够；命中后最迟 30s 内入睡 */
const CHECK_INTERVAL_MS = 30_000;

export interface PetSleepState {
  sleeping: boolean;
  /** 主动唤醒并刷新活跃时间（主动播放前调用） */
  wake: () => void;
}

/**
 * v3.0 P1 桌宠睡眠状态机：
 * - 指针移动/按下、语音非 idle → 立即唤醒并刷新活跃时间；
 * - 连续 10min 无交互 → 入睡（由渲染器切换闭眼/低头表现）；
 * - P8.8：主动播放前可调用 wake()，避免睡着演出；
 * - v5.7：用户在打字（activeRef 为 true）期间保持清醒，不进入睡眠；
 * - v7.8 修正：底部漫游开启期间保持清醒（睡眠会阻塞漫游步态，导致「开了却一直不走」），
 *   关闭漫游后恢复原睡眠计时。
 */
export function usePetSleep(
  voiceState: PetVoiceState,
  activeRef?: { current: boolean },
  keepAwake = false,
): PetSleepState {
  const [sleeping, setSleeping] = React.useState(false);
  const lastActiveRef = React.useRef(Date.now());
  const sleepingRef = React.useRef(false);

  const wake = React.useCallback(() => {
    lastActiveRef.current = Date.now();
    if (sleepingRef.current) {
      sleepingRef.current = false;
      setSleeping(false);
    }
  }, []);

  React.useEffect(() => {
    const onActivity = () => wake();
    window.addEventListener('pointermove', onActivity, { passive: true });
    window.addEventListener('pointerdown', onActivity, { passive: true });
    const timer = setInterval(() => {
      if (activeRef?.current || keepAwake) {
        lastActiveRef.current = Date.now();
        return;
      }
      if (sleepingRef.current) return;
      if (Date.now() - lastActiveRef.current < PET_SLEEP_AFTER_MS) return;
      sleepingRef.current = true;
      setSleeping(true);
    }, CHECK_INTERVAL_MS);
    return () => {
      window.removeEventListener('pointermove', onActivity);
      window.removeEventListener('pointerdown', onActivity);
      clearInterval(timer);
    };
  }, [activeRef, keepAwake, wake]);

  // 打开漫游时若已睡着（或切换开关时刚睡下）：立即唤醒并重置静默计时
  React.useEffect(() => {
    if (!keepAwake) return;
    lastActiveRef.current = Date.now();
    if (sleepingRef.current) {
      sleepingRef.current = false;
      setSleeping(false);
    }
  }, [keepAwake]);

  React.useEffect(() => {
    if (voiceState !== 'idle') wake();
  }, [voiceState, wake]);

  return { sleeping, wake };
}
