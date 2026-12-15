import {
  MOTION_ROTATION_SECONDS_DEFAULT,
  MOTION_ROTATION_SECONDS_MAX,
  MOTION_ROTATION_SECONDS_MIN,
} from '@wbfm/shared/constants';
import {
  DEFAULT_MOTION_MOOD,
  pickMotionCandidate,
  type MotionSelectionContext,
} from '@wbfm/shared/schemas';
import type { MotionEntry } from './motion-segments';

export interface IdleRotationConfig {
  enabled: boolean;
  seconds: number;
}

/** 待机轮播计时与候选挑选；是否正在播高优先级动作由 Mixer 每帧告知。 */
export class IdleRotationScheduler {
  private config: IdleRotationConfig = {
    enabled: true,
    seconds: MOTION_ROTATION_SECONDS_DEFAULT,
  };
  private elapsed = 0;
  private preference: MotionSelectionContext = {
    mood: DEFAULT_MOTION_MOOD,
    relationshipLevel: 0,
  };

  setConfig(config: IdleRotationConfig): void {
    const seconds = Math.round(config.seconds);
    const valid = Number.isFinite(seconds) &&
      seconds >= MOTION_ROTATION_SECONDS_MIN && seconds <= MOTION_ROTATION_SECONDS_MAX;
    this.config = { enabled: config.enabled, seconds: valid ? seconds : MOTION_ROTATION_SECONDS_DEFAULT };
  }

  setPreference(preference: MotionSelectionContext): void {
    this.preference = preference;
  }

  /** 返回是否到点；睡眠/被占用时累计时间清零，避免恢复后立刻跳动作。 */
  tick(dt: number, options: { sleeping: boolean; blocked: boolean; entryCount: number }): boolean {
    if (!this.config.enabled || options.entryCount < 2) return false;
    if (options.sleeping || options.blocked) {
      this.elapsed = 0;
      return false;
    }
    this.elapsed += dt;
    if (this.elapsed < this.config.seconds) return false;
    this.elapsed = 0;
    return true;
  }

  relationshipLevel(): number {
    return this.preference.relationshipLevel;
  }

  pickNext(current: MotionEntry | null, entries: MotionEntry[]): MotionEntry | null {
    const candidates = entries.filter((entry) => entry !== current);
    for (let i = candidates.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [candidates[i], candidates[j]] = [candidates[j]!, candidates[i]!];
    }
    return pickMotionCandidate(candidates, this.preference);
  }
}
