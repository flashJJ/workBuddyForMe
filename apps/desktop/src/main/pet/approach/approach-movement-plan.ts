/**
 * v7.9：approach 移动计划与到达位置的纯计算（无窗口/时钟依赖）。
 * 只做锚点校验、路径与位置组装，不写窗口、不读系统状态。
 */
import type { ApproachDecision, ApproachWindowPosition } from '@wbfm/shared/schemas';
import type { PetSpatialContext } from '@wbfm/shared/pet';
import type { RoamSnapshot } from '../motion/pet-roaming';
import type { Rect } from '../pet-state';
import {
  approachAnchorTopLeft, positionMatchesAnchor, windowPosition, type ApproachPoint,
} from './approach-context';

export interface ApproachPlannedAnchor {
  x: number;
  y: number;
  displayId: string;
  geometryVersion: number;
}

export interface ApproachMovePlan {
  movementId: string;
  anchor: ApproachPlannedAnchor;
  anchorTopLeft: ApproachPoint;
  position: ApproachWindowPosition;
  pathDip: ApproachPoint[];
  allowedDisplayId: string;
  arriveNow: boolean;
}

/** 校验 plan.anchor 与当前窗口显示器/几何代际一致；不合法返回 null，由调用方 fail-closed。 */
export function planApproachMovement(args: {
  decision: ApproachDecision;
  bounds: Rect;
  ctx: PetSpatialContext;
  petSize: { width: number; height: number };
}): ApproachMovePlan | null {
  const movementId = args.decision.movementId;
  if (!movementId) return null;
  const plan = args.decision.plan;
  const anchor = plan && plan.status === 'reachable' ? plan.anchor : null;
  const anchorTopLeft = approachAnchorTopLeft(plan, args.petSize);
  if (!anchor || !anchorTopLeft || anchor.displayId !== args.ctx.displayId ||
      anchor.geometryVersion !== args.ctx.geometryVersion) {
    return null;
  }
  const position = windowPosition(args.bounds, args.ctx);
  return {
    movementId,
    anchor,
    anchorTopLeft,
    position,
    pathDip: [{ x: args.bounds.x, y: args.bounds.y }, anchorTopLeft],
    allowedDisplayId: args.ctx.displayId,
    arriveNow: positionMatchesAnchor(position, anchor),
  };
}

export function arrivalPositionFromRoam(
  snapshot: RoamSnapshot,
  ctx: PetSpatialContext,
  size: { width: number; height: number },
): ApproachWindowPosition {
  return {
    x: snapshot.position.x, y: snapshot.position.y, width: size.width, height: size.height,
    displayId: ctx.displayId, geometryVersion: ctx.geometryVersion,
  };
}
