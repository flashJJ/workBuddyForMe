/**
 * v5.7 键入节奏聚合（Tier 2）。
 *
 * 只保留时间戳与计数，不读取/保存键值；用于表达「连续输入」与键入速率。
 * 纯函数类，无 Electron/原生依赖，便于单测。
 */

/** 速率窗口：最近 60s 按键数即 keys/min */
export const PET_TYPING_WINDOW_MS = 60_000;
/** 连续输入判定：最近一次按键在 3s 内 */
export const PET_TYPING_STREAK_GAP_MS = 3_000;
/** 窗口内最多保留的按键时间戳（防止高频连发撑爆内存） */
export const PET_TYPING_MAX_EVENTS = 600;

export interface PetTypingSnapshot {
  keysPerMin: number;
  typing: boolean;
}

export class PetTypingAggregator {
  private events: number[] = [];

  recordKey(at: number): void {
    if (!Number.isFinite(at) || at < 0) return;
    this.events.push(at);
    if (this.events.length > PET_TYPING_MAX_EVENTS) {
      this.events.splice(0, this.events.length - PET_TYPING_MAX_EVENTS);
    }
  }

  snapshot(at: number): PetTypingSnapshot {
    if (!Number.isFinite(at) || at < 0) return { keysPerMin: 0, typing: false };
    this.prune(at);
    const last = this.events[this.events.length - 1];
    return {
      keysPerMin: this.events.length,
      typing: last !== undefined && at - last <= PET_TYPING_STREAK_GAP_MS,
    };
  }

  reset(): void {
    this.events = [];
  }

  private prune(at: number): void {
    const cutoff = at - PET_TYPING_WINDOW_MS;
    let drop = 0;
    while (drop < this.events.length && this.events[drop]! < cutoff) drop += 1;
    if (drop > 0) this.events.splice(0, drop);
  }
}
