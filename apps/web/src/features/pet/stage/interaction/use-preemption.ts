'use client';

import * as React from 'react';
import type { AvailabilitySource } from '@wbfm/shared/schemas';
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
  onVoiceEdge?: (active: boolean) => void,
  resetVoiceRevision = 0,
  onAvailabilityEdge?: (source: AvailabilitySource, active: boolean) => void,
): void {
  const previous = React.useRef<InteractionPreemptState | null>(null);
  const lastResetRevision = React.useRef(resetVoiceRevision);
  if (lastResetRevision.current !== resetVoiceRevision) {
    lastResetRevision.current = resetVoiceRevision;
    // conversation 是新会话清空，不是真实说完：不得派发 voice-end 或触发结束场景。
    previous.current = previous.current ? { ...previous.current, voiceActive: state.voiceActive } : state;
  }
  React.useEffect(() => {
    // 以原始字段重建状态对象参与比较，避免把每次渲染新建的 state 放进依赖
    const next: InteractionPreemptState = {
      voiceActive: state.voiceActive,
      sleeping: state.sleeping,
      quiet: state.quiet,
      dnd: state.dnd,
    };
    const previousState = previous.current;
    if (!previousState) {
      previous.current = next;
      return;
    }
    const reason = interactionPreemptReason(previousState, next);
    if (previousState.voiceActive !== next.voiceActive) {
      if (onVoiceEdge) onVoiceEdge(next.voiceActive);
    }
    if (onAvailabilityEdge) {
      const transitions: Array<[AvailabilitySource, boolean, boolean]> = [
        ['sleep', previousState.sleeping, next.sleeping],
        ['quiet', previousState.quiet, next.quiet],
        ['dnd', previousState.dnd, next.dnd],
      ];
      for (const [source, wasActive, active] of transitions) {
        if (wasActive !== active) onAvailabilityEdge(source, active);
      }
    }
    // 已接统一入口的边沿由 dispatch 执行接管；兼容调用仍走原取消投影。
    const routed = (reason === 'voice' && onVoiceEdge) ||
      (reason === 'sleep' && onAvailabilityEdge);
    if (reason !== null && !routed) cancelScript(reason);
    previous.current = next;
    // directive 的 quiet/sleeping/dnd 由 usePetDirective 门控处理；
    // voice 对外部活动的按通道/优先级抢占留待统一 Intent，不能在此全停明确任务。
  }, [state.voiceActive, state.sleeping, state.quiet, state.dnd, cancelScript,
    onVoiceEdge, onAvailabilityEdge, resetVoiceRevision]);
}
