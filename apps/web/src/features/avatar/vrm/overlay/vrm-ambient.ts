import {
  pickAmbientBehavior,
  type AmbientBehavior,
  type ProceduralGestureKind,
} from '../../performance/gesture';

export interface AmbientContext {
  sleeping: boolean;
  away: boolean;
  speaking: boolean;
  listening?: boolean;
  scriptBusy: boolean;
  gestureBusy: boolean;
  interactionBusy: boolean;
}

/** 只在真正空闲时允许随机动作；说话/剧本/交互期间不抢占 */
export function canScheduleAmbient(context: AmbientContext): boolean {
  return !context.sleeping && !context.away && !context.speaking && !context.listening
    && !context.scriptBusy && !context.gestureBusy && !context.interactionBusy;
}

/**
 * 环境微行为调度：空闲时每 8–20s 随机眨眼 / 点头 / 歪头 / 瞥视。
 * 本类只做计时与随机；状态由调用方每帧提供，不持有跨会议/跨模型异步回调。
 */
export class VrmAmbient {
  private nextAt = 0;
  private generation = 0;
  private actions = 0;
  private last: { kind: AmbientBehavior; at: number } | null = null;

  constructor(
    private readonly blink: () => void,
    private readonly gesture: (kind: ProceduralGestureKind) => void,
    private readonly random: () => number = Math.random,
  ) {}

  tick(now: number, context: AmbientContext): void {
    if (!canScheduleAmbient(context)) {
      this.nextAt = 0;
      this.generation += 1;
      return;
    }
    if (this.nextAt === 0) {
      this.nextAt = now + 6000 + this.random() * 6000;
      return;
    }
    if (now < this.nextAt) return;
    this.nextAt = now + 8000 + this.random() * 12_000;
    const behavior: AmbientBehavior = pickAmbientBehavior(this.random());
    this.actions += 1;
    this.last = { kind: behavior, at: now };
    if (behavior === 'blink') this.blink();
    else this.gesture(behavior);
  }

  /** 唤醒、切会、换模型或卸载后重新排期，不补做睡眠/停用期间的动作 */
  reset(): void {
    this.nextAt = 0;
    this.generation += 1;
  }

  get epoch(): number { return this.generation; }
  /** v7.7 AC-2：只读遥测，供真机采样证明侧身期间环境动作仍可调度。 */
  get debug(): { epoch: number; actions: number; lastAction: { kind: AmbientBehavior; at: number } | null } {
    return { epoch: this.generation, actions: this.actions, lastAction: this.last ? { ...this.last } : null };
  }
}
