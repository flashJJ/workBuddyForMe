/** 舞台四肢微动作的纯时序：低频、单侧、一次短促屈伸后回零。 */

export type LimbFidgetKind = 'hand' | 'openClose' | 'forearm' | 'weight';
export type LimbSide = 'left' | 'right';

export interface LimbFidgetSnapshot {
  kind: LimbFidgetKind;
  side: LimbSide;
  /** 0..1；峰值后立即回落，没有长时间保持 */
  weight: number;
  elapsedMs: number;
}

interface ActiveAction {
  kind: LimbFidgetKind;
  side: LimbSide;
  startedAt: number;
  durationMs: number;
}

export const LIMB_FIDGET = {
  firstDelayMs: 4_000,
  firstJitterMs: 3_000,
  minGapMs: 6_000,
  jitterMs: 6_000,
  handMs: 3_400,
  openCloseMs: 5_000,
  forearmMs: 2_800,
  weightMs: 4_200,
} as const;

const KINDS: readonly LimbFidgetKind[] = ['hand', 'openClose', 'forearm', 'hand', 'weight'];

function smooth(value: number): number {
  const x = Math.max(0, Math.min(1, value));
  return x * x * (3 - 2 * x);
}

export class LimbFidgetSchedule {
  private nextAt: number;
  private active: ActiveAction | null = null;
  private randomState: number;
  private serial = 0;

  constructor(seed = 23, private readonly random: () => number = Math.random) {
    this.randomState = seed >>> 0 || 1;
    this.nextAt = LIMB_FIDGET.firstDelayMs + this.jitter() * LIMB_FIDGET.firstJitterMs;
  }

  private jitter(): number {
    if (this.random !== Math.random) return this.random();
    this.randomState = (Math.imul(this.randomState, 1664525) + 1013904223) >>> 0;
    return this.randomState / 4294967296;
  }

  sample(now: number, blocked: boolean): LimbFidgetSnapshot {
    if (blocked) {
      this.active = null;
      this.nextAt = now + LIMB_FIDGET.minGapMs + this.jitter() * LIMB_FIDGET.jitterMs;
      return { kind: 'hand', side: 'left', weight: 0, elapsedMs: 0 };
    }
    const current = this.active;
    if (current) {
      const elapsed = now - current.startedAt;
      if (elapsed >= current.durationMs) {
        this.active = null;
        this.nextAt = now + LIMB_FIDGET.minGapMs + this.jitter() * LIMB_FIDGET.jitterMs;
      } else {
        return { kind: current.kind, side: current.side,
          weight: actionWeight(elapsed, current.durationMs), elapsedMs: elapsed };
      }
    }
    if (now < this.nextAt) return { kind: 'hand', side: 'left', weight: 0, elapsedMs: 0 };
    const kind = KINDS[this.serial % KINDS.length]!;
    this.serial += 1;
    const side = this.serial % 2 === 0 ? 'right' : 'left';
    const durationMs = kind === 'hand' ? LIMB_FIDGET.handMs
      : kind === 'openClose' ? LIMB_FIDGET.openCloseMs
        : kind === 'forearm' ? LIMB_FIDGET.forearmMs : LIMB_FIDGET.weightMs;
    this.active = { kind, side, startedAt: now, durationMs };
    return { kind, side, weight: 0, elapsedMs: 0 };
  }

  reset(now = 0): void {
    this.active = null;
    this.nextAt = now + LIMB_FIDGET.firstDelayMs + this.jitter() * LIMB_FIDGET.firstJitterMs;
    this.serial = 0;
  }
}

/** 单峰包络：约前 1/3 到达峰值，随后立刻平滑收回，不在顶点停留。 */
export function actionWeight(elapsedMs: number, durationMs: number): number {
  if (elapsedMs <= 0 || elapsedMs >= durationMs) return 0;
  const attack = Math.min(650, durationMs * 0.32);
  if (elapsedMs < attack) return smooth(elapsedMs / attack);
  return smooth((durationMs - elapsedMs) / Math.max(1, durationMs - attack));
}
