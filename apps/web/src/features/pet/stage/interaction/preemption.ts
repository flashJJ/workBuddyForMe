/**
 * v7.71 U2-1：触发源 → ScriptDirector / directive / interaction / reunion 的跨源取消表。
 * 不替代 resolver/关系/冷却，也不在恢复时自动重播；只在状态跃迁时取消一次。
 */
import type { CancelReason } from '@/features/avatar';

export interface InteractionPreemptState {
  voiceActive: boolean;
  sleeping: boolean;
  quiet: boolean;
  dnd: boolean;
}

export type InteractionPreemptReason = Extract<CancelReason, 'voice' | 'sleep'>;
export type PetPreemptSource = 'voice' | 'drag' | 'sleeping' | 'quiet' | 'dnd';
export type PetDirectivePreemptReason = 'cancelled' | 'quiet' | 'sleeping' | 'dnd';

export interface PetPreemptPolicy {
  /** quiet/dnd/sleeping 统一压 sleep 阈值；voice/drag 保留各自阈值。 */
  script: CancelReason;
  directive: PetDirectivePreemptReason;
  directiveDetail?: string;
  cancelInteraction: boolean;
  cancelReunion: boolean;
  /** 恢复只回安全 idle，不自动重播被取消的脚本、指令或互动。 */
  restore: 'idle-only';
}

const PREEMPT_POLICIES: Record<PetPreemptSource, PetPreemptPolicy> = {
  voice: {
    script: 'voice', directive: 'cancelled',
    cancelInteraction: true, cancelReunion: true, restore: 'idle-only',
  },
  drag: {
    script: 'drag', directive: 'cancelled',
    cancelInteraction: true, cancelReunion: true, restore: 'idle-only',
  },
  sleeping: {
    script: 'sleep', directive: 'sleeping', directiveDetail: '她正在睡觉',
    cancelInteraction: true, cancelReunion: true, restore: 'idle-only',
  },
  quiet: {
    script: 'sleep', directive: 'quiet', directiveDetail: '安静模式开启',
    cancelInteraction: true, cancelReunion: true, restore: 'idle-only',
  },
  dnd: {
    script: 'sleep', directive: 'dnd', directiveDetail: '勿扰时段',
    cancelInteraction: true, cancelReunion: true, restore: 'idle-only',
  },
};

export function petPreemptPolicy(source: PetPreemptSource): PetPreemptPolicy {
  return PREEMPT_POLICIES[source];
}

export interface PetPreemptHandlers {
  script(reason: CancelReason): void;
  directive(reason: PetDirectivePreemptReason, detail?: string): void;
  interaction(): void;
  reunion(): void;
}

function runSafely(run: () => unknown): void {
  try {
    const result = run();
    if (typeof (result as PromiseLike<unknown> | undefined)?.then === 'function') {
      void Promise.resolve(result).catch(() => { /* 单个来源异步取消失败不阻断其余来源清理 */ });
    }
  } catch {
    // 单个来源取消失败不得阻断其余来源清理或主链路。
  }
}

/** 统一执行跨源取消；调用方只在状态进入时触发，恢复由调用方回安全 idle。 */
export function applyPetPreempt(source: PetPreemptSource, handlers: PetPreemptHandlers): PetPreemptPolicy {
  const policy = petPreemptPolicy(source);
  runSafely(() => handlers.script(policy.script));
  runSafely(() => handlers.directive(policy.directive, policy.directiveDetail));
  if (policy.cancelInteraction) runSafely(handlers.interaction);
  if (policy.cancelReunion) runSafely(handlers.reunion);
  return policy;
}

/** quiet > sleeping > dnd（与 gateOutcome 优先级一致）；无活跃状态时回退本次边沿来源。 */
export function availabilityPreemptSource(
  source: 'sleep' | 'quiet' | 'dnd',
  state: { sleeping: boolean; quiet: boolean; dnd: boolean },
): PetPreemptSource {
  if (state.quiet) return 'quiet';
  if (state.sleeping) return 'sleeping';
  if (state.dnd) return 'dnd';
  return source === 'sleep' ? 'sleeping' : source;
}

/**
 * 返回本次应取消的原因；null 表示没有新的接管。
 * 语音开始取消 P2/P3；入睡/安静/勿扰同样只压环境级，P0 触摸仍可响应。
 * 同一状态重复渲染不重复取消；从语音 speaking→listening 等非 idle 变化不重复触发。
 */
export function interactionPreemptReason(
  previous: InteractionPreemptState | null,
  current: InteractionPreemptState,
): InteractionPreemptReason | null {
  if (!previous) return null;
  if (!previous.voiceActive && current.voiceActive) return 'voice';
  if (!previous.sleeping && current.sleeping) return 'sleep';
  if (!previous.quiet && current.quiet) return 'sleep';
  if (!previous.dnd && current.dnd) return 'sleep';
  return null;
}

export function isVoiceActive(voiceState: 'idle' | 'listening' | 'thinking' | 'speaking'): boolean {
  return voiceState !== 'idle';
}

/** 真正进入窗口拖拽时调用；普通点击/长按不得取消当前剧情。 */
export function preemptPetDrag(
  cancelScript: (reason: 'drag') => void,
  cancelDirective: () => void | Promise<boolean>,
): void {
  cancelScript('drag');
  runSafely(cancelDirective);
}
