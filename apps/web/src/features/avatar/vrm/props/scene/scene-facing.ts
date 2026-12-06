import { smoothDamp } from '../../../animation/math';
import { sceneSetIdForBehavior } from './scene-sets';

/** v6.18：绑定场景（伏案/用餐等）期间允许的最大侧身角（rad） */
export const SCENE_BOUND_FACING_LIMIT = 0.6;

/**
 * v6.18：角色朝向合成。
 *
 * 绑定场景的行为（如伏案）只允许小幅侧身；背对请求（face-away）在场景结束前
 * 不生效，避免「转身后还趴在桌上」。场景结束后锁平滑释放，背对自然恢复。
 */
export class SceneFacing {
  private facingYaw = 0;
  private facingCurrent = 0;
  private facingDelta = 0;
  private lock = 0;

  setFacing(yaw: number): void {
    this.facingYaw = Number.isFinite(yaw) ? yaw : 0;
  }

  /** v6.18：当前平滑后的舞台朝向（场景道具锚点用，不含自由转身） */
  get current(): number {
    return this.facingCurrent;
  }

  /**
   * v6.18：上一帧实际加到身体上的转向增量（不含 baseRotationY）。
   * 手臂意图的世界方向必须乘同一个增量，否则身体被场景锁住、手臂却跟着
   * 未生效的转身/背对甩到身后（待机伏案期最明显）。
   */
  get delta(): number {
    return this.facingDelta;
  }

  apply(
    behaviorId: string | null,
    baseRotationY: number,
    turnYaw: number,
    extraYaw: number,
    dt: number,
  ): number {
    const bounded = behaviorId !== null && sceneSetIdForBehavior(behaviorId) !== null;
    this.lock = smoothDamp(this.lock, bounded ? 1 : 0, 6, dt);
    const target = bounded
      ? Math.max(-SCENE_BOUND_FACING_LIMIT, Math.min(SCENE_BOUND_FACING_LIMIT, this.facingYaw))
      : this.facingYaw;
    this.facingCurrent = smoothDamp(this.facingCurrent, target, 5, dt);
    this.facingDelta = turnYaw * (1 - this.lock) + extraYaw + this.facingCurrent;
    return baseRotationY + this.facingDelta;
  }
}
