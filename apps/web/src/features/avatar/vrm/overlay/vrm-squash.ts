import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import {
  TOUCH_SQUASH_MS,
  TOUCH_SQUASH_SCALE_X,
  TOUCH_SQUASH_SCALE_Y,
} from '@wbfm/shared/constants';

/** v6.11：桌宠表演缩放上限（更大尺寸走舞台布局缩放，避免道具比例失真） */
export const MODEL_SCALE_MIN = 0.6;
export const MODEL_SCALE_MAX = 1.3;

function clampModelScale(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(MODEL_SCALE_MAX, Math.max(MODEL_SCALE_MIN, value));
}

/**
 * 触摸 squash 包络 + 表演缩放（从 VrmPoseLayer 外迁）：
 * 在 fit 之后的基础 scale 上叠加「表演倍率」，squash 再叠加在表演倍率之上。
 * 由姿态层在 Step 2 每帧调用；基础 scale 在 fitVrmToCamera 之后重新 capture。
 */
export class VrmSquash {
  private start = 0;
  private readonly baseScale = new THREE.Vector3();
  /** v6.11：表演倍率（相对 fit 基准） */
  private performance = 1;
  private transition: { from: number; to: number; start: number; durationMs: number } | null = null;

  constructor(private readonly vrm: VRM) {}

  /** 当前表演倍率（1 = 常规尺寸） */
  get scale(): number {
    return this.performance;
  }

  /** v6.18：不含触摸 squash 的角色世界缩放（fit 基准 × 表演倍率），供场景道具跟随 */
  get sceneScale(): number {
    return this.baseScale.x * this.performance;
  }

  /**
   * @param fromFit true = 刚跑完 fitVrmToCamera（scene.scale 已是新基准，不含表演倍率）；
   *   false = 其他路径（如 Q 版切换）重新捕获，需要把当前表演倍率除掉。
   */
  captureBase(fromFit = false): void {
    this.baseScale.copy(this.vrm.scene.scale);
    if (!fromFit) this.baseScale.divideScalar(this.performance || 1);
    this.writeScale();
  }

  /**
   * v6.11：设置表演倍率；durationMs=0 立即生效。
   * 只改 vrm.scene 的 scale，不改包围盒/骨骼，手持与场景道具随根节点一起缩放。
   */
  setScale(to: number, durationMs = 800): void {
    const target = clampModelScale(to);
    if (durationMs <= 0) {
      this.performance = target;
      this.transition = null;
      this.writeScale();
      return;
    }
    this.transition = { from: this.performance, to: target, start: performance.now(), durationMs };
  }

  play(): void {
    this.start = performance.now();
  }

  update(): void {
    this.tickScale();
    if (this.start === 0) return;
    const t = (performance.now() - this.start) / TOUCH_SQUASH_MS;
    if (t >= 1) {
      this.start = 0;
      this.writeScale();
      return;
    }
    const envelope = Math.sin(t * Math.PI);
    const sx = 1 + (TOUCH_SQUASH_SCALE_X - 1) * envelope;
    const sy = 1 - (1 - TOUCH_SQUASH_SCALE_Y) * envelope;
    this.writeScale(sx, sy);
  }

  /** 表演倍率过渡（ease-in-out），每帧推进一次 */
  private tickScale(): void {
    const tr = this.transition;
    if (!tr) return;
    const t = Math.min(1, (performance.now() - tr.start) / Math.max(1, tr.durationMs));
    const eased = t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2;
    this.performance = tr.from + (tr.to - tr.from) * eased;
    if (t >= 1) this.transition = null;
    this.writeScale();
  }

  private writeScale(sx = 1, sy = sx): void {
    const p = this.performance;
    this.vrm.scene.scale.set(this.baseScale.x * p * sx, this.baseScale.y * p * sy, this.baseScale.z * p);
  }
}
