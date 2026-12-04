import type { StageSlot } from '@wbfm/shared/schemas';
import type { ScriptCastGuest } from '../script-cast';

/**
 * v6.12：客串排期（纯函数）。
 *
 * 入场前隐藏（scale=from / opacity=0），入场后渐显到 to；
 * exitAt 或场景结束转隐藏，实际动画交给演员盒的 CSS 过渡。
 */
export interface GuestPhase {
  slot: StageSlot;
  active: boolean;
  scale: number;
  opacity: number;
  durationMs: number;
}

export function resolveGuestPhases(
  guests: readonly ScriptCastGuest[],
  elapsedMs: number,
  ended: boolean,
): GuestPhase[] {
  return guests.map((guest) => {
    const exited = ended || (guest.exitAt !== null && elapsedMs >= guest.exitAt);
    const active = elapsedMs >= guest.entranceAt && !exited;
    return {
      slot: guest.slot,
      active,
      scale: active ? guest.scale.to : guest.scale.from,
      opacity: active ? 1 : 0,
      durationMs: guest.scale.durationMs,
    };
  });
}

/** 阶段签名：只在 active 翻转时更新，避免每帧写 React 状态 */
export function guestPhaseSignature(phases: readonly GuestPhase[]): string {
  return phases.map((phase) => `${phase.slot}:${phase.active ? 1 : 0}`).join('|');
}

/**
 * v6.16 M1：多幕换景后的在场客串。
 *
 * 幕声明了在场列表时，该列表接管可见性：不在列表里的客串一律隐藏，
 * 避免上一幕的客串在下一幕残留；幕内不再按全局 entranceAt/exitAt 重新入场。
 */
export function resolveActGuestPhases(
  guests: readonly ScriptCastGuest[],
  actGuestIds: ReadonlySet<string>,
  ended: boolean,
): GuestPhase[] {
  return guests.map((guest) => {
    const active = !ended && actGuestIds.has(guest.id);
    return {
      slot: guest.slot,
      active,
      scale: active ? guest.scale.to : guest.scale.from,
      opacity: active ? 1 : 0,
      durationMs: guest.scale.durationMs,
    };
  });
}
