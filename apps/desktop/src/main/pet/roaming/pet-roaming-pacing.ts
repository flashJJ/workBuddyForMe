import type { RoamState } from '../motion/pet-roaming';

/** v7.13：漫游节奏控制——交互暂缓与归位休息（纯计时，便于单测）。 */
export const ROAMING_REST_AFTER_RETURN_MS = 120_000;
export const ROAMING_INTERACTION_HOLD_MAX_MS = 30_000;

export class PetRoamingPacing {
  private restPlanned = false;
  private restAt = 0;
  private holdUntil = 0;

  constructor(private readonly now: () => number) {}

  /** 点击/征询期间暂缓窗移；0 或非法值立即解除。返回剩余毫秒。 */
  holdFor(durationMs: number): number {
    const safe = Number.isFinite(durationMs) && durationMs > 0
      ? Math.min(durationMs, ROAMING_INTERACTION_HOLD_MAX_MS) : 0;
    this.holdUntil = safe > 0 ? this.now() + safe : 0;
    return this.holdRemainingMs;
  }

  get holdRemainingMs(): number {
    return Math.max(0, this.holdUntil - this.now());
  }

  /** 自然归位后的休息剩余时间；首次看到 returned 时登记，到期后返回 0 且不重复登记。 */
  restRemainingFor(state: RoamState, stopReason: string | null): number {
    if ((state !== 'idle' && state !== 'stopped') || stopReason !== 'returned') return 0;
    if (!this.restPlanned) {
      this.restPlanned = true;
      this.restAt = this.now() + ROAMING_REST_AFTER_RETURN_MS;
    }
    return Math.max(0, this.restAt - this.now());
  }

  clearRest(): void {
    this.restPlanned = false;
    this.restAt = 0;
  }

  reset(): void {
    this.clearRest();
    this.holdUntil = 0;
  }
}
