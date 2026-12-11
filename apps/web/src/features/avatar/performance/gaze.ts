/**
 * v3.0 P1：VRM 视线追踪参数（借鉴 Mate-Engine）。
 *
 * 头部水平 26° / 俯仰 16°，脊柱 ±8°；用帧率无关的指数平滑，
 * 避免高刷屏与 30fps 档位下手感不一致。
 */

import * as THREE from 'three';
import { clamp01 } from '../animation/math';

const DEG = Math.PI / 180;

export const GAZE_LIMITS = {
  headYawDeg: 26,
  headPitchDeg: 16,
  spineYawDeg: 8,
} as const;

/** 平滑系数：越大越快（Mate 的头 10 / 脊柱 25） */
export const GAZE_SMOOTH = { head: 10, spine: 25 } as const;

/** 指针离开后多久回正（与 Live2D 微动作同一量级） */
export const GAZE_IDLE_RESET_MS = 2500;

export interface GazeAngles {
  headYaw: number;
  headPitch: number;
  spineYaw: number;
}

/** 指针归一化到 -1..1（越界输入来自舞台/窗口缩放时兜底） */
export function normalizeGaze(nx: number, ny: number): [number, number] {
  return [
    Math.max(-1, Math.min(1, nx)),
    Math.max(-1, Math.min(1, ny)),
  ];
}

/** 归一化指针 → 头部/脊柱弧度（weight 用于交互动作期间淡出）。headPitch 正值 = 低头 */
export function gazeAngles(nx: number, ny: number, weight = 1): GazeAngles {
  const [x, y] = normalizeGaze(nx, ny);
  const w = clamp01(weight);
  const zero = (value: number) => (value === 0 ? 0 : value); // 归一化 -0
  return {
    headYaw: zero(x * w * GAZE_LIMITS.headYawDeg * DEG),
    // 屏幕 y 向下为正 = 低头；rig 的旋转方向由姿态层按骨骼世界轴标定
    headPitch: zero(y * w * GAZE_LIMITS.headPitchDeg * DEG),
    spineYaw: zero(x * w * GAZE_LIMITS.spineYawDeg * DEG),
  };
}

/**
 * 头部俯仰符号标定：VRM0 经 rotateVRM0 后归一化骨骼 +X 指向世界 -X，
 * 绕 +X 正转是抬头；VRM1 则为低头。按头部世界 X 轴返回 +1/-1。
 */
export function rigPitchSign(head: THREE.Object3D): number {
  head.updateWorldMatrix(true, false);
  const q = new THREE.Quaternion();
  head.getWorldQuaternion(q);
  const axis = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
  return axis.x >= 0 ? 1 : -1;
}

export interface SaccadeConfig {
  seed?: number; minIntervalMs?: number; maxIntervalMs?: number;
  durationMs?: number; holdMs?: number; returnMs?: number;
  maxYawRad?: number; maxPitchRad?: number;
}

/** 有界快扫 + 保持 + 回落；纯状态，不直接写骨骼 */
export class GazeSaccadeState {
  private state: number;
  private nextAt = 0; private startAt = 0; private yaw = 0; private pitch = 0; private active = false;
  private readonly config: Required<SaccadeConfig>;
  constructor(config: SaccadeConfig = {}) {
    this.config = { seed: 19, minIntervalMs: 2600, maxIntervalMs: 6200, durationMs: 120,
      holdMs: 900, returnMs: 180, maxYawRad: 0.035, maxPitchRad: 0.014, ...config };
    this.state = this.config.seed >>> 0 || 1;
  }
  private random(): number {
    this.state = (Math.imul(this.state, 1664525) + 1013904223) >>> 0;
    return this.state / 4294967296;
  }
  reset(now = 0): void { this.nextAt = now + this.config.minIntervalMs; this.active = false; this.yaw = 0; this.pitch = 0; }
  update(now: number, dt: number, muted: boolean): { yaw: number; pitch: number } {
    if (muted || !(dt >= 0)) { this.reset(now); return { yaw: 0, pitch: 0 }; }
    if (this.nextAt === 0) this.reset(now);
    if (!this.active && now >= this.nextAt) {
      this.active = true; this.startAt = now;
      this.yaw = (this.random() * 2 - 1) * this.config.maxYawRad;
      this.pitch = (this.random() * 2 - 1) * this.config.maxPitchRad;
    }
    if (!this.active) return { yaw: 0, pitch: 0 };
    const elapsed = now - this.startAt;
    const { durationMs, holdMs, returnMs } = this.config;
    let weight = 1;
    if (elapsed < durationMs) weight = 1 - (1 - Math.max(0, Math.min(1, elapsed / durationMs))) ** 3;
    else if (elapsed < durationMs + holdMs) weight = 1;
    else if (elapsed < durationMs + holdMs + returnMs) weight = 1 - Math.max(0, Math.min(1, (elapsed - durationMs - holdMs) / returnMs));
    else {
      this.active = false; weight = 0;
      this.nextAt = now + this.config.minIntervalMs + this.random() * (this.config.maxIntervalMs - this.config.minIntervalMs);
    }
    return { yaw: this.yaw * weight, pitch: this.pitch * weight };
  }
}
