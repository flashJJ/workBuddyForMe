'use client';

import * as React from 'react';
import type { StageSlot } from '@wbfm/shared/schemas';
import type { ScriptCastGuest } from '../script-cast';
import { guestPhaseSignature, resolveGuestPhases } from './guest-phases';

/**
 * v6.12：客串排期驱动。
 *
 * 只负责「什么时候隐/显 + 目标尺寸」，实际动画交给演员盒 CSS 过渡；
 * 每次 active 翻转才写一次状态，暂停时 dt=0 不推进。
 */
export function useStageGuests(args: {
  guests: readonly ScriptCastGuest[];
  applyScale: (
    slot: StageSlot,
    scale: number,
    options: { durationMs: number; opacity: number },
  ) => void;
}): {
  /** 场景重置：归零并隐藏所有客串（无动画） */
  reset: () => void;
  /** 每帧推进；ended=true 时强制退场 */
  tick: (dtMs: number, ended: boolean) => void;
  /** 收场：渐隐退场 */
  end: () => void;
} {
  const { guests } = args;
  const applyRef = React.useRef(args.applyScale);
  applyRef.current = args.applyScale;
  const elapsedRef = React.useRef(0);
  const signatureRef = React.useRef('');

  const reset = React.useCallback(() => {
    elapsedRef.current = 0;
    signatureRef.current = '';
    for (const guest of guests) {
      applyRef.current(guest.slot, guest.scale.from, { durationMs: 0, opacity: 0 });
    }
  }, [guests]);

  const tick = React.useCallback(
    (dtMs: number, ended: boolean) => {
      elapsedRef.current += Math.max(0, dtMs);
      const phases = resolveGuestPhases(guests, elapsedRef.current, ended);
      const signature = guestPhaseSignature(phases);
      if (signature === signatureRef.current) return;
      signatureRef.current = signature;
      for (const phase of phases) {
        applyRef.current(phase.slot, phase.scale, {
          durationMs: phase.durationMs,
          opacity: phase.opacity,
        });
      }
    },
    [guests],
  );

  const end = React.useCallback(() => {
    for (const guest of guests) {
      applyRef.current(guest.slot, guest.scale.from, {
        durationMs: guest.scale.durationMs,
        opacity: 0,
      });
    }
  }, [guests]);

  return { reset, tick, end };
}
