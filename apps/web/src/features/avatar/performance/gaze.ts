/**
 * v3.0 P1：VRM 视线追踪参数（借鉴 Mate-Engine）。
 *
 * 头部水平 26° / 俯仰 16°，脊柱 ±8°；用帧率无关的指数平滑，
 * 避免高刷屏与 30fps 档位下手感不一致。
 */

import * as THREE from 'three';
import { clamp01 } from '../animation/math';
import { shortestAngleDelta } from './turn';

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

export interface ViewportDirectionInput {
  /** 目标相对视口中心的 CSS 像素偏移；y 向下为正。 */
  offsetX: number;
  offsetY: number;
  viewportWidth: number;
  viewportHeight: number;
  /** 相机垂直视场角（rad）；缺省 35°，仅用于调试近似。 */
  verticalFov?: number;
}

/** 视口偏移 → 相机方向角；不处理显示器原点/DPI，那些由 Task 2 先归一化。 */
export function viewportDirectionToYawPitch(input: ViewportDirectionInput): { yaw: number; pitch: number } | null {
  const { offsetX, offsetY, viewportWidth, viewportHeight } = input;
  if (![offsetX, offsetY, viewportWidth, viewportHeight].every(Number.isFinite)) return null;
  if (!(viewportWidth > 0) || !(viewportHeight > 0)) return null;
  const vFov = input.verticalFov ?? 35 * DEG;
  if (!(vFov > 0) || vFov >= Math.PI) return null;
  const focal = viewportHeight / (2 * Math.tan(vFov / 2));
  return {
    yaw: Math.atan2(offsetX, focal),
    pitch: Math.atan2(offsetY, focal),
  };
}

export interface AttentionAngleInput {
  /** 目标在宠物当前参考系中的方向；rad，0 = 正面。 */
  targetYaw: number;
  targetPitch?: number;
  /** 当前已经由身体承担的转身量。 */
  bodyYaw?: number;
  weight?: number;
  lookAtAvailable?: boolean;
  headAvailable?: boolean;
  /** 场景/姿态对自由身体 yaw 的上限；缺省表示可转到 ±π。 */
  bodyYawLimit?: number;
}

export interface AttentionAngles extends GazeAngles {
  capability: 'full-body' | 'head-only' | 'eye-only' | 'degraded';
  /** 当前 bodyYaw 下，头颈合计未能承担的剩余角；身体继续转动后可消失。 */
  truncated: boolean;
  /** 受身体限制且超过身体+脊柱+头部总补偿范围，最终也无法完整面向。 */
  bodyUnreachable: boolean;
}

/** 身体先承担大角度，脊柱/头颈只补偿剩余角；不修改会议 speaker/focus。 */
export function attentionAngles(input: AttentionAngleInput): AttentionAngles {
  const weight = clamp01(input.weight ?? 1);
  const lookAt = input.lookAtAvailable !== false;
  const head = input.headAvailable !== false;
  if (!Number.isFinite(input.targetYaw) || weight === 0 || (!lookAt && !head)) {
    return { headYaw: 0, headPitch: 0, spineYaw: 0, capability: 'degraded', truncated: false, bodyUnreachable: false };
  }
  const bodyYaw = Number.isFinite(input.bodyYaw) ? input.bodyYaw! : 0;
  const remaining = shortestAngleDelta(bodyYaw, input.targetYaw);
  const spineLimit = GAZE_LIMITS.spineYawDeg * DEG;
  const headLimit = GAZE_LIMITS.headYawDeg * DEG;
  const spineYaw = head ? Math.max(-spineLimit, Math.min(spineLimit, remaining * weight)) : 0;
  const headRemaining = remaining - spineYaw;
  const headYaw = head ? Math.max(-headLimit, Math.min(headLimit, headRemaining * weight)) : 0;
  const pitchLimit = GAZE_LIMITS.headPitchDeg * DEG;
  const requestedPitch = Number.isFinite(input.targetPitch) ? input.targetPitch! : 0;
  const headPitch = head ? Math.max(-pitchLimit, Math.min(pitchLimit, requestedPitch * weight)) : 0;
  const truncated = Math.abs(remaining - spineYaw - headYaw) > 0.01;
  const limit = input.bodyYawLimit;
  const validLimit = limit !== undefined && Number.isFinite(limit) && limit >= 0;
  const targetDistance = Math.abs(shortestAngleDelta(0, input.targetYaw));
  const reachableBody = validLimit ? Math.min(targetDistance, limit!) : targetDistance;
  const compensation = (head ? spineLimit + headLimit : 0);
  const bodyUnreachable = validLimit && targetDistance > reachableBody + compensation + 0.01;
  const capability = bodyUnreachable || (!lookAt && !head)
    ? 'degraded'
    : !head && lookAt ? 'eye-only' : !lookAt && head ? 'head-only' : 'full-body';
  return { headYaw, headPitch, spineYaw, capability, truncated, bodyUnreachable };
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
