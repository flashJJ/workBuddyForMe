/**
 * T2.6 自然度层（liveliness）：在「动画 / IK 之后、ROM 之前」给上身叠一层极小偏移。
 *
 * 只做三件事，全部本地计算、不依赖 AI：
 * 1. 呼吸：脊柱/胸/肩的慢速正弦（周期约 3.8s），用力时自动变浅；
 * 2. 不对称：预定义偏移池 + 慢速轮换，避免 LLM/姿势库常见的左右对称；
 * 3. 微小扰动：平滑正弦伪噪声，只作用在非末端骨骼；tension 越高幅度越小。
 *
 * 叠加方式：当前骨骼仍是上一帧最终值时，先回到上一帧基准；若已被 reset、
 * mixer、视线或手臂 pose 改写，则以当前姿态为新基准，绝不盲目撤销旧增量。
 */

import type { BoneQuat, BoneRotation } from '../contracts';
import { clamp01, copyQuat, quatFromEuler, quatMultiply } from '../math';
import type { Skeleton } from '../skeleton';

export interface LivelinessParams {
  /** 紧绷度：0 放松、1 用力（越高呼吸越浅、微扰越小、越对称） */
  tension: number;
  /** 不对称度：0 对称、0.3~0.6 自然 */
  asymmetry: number;
  /** 呼吸叠加权重 0~1 */
  breathMix: number;
  /** 微小扰动权重 0~1 */
  microMotion: number;
}

export const DEFAULT_LIVELINESS: LivelinessParams = {
  tension: 0.25,
  asymmetry: 0.4,
  breathMix: 0.7,
  microMotion: 0.5,
};

export const BREATH_PERIOD_MIN_S = 3.2;
export const BREATH_PERIOD_MAX_S = 5.4;
const BANK_HOLD_S = 14;
const BANK_BLEND_S = 4;
const BONES = ['spine', 'chest', 'leftShoulder', 'rightShoulder', 'leftUpperArm', 'rightUpperArm'] as const;

/** 对称扰动幅度（弧度）；手指/末端不加，避免抓取时飘 */
const NOISE_AMP: Readonly<Record<string, number>> = {
  spine: 0.012,
  chest: 0.01,
  leftShoulder: 0.014,
  rightShoulder: 0.014,
  leftUpperArm: 0.018,
  rightUpperArm: 0.018,
};

/** 预定义不对称池：几组固定的单侧微小偏移，不是随机乱扭 */
const ASYMMETRY_BANK: readonly Partial<Record<string, BoneRotation>>[] = [
  { spine: { z: 0.02 }, leftShoulder: { z: 0.015 }, rightShoulder: { z: -0.01 }, leftUpperArm: { z: 0.012 } },
  { spine: { z: -0.018, y: 0.012 }, leftShoulder: { z: -0.012 }, rightShoulder: { z: 0.018 } },
  { spine: { z: 0.012, y: -0.01 }, leftShoulder: { z: 0.02 }, leftUpperArm: { x: 0.015 } },
];

/** 多个不可通约频率 + 慢包络；同种子可复现，避免固定双正弦节拍 */
function smoothNoise(t: number, seed: number): number {
  const base = Math.sin(t * 0.83 + seed) * 0.42
    + Math.sin(t * 1.37 + seed * 1.7) * 0.28
    + Math.sin(t * 2.13 + seed * 0.43) * 0.18
    + Math.sin(t * 0.31 + seed * 2.1) * 0.12;
  return base * (0.82 + 0.18 * Math.sin(t * 0.17 + seed));
}

function smoothstep(value: number): number {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

export function nextBreathPeriod(random: number, current: number): number {
  const target = BREATH_PERIOD_MIN_S + random * (BREATH_PERIOD_MAX_S - BREATH_PERIOD_MIN_S);
  const bounded = Math.max(BREATH_PERIOD_MIN_S, Math.min(BREATH_PERIOD_MAX_S, target));
  return current + (bounded - current) * 0.18;
}

/**
 * 重心支撑校验：髋部投影到「双脚连线」的距离。
 * 落在半宽内 → 1；超出半个 falloff → 0，中间线性过渡。
 * 只用来衰减不对称强度，不直接改骨骼。
 */
export function supportFactor(
  hipsX: number,
  hipsZ: number,
  leftX: number,
  leftZ: number,
  rightX: number,
  rightZ: number,
  halfWidth = 0.09,
  falloff = 0.14,
): number {
  const dx = rightX - leftX;
  const dz = rightZ - leftZ;
  const lenSq = dx * dx + dz * dz;
  let t = 0;
  if (lenSq > 1e-8) {
    t = clamp01(((hipsX - leftX) * dx + (hipsZ - leftZ) * dz) / lenSq);
  }
  const px = leftX + dx * t;
  const pz = leftZ + dz * t;
  const dist = Math.hypot(hipsX - px, hipsZ - pz);
  if (dist <= halfWidth) return 1;
  return clamp01(1 - (dist - halfWidth) / Math.max(1e-6, falloff));
}

function quatClose(a: BoneQuat, b: BoneQuat): boolean {
  const dot = Math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w);
  return dot >= 1 - 1e-10;
}

export class LivelinessLayer {
  private phase = 0;
  private elapsed = 0;
  private bankIndex = 0;
  private previousBank = 0;
  private bankAt = 0;
  private breathPeriod = 3.8;
  private nextPeriodAt = 4.5;
  private randomState: number;
  private breath = 0;
  private readonly base: BoneQuat = { x: 0, y: 0, z: 0, w: 1 };
  private readonly cur: BoneQuat = { x: 0, y: 0, z: 0, w: 1 };
  private readonly next: BoneQuat = { x: 0, y: 0, z: 0, w: 1 };
  private readonly delta: BoneQuat = { x: 0, y: 0, z: 0, w: 1 };
  private readonly previous = new Map<string, { base: BoneQuat; final: BoneQuat }>();

  constructor(seed = 7) { this.randomState = seed >>> 0 || 1; }

  private random(): number {
    this.randomState = (Math.imul(this.randomState, 1664525) + 1013904223) >>> 0;
    return this.randomState / 4294967296;
  }

  /** 当前呼吸正弦；root Y 等其他写者只读，不另维护相位 */
  get breathWave(): number { return this.breath; }

  /**
   * @param support 0..1 重心支撑系数（`supportFactor` 的结果）
   * @param sleeping 睡眠时保留呼吸、关闭不对称与扰动
   */
  update(
    skeleton: Skeleton,
    params: LivelinessParams,
    dt: number,
    support: number,
    sleeping = false,
    speaking = false,
  ): void {
    if (!(dt > 0)) return;
    const step = Math.min(dt, 0.1);
    this.elapsed += step;
    if (this.elapsed >= this.nextPeriodAt) {
      this.breathPeriod = nextBreathPeriod(this.random(), this.breathPeriod);
      this.nextPeriodAt = this.elapsed + this.breathPeriod * (0.85 + this.random() * 0.3);
    }
    this.phase += (step * Math.PI * 2) / this.breathPeriod;
    if (this.phase > Math.PI * 2) this.phase -= Math.PI * 2;
    if (this.elapsed - this.bankAt >= BANK_HOLD_S) {
      this.bankAt = this.elapsed;
      this.previousBank = this.bankIndex;
      this.bankIndex = (this.bankIndex + 1) % ASYMMETRY_BANK.length;
    }
    const bankMix = smoothstep((this.elapsed - this.bankAt - (BANK_HOLD_S - BANK_BLEND_S)) / BANK_BLEND_S);

    const tension = clamp01(params.tension);
    const speakingFactor = speaking ? 0.62 : 1;
    const breath = clamp01(params.breathMix) * (1 - 0.55 * tension) * speakingFactor;
    const asym = clamp01(params.asymmetry) * clamp01(support) * (1 - 0.5 * tension);
    const noise = clamp01(params.microMotion) * (1 - tension);
    const current = ASYMMETRY_BANK[this.bankIndex] ?? {};
    const previous = ASYMMETRY_BANK[this.previousBank] ?? {};
    const breathWave = Math.sin(this.phase);
    this.breath = breathWave * breath;

    for (const name of BONES) {
      if (!skeleton.has(name)) continue;
      const euler = {
        x: breathWave * (name === 'chest' ? 0.016 : name === 'spine' ? 0.01 : 0) * breath,
        y: 0,
        z: 0,
      };
      if (name === 'leftShoulder') euler.z = breathWave * 0.008 * breath;
      if (name === 'rightShoulder') euler.z = -breathWave * 0.008 * breath;
      if (!sleeping) {
        const a = current[name];
        const old = previous[name];
        if (a || old) {
          euler.x += ((old?.x ?? 0) * (1 - bankMix) + (a?.x ?? 0) * bankMix) * asym;
          euler.y += ((old?.y ?? 0) * (1 - bankMix) + (a?.y ?? 0) * bankMix) * asym;
          euler.z += ((old?.z ?? 0) * (1 - bankMix) + (a?.z ?? 0) * bankMix) * asym;
        }
        const amp = (NOISE_AMP[name] ?? 0) * noise;
        if (amp > 0) {
          euler.x += smoothNoise(this.elapsed + noiseSeed(name), 0.7) * amp;
          euler.y += smoothNoise(this.elapsed + noiseSeed(name), 2.1) * amp * 0.6;
          euler.z += smoothNoise(this.elapsed + noiseSeed(name), 4.3) * amp * 0.8;
        }
      }
      quatFromEuler(this.delta, euler.x, euler.y, euler.z);
      const prior = this.previous.get(name);
      skeleton.read(name, this.cur);
      // 外部 reset/mixer/pose 已改写时，当前值不再是上一帧最终值，不能撤销旧增量。
      const unchanged = prior && quatClose(this.cur, prior.final);
      if (unchanged) copyQuat(this.base, prior.base);
      else copyQuat(this.base, this.cur);
      quatMultiply(this.next, this.base, this.delta);
      skeleton.write(name, this.next);
      if (prior) {
        copyQuat(prior.base, this.base); copyQuat(prior.final, this.next);
      } else {
        this.previous.set(name, { base: copyQuat({ x: 0, y: 0, z: 0, w: 1 }, this.base),
          final: copyQuat({ x: 0, y: 0, z: 0, w: 1 }, this.next) });
      }
    }
  }
}

/** 每根骨骼固定的噪声相位种子（跨会话稳定，避免每次启动抖动模式不同） */
function noiseSeed(name: string): number {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) hash = (hash * 31 + name.charCodeAt(i)) % 997;
  return hash * 0.013;
}
