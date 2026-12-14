/**
 * v7.71 U2-1：触发源 → 现有 ScriptDirector 取消策略的纯投影。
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
  try {
    const pending = cancelDirective();
    if (pending && typeof pending.catch === 'function') void pending.catch(() => false);
  } catch {
    // 旧 preload 缺方法或窗口正在卸载：不能阻断 dragBegin 后的姿势清理。
  }
}
