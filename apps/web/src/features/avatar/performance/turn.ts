/**
 * 连续转身状态（纯状态机，便于单测）。
 *
 * yaw 是相对角色基准朝向的增量；目标统一归一到 [-π, π]，跨 ±π 走最短弧。
 * away 是显式行为/隐私状态，不再由当前角度阈值反推。
 */

import { smoothDamp } from '../animation/math';

/** 转身速度（指数平滑 lambda）：约 1.2s 完成 95% */
export const TURN_LAMBDA = 2.6;
/** 兼容旧引用；新代码不得用 yaw 推断 away。 */
export const TURN_AWAY_THRESHOLD = 0.2;
/** 控制器通常已限制 dt；这里再次封顶，避免隐藏恢复产生大步进。 */
export const TURN_MAX_DT = 0.1;
/** 防止异常大 dt/目标造成瞬时整圈；正常 0→π 的初始速度低于此值。 */
export const TURN_MAX_SPEED = 12;
const SETTLE_EPSILON = 0.001;

export function normalizeTurnAngle(angle: number): number {
  if (!Number.isFinite(angle)) return 0;
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

/** 从 from 到 to 的有向最短角差；π 的平局保留原始差值符号。 */
export function shortestAngleDelta(from: number, to: number): number {
  const raw = to - from;
  const delta = Math.atan2(Math.sin(raw), Math.cos(raw));
  if (Math.abs(Math.abs(delta) - Math.PI) < 1e-9) return raw >= 0 ? Math.PI : -Math.PI;
  return delta;
}

export class TurnState {
  /** 当前转身角（0 = 面向镜头，π = 背对；跨边界归一）。 */
  yaw = 0;
  private target = 0;
  private explicitAway = false;
  private targetGeneration = 0;

  setAway(away: boolean): void {
    this.explicitAway = away;
    this.setTargetYaw(away ? Math.PI : 0);
  }

  get away(): boolean {
    return this.explicitAway;
  }

  get generation(): number {
    return this.targetGeneration;
  }

  get targetYaw(): number {
    return normalizeTurnAngle(this.target);
  }

  get turning(): boolean {
    return Math.abs(shortestAngleDelta(this.yaw, this.targetYaw)) > 0.01;
  }

  /** 设置唯一执行目标；旧 generation 返回 false，不覆盖新目标。 */
  setTargetYaw(yaw: number, generation?: number): boolean {
    if (!Number.isFinite(yaw)) return false;
    if (generation !== undefined) {
      if (!Number.isSafeInteger(generation) || generation < this.targetGeneration) return false;
      this.targetGeneration = generation;
    } else {
      this.targetGeneration += 1;
    }
    const desired = normalizeTurnAngle(yaw);
    this.target = this.yaw + shortestAngleDelta(this.yaw, desired);
    return true;
  }

  /** 释放注意力目标；若仍处于显式背对，则回到 π，否则回 0。 */
  clearTarget(): void {
    this.setTargetYaw(this.explicitAway ? Math.PI : 0);
  }

  update(dt: number): number {
    if (!(Number.isFinite(dt) && dt > 0)) return this.yaw;
    const stepDt = Math.min(dt, TURN_MAX_DT);
    const next = smoothDamp(this.yaw, this.target, TURN_LAMBDA, stepDt);
    const maxStep = TURN_MAX_SPEED * stepDt;
    const limited = this.yaw + Math.max(-maxStep, Math.min(maxStep, next - this.yaw));
    this.yaw = Math.abs(this.target - limited) < SETTLE_EPSILON ? this.target : limited;

    // 同时平移当前值和展开目标，保留二者的短弧差，避免跨 ±π 后绕远路。
    if (this.yaw > Math.PI) {
      this.yaw -= Math.PI * 2;
      this.target -= Math.PI * 2;
    } else if (this.yaw < -Math.PI) {
      this.yaw += Math.PI * 2;
      this.target += Math.PI * 2;
    }
    if (Math.abs(this.target - this.yaw) < SETTLE_EPSILON) this.yaw = this.target;
    return this.yaw;
  }
}
