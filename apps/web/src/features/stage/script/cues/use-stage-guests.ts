'use client';

import * as React from 'react';
import type { StageSlot } from '@wbfm/shared/schemas';
import type { ScriptCastGuest } from '../script-cast';
import {
  guestPhaseSignature,
  resolveActGuestPhases,
  resolveGuestPhases,
} from './guest-phases';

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
  /** v6.16 M1：进入新幕，按幕声明接管在场客串（空数组 = 全部隐藏） */
  enterAct: (guestIds: readonly string[]) => void;
} {
  const { guests } = args;
  const applyRef = React.useRef(args.applyScale);
  applyRef.current = args.applyScale;
  const elapsedRef = React.useRef(0);
  const signatureRef = React.useRef('');
  /** v6.16 M1：当前幕的在场客串；null = 未进入多幕，按全局时间窗排期 */
  const actIdsRef = React.useRef<ReadonlySet<string> | null>(null);

  const reset = React.useCallback(() => {
    elapsedRef.current = 0;
    signatureRef.current = '';
    actIdsRef.current = null;
    for (const guest of guests) {
      applyRef.current(guest.slot, guest.scale.from, { durationMs: 0, opacity: 0 });
    }
  }, [guests]);

  const tick = React.useCallback(
    (dtMs: number, ended: boolean) => {
      elapsedRef.current += Math.max(0, dtMs);
      const phases = actIdsRef.current
        ? resolveActGuestPhases(guests, actIdsRef.current, ended)
        : resolveGuestPhases(guests, elapsedRef.current, ended);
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

  const enterAct = React.useCallback((guestIds: readonly string[]) => {
    actIdsRef.current = new Set(guestIds);
    // 幕声明可能让同一批客串再次在场：清签名强制写一次
    signatureRef.current = '';
  }, []);

  const end = React.useCallback(() => {
    for (const guest of guests) {
      applyRef.current(guest.slot, guest.scale.from, {
        durationMs: guest.scale.durationMs,
        opacity: 0,
      });
    }
  }, [guests]);

  return { reset, tick, end, enterAct };
}
