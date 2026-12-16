import type { OrientationFrame } from '@wbfm/shared/schemas';
import { smoothDamp } from '../../../animation/math';
import { createOrientationFrame } from '../../../performance/attention/orientation-frame';
import type { TurnState } from '../../../performance/turn';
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
  private lockWeight = 0;

  setFacing(yaw: number): void {
    this.facingYaw = Number.isFinite(yaw) ? yaw : 0;
  }

  /** v6.18：当前平滑后的舞台朝向（场景道具锚点用，不含自由转身） */
  get current(): number {
    return this.facingCurrent;
  }

  /** 目标朝向（相对基准）；入座对齐用它判断是否该催下一步 */
  get target(): number {
    return this.facingYaw;
  }

  /** 平滑朝向是否已收敛到目标 */
  get settled(): boolean {
    return Math.abs(this.facingCurrent - this.facingYaw) <= 0.02;
  }

  /** 本帧平滑后的场景锁权重；仅用于 OrientationFrame 审计。 */
  get lock(): number {
    return this.lockWeight;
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
    this.lockWeight = smoothDamp(this.lockWeight, bounded ? 1 : 0, 6, dt);
    const target = bounded
      ? Math.max(-SCENE_BOUND_FACING_LIMIT, Math.min(SCENE_BOUND_FACING_LIMIT, this.facingYaw))
      : this.facingYaw;
    this.facingCurrent = smoothDamp(this.facingCurrent, target, 5, dt);
    this.facingDelta = turnYaw * (1 - this.lockWeight) + extraYaw + this.facingCurrent;
    return baseRotationY + this.facingDelta;
  }
}

export interface OrientationRuntimeInput {
  behaviorId: string | null;
  baseSceneRotationY: number;
  swayYaw: number;
  rootYaw: number;
  dt: number;
  /** 传入 TurnState.update 后的当前自由转身角（相对基准，不是目标角或帧间步进）。 */
  turn: TurnState;
  sceneFacing: SceneFacing;
  attentionYaw?: number | null;
  movementYaw?: number;
  parentWorldYaw?: number | null;
}

/** 每帧只调用一次：推进 turn/SceneFacing 并冻结唯一 OrientationFrame。 */
export class OrientationRuntime {
  private frameId = 0;
  private current: OrientationFrame | null = null;

  get frame(): OrientationFrame | null { return this.current; }

  freeze(input: OrientationRuntimeInput): OrientationFrame {
    const turnYaw = input.turn.update(input.dt);
    input.sceneFacing.apply(
      input.behaviorId, input.baseSceneRotationY, turnYaw,
      input.swayYaw + input.rootYaw, input.dt,
    );
    const frame = createOrientationFrame({
      frameId: ++this.frameId,
      baseSceneRotationY: input.baseSceneRotationY,
      turnYaw,
      sceneFacingCurrent: input.sceneFacing.current,
      sceneFacingLock: input.sceneFacing.lock,
      swayYaw: input.swayYaw,
      rootYaw: input.rootYaw,
      attentionYaw: input.attentionYaw,
      movementYaw: input.movementYaw,
      parentWorldYaw: input.parentWorldYaw,
    });
    this.current = Object.freeze(frame);
    return this.current;
  }
}
