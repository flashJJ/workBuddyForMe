/**
 * v7.9：approach 单程移动驱动（仅经注入 startMove/stopMove，不直接写窗口）。
 * 负责 activeMovementId 身份、重入控制标记与到位回退判定；不碰桌面输入/激活路由。
 */
import type { ApproachDecision } from '@wbfm/shared/schemas';
import type { PetSpatialContext } from '@wbfm/shared/pet';
import type { Rect } from '../pet-state';
import type { ApproachMoveStart } from './approach-contracts';
import { positionMatchesAnchor } from './approach-context';
import { planApproachMovement, type ApproachMovePlan } from './approach-movement-plan';

export interface ApproachMovementDriverDeps {
  startMove: (move: ApproachMoveStart) => boolean;
  stopMove: (reason: string) => void;
}

export interface ApproachMoveStartResult {
  ok: boolean;
  arriveNow: boolean;
}

export class ApproachMovementDriver {
  private activeMovementId: string | null = null;
  private controlMove = false;

  constructor(private readonly deps: ApproachMovementDriverDeps) {}

  get active(): string | null { return this.activeMovementId; }
  get controlling(): boolean { return this.controlMove; }
  setActive(movementId: string | null): void { this.activeMovementId = movementId; }

  stop(reason: string): void {
    if (!this.activeMovementId) return;
    this.activeMovementId = null;
    this.controlMove = true;
    try { this.deps.stopMove(reason); } finally { this.controlMove = false; }
  }

  plan(
    decision: ApproachDecision, bounds: Rect, ctx: PetSpatialContext,
    petSize: { width: number; height: number },
  ): ApproachMovePlan | null {
    return planApproachMovement({ decision, bounds, ctx, petSize });
  }

  /** 执行单程移动；startMove 拒绝时仅当当前位置已在锚点才视为成功，否则 ok=false。 */
  start(plan: ApproachMovePlan): ApproachMoveStartResult {
    if (plan.arriveNow) {
      this.activeMovementId = plan.movementId;
      return { ok: true, arriveNow: true };
    }
    this.controlMove = true;
    let started = false;
    try {
      started = this.deps.startMove({
        movementId: plan.movementId, pathDip: plan.pathDip, allowedDisplayId: plan.allowedDisplayId,
      });
    } finally {
      this.controlMove = false;
    }
    if (started) {
      this.activeMovementId = plan.movementId;
      return { ok: true, arriveNow: false };
    }
    const arriveNow = positionMatchesAnchor(plan.position, plan.anchor);
    if (!arriveNow) return { ok: false, arriveNow: false };
    this.activeMovementId = plan.movementId;
    return { ok: true, arriveNow: true };
  }
}
