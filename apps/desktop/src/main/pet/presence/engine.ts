/**
 * v5.6 在场状态机（Tier 1）。
 *
 * 主进程只根据鼠标/空闲/锁屏判定 active / idle / away；`working` 由渲染层
 * 结合工作信号派生，主进程不读取业务状态。状态变化带滞回，避免阈值抖动。
 */
import type {
  PetActivitySample,
  PetPresenceEvent,
  PetPresenceSensitivity,
  PetPresenceState,
} from '@wbfm/shared/pet';

/** 提醒：Tier 1 采样频率；Tier 2 键入增强在 v5.7 单独 spike */
export const PRESENCE_SAMPLE_HZ = 4;
export const PRESENCE_BUFFER_SAMPLES = 60;
export const PRESENCE_ACTIVE_WINDOW_MS = 15_000;
export const PRESENCE_IDLE_AFTER_MS = 60_000;
export const PRESENCE_AWAY_AFTER_MS = 120_000;
export const PRESENCE_ENTER_DEBOUNCE_MS = 5_000;
export const PRESENCE_EXIT_DEBOUNCE_MS = 15_000;
/** v7.66：活跃态持续鼠标移动时的轻互动脉冲节流（只在同态内发，不含坐标） */
export const PRESENCE_MOUSE_PULSE_INTERVAL_MS = 9_000;
export const PRESENCE_MOUSE_PULSE_MIN_RATE = 180;

export interface PresenceThresholds {
  activeWindowMs: number;
  idleAfterMs: number;
  awayAfterMs: number;
}

export const PRESENCE_THRESHOLDS: Record<PetPresenceSensitivity, PresenceThresholds> = {
  low: { activeWindowMs: 30_000, idleAfterMs: 120_000, awayAfterMs: 300_000 },
  balanced: { activeWindowMs: 15_000, idleAfterMs: 60_000, awayAfterMs: 120_000 },
  high: { activeWindowMs: 8_000, idleAfterMs: 30_000, awayAfterMs: 90_000 },
};

/** 不含 working：working 是渲染层结合工作信号派生，不在主进程产生 */
export function rawPresenceState(
  sample: PetActivitySample,
  sensitivity: PetPresenceSensitivity,
): PetPresenceState {
  const thresholds = PRESENCE_THRESHOLDS[sensitivity];
  const idleMs = Math.max(0, sample.idleSeconds) * 1000;
  if (sample.locked || idleMs >= thresholds.awayAfterMs) return 'away';
  if (idleMs >= thresholds.idleAfterMs) return 'idle';
  return 'active';
}

function intensityOf(sample: PetActivitySample, state: PetPresenceState): number {
  if (state === 'away') return 0;
  if (state === 'idle') return 0.2;
  // v5.7：键入速率与鼠标速率取较大值；240 键/分视为满强度
  const typingIntensity = Math.min(1, Math.max(0, sample.keysPerMin) / 240);
  return Math.min(1, Math.max(0.15, sample.mousePxPerSec / 600, typingIntensity));
}

export class PetPresenceEngine {
  private state: PetPresenceState = 'away';
  private since: number;
  private pending: { state: PetPresenceState; at: number } | null = null;
  /** v5.7：上一次已发送的连续输入状态（用于打字开始/结束的同态事件） */
  private lastTyping = false;
  /** v7.66：最近一次鼠标活动脉冲/同态事件时间 */
  private lastMousePulseAt = Number.NEGATIVE_INFINITY;

  constructor(private readonly now: () => number = Date.now) {
    this.since = now();
  }

  current(): PetPresenceEvent {
    return { state: this.state, since: this.since, intensity: 0 };
  }

  /**
   * 输入一个样本；返回状态变化事件（含首次从 away 进入 active），否则 null。
   * 进入 active/away 用 5s 滞回，进入 idle 用 15s 滞回；离开由目标态决定。
   */
  update(sample: PetActivitySample, sensitivity: PetPresenceSensitivity): PetPresenceEvent | null {
    const raw = rawPresenceState(sample, sensitivity);
    if (raw === this.state) {
      this.pending = null;
      // 状态不变但打字开始/结束：发同态事件，渲染层据此切换行为
      if (sample.typing !== this.lastTyping) {
        this.lastTyping = sample.typing;
        this.lastMousePulseAt = sample.at;
        return {
          state: this.state,
          since: this.since,
          intensity: intensityOf(sample, this.state),
          typing: sample.typing,
        };
      }
      // v7.66：活跃态下持续移动鼠标给渲染层轻互动脉冲；打字期间让位给打字反馈
      if (
        raw === 'active' &&
        !sample.typing &&
        sample.mousePxPerSec >= PRESENCE_MOUSE_PULSE_MIN_RATE &&
        sample.at - this.lastMousePulseAt >= PRESENCE_MOUSE_PULSE_INTERVAL_MS
      ) {
        this.lastMousePulseAt = sample.at;
        return {
          state: raw,
          since: this.since,
          intensity: intensityOf(sample, raw),
          typing: false,
          activity: 'mouse',
        };
      }
      return null;
    }
    if (!this.pending || this.pending.state !== raw) {
      this.pending = { state: raw, at: sample.at };
      return null;
    }
    const debounce = raw === 'idle' ? PRESENCE_EXIT_DEBOUNCE_MS : PRESENCE_ENTER_DEBOUNCE_MS;
    if (sample.at - this.pending.at < debounce) return null;
    this.state = raw;
    this.since = sample.at;
    this.pending = null;
    this.lastTyping = sample.typing;
    this.lastMousePulseAt = sample.at;
    return { state: raw, since: sample.at, intensity: intensityOf(sample, raw), typing: sample.typing };
  }

  reset(at: number = this.now()): void {
    this.state = 'away';
    this.since = at;
    this.pending = null;
    this.lastTyping = false;
    this.lastMousePulseAt = Number.NEGATIVE_INFINITY;
  }
}
