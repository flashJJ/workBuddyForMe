'use client';

import * as React from 'react';
import type { StageSlot } from '@wbfm/shared/schemas';

/**
 * v6.11：舞台缩放 cue 状态（按席位每个槽只保留最近一条目标）。
 *
 * 只存目标值与过渡时长，实际插值交给演员盒的 CSS transition；
 * 场景结束时按 `returnOnEnd` 回落，换场/重播统一回 1。
 */
export interface StageScaleState {
  /** 目标倍率（相对演员基础尺寸，1 = 常规） */
  scale: number;
  durationMs: number;
  ease: 'linear' | 'ease-in-out';
  /** 本场结束是否回落（缺省 true） */
  returnOnEnd: boolean;
  /** v6.12：客串隐显（缺省 1） */
  opacity?: number;
  /** 触发序号 */
  key: number;
}

const DEFAULT_DURATION_MS = 800;
const RETURN_DURATION_MS = 600;

export interface StageScaleCueOptions {
  durationMs?: number;
  ease?: 'linear' | 'ease-in-out';
  returnOnEnd?: boolean;
  /** v6.12：客串隐显 */
  opacity?: number;
}

export function useStageScaleCues(): {
  scales: Partial<Record<StageSlot, StageScaleState>>;
  apply: (slot: StageSlot, to: number, options?: StageScaleCueOptions) => void;
  /** 场景结束：只回落未声明 returnOnEnd=false 的席位 */
  end: () => void;
  /** 换场/重播/收场：所有席位回 1 */
  clear: () => void;
} {
  const [scales, setScales] = React.useState<Partial<Record<StageSlot, StageScaleState>>>({});
  const keyRef = React.useRef(0);

  const apply = React.useCallback((slot: StageSlot, to: number, options?: StageScaleCueOptions) => {
    keyRef.current += 1;
    setScales((prev) => ({
      ...prev,
      [slot]: {
        scale: to,
        durationMs: options?.durationMs ?? DEFAULT_DURATION_MS,
        ease: options?.ease ?? 'ease-in-out',
        returnOnEnd: options?.returnOnEnd ?? true,
        ...(options?.opacity !== undefined ? { opacity: options.opacity } : {}),
        key: keyRef.current,
      },
    }));
  }, []);

  const end = React.useCallback(() => {
    keyRef.current += 1;
    const key = keyRef.current;
    setScales((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const [slot, state] of Object.entries(prev) as [StageSlot, StageScaleState][]) {
        if (!state.returnOnEnd || state.scale === 1) continue;
        next[slot] = { ...state, scale: 1, durationMs: RETURN_DURATION_MS, key };
        changed = true;
      }
      return changed ? next : prev;
    });
  }, []);

  const clear = React.useCallback(() => {
    keyRef.current += 1;
    const key = keyRef.current;
    setScales((prev) => {
      const next: Partial<Record<StageSlot, StageScaleState>> = {};
      for (const slot of Object.keys(prev) as StageSlot[]) {
        next[slot] = {
          scale: 1,
          // v6.16 真机：换场/重播/换幕是硬切，缩放回落也必须瞬时；
          // 600ms 过渡期间画布尺寸持续变化，会让 VRM 席位出现数秒空窗。
          durationMs: 0,
          ease: 'ease-in-out',
          returnOnEnd: true,
          key,
        };
      }
      return next;
    });
  }, []);

  return { scales, apply, end, clear };
}
