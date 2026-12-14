'use client';

import * as React from 'react';
import type { CancelReason } from '@/features/avatar';
import {
  interactionPreemptReason,
  type InteractionPreemptState,
} from './preemption';

/** DND 按整点小时计算；即使没有其他渲染，也在跨过下一小时时重算。 */
export function useCurrentHour(): number {
  const [hour, setHour] = React.useState(() => new Date().getHours());
  React.useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sync = () => {
      if (timer !== undefined) clearTimeout(timer);
      const now = new Date();
      setHour(now.getHours());
      const elapsed = now.getMinutes() * 60_000 + now.getSeconds() * 1000 + now.getMilliseconds();
      timer = setTimeout(sync, 3_600_000 - elapsed + 25);
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') sync();
    };
    sync();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  return hour;
}

/** 将语音/睡眠/安静/勿扰的首次进入接到现有 director.cancel。 */
export function useInteractionPreemption(
  state: InteractionPreemptState,
  cancelScript: (reason: CancelReason) => void,
): void {
  const previous = React.useRef<InteractionPreemptState | null>(null);
  React.useEffect(() => {
    const reason = interactionPreemptReason(previous.current, state);
    previous.current = state;
    if (reason === null) return;
    // director 目前只识别 voice/sleep；quiet/dnd 复用同一环境级阈值。
    cancelScript(reason === 'voice' ? 'voice' : 'sleep');
    // directive 的 quiet/sleeping/dnd 由 usePetDirective 门控处理；
    // voice 对外部活动的按通道/优先级抢占留待统一 Intent，不能在此全停明确任务。
  }, [state.voiceActive, state.sleeping, state.quiet, state.dnd, cancelScript]);
}
