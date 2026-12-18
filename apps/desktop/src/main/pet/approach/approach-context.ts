/**
 * v7.9 Task 5：主进程 approach 请求 → ApproachController 输入的纯适配。
 * 只做坐标/代际组装与暂停信号映射，不写窗口、不读系统状态。
 */
import {
  APPROACH_POSITION_TOLERANCE_DIP,
  type ApproachBeginInput,
  type ApproachPauseReason,
  type ApproachPlan,
  type ApproachWindowPosition,
  type SpatialTarget,
} from '@wbfm/shared/schemas';
import type { PetRoamingSignalSnapshot, PetSpatialContext } from '@wbfm/shared/pet';
import type { Rect } from '../pet-state';

export interface ApproachRequestInput {
  target: SpatialTarget;
  roamingAllowed?: boolean;
}

export interface ApproachPoint { x: number; y: number }

export function readApproachPauseReason(
  signals: PetRoamingSignalSnapshot,
  privacyActive: boolean,
): ApproachPauseReason | null {
  if (signals.locked) return 'locked';
  if (signals.suspended) return 'sleeping';
  if (privacyActive) return 'privacy';
  if (signals.meeting || signals.presentation) return 'meeting';
  if (signals.fullscreen === true) return 'fullscreen';
  return null;
}

/** 复用漫游主管暂停原因（锁屏/睡眠/会议/演示/全屏）→ approach 会话暂停原因。 */
export function mapRoamPauseReason(reason: string | null | undefined): ApproachPauseReason | null {
  switch (reason) {
    case 'locked': return 'locked';
    case 'suspended': return 'sleeping';
    case 'privacy': return 'privacy';
    case 'meeting':
    case 'presentation': return 'meeting';
    case 'fullscreen':
    case 'fullscreen-unknown': return 'fullscreen';
    case 'manual': return 'user-paused';
    default: return null;
  }
}

/** 组装 controller 输入：display 用当前窗口所在显示器 DIP 工作区，movement 绑定当前窗口代际。 */
export function buildApproachBeginInput(args: {
  input: ApproachRequestInput;
  ctx: PetSpatialContext;
  workArea: Rect;
  petSize: { width: number; height: number };
  sequence: number;
  now: number;
}): ApproachBeginInput {
  const { input, ctx, workArea, petSize, sequence, now } = args;
  const base = `approach-${ctx.windowGeneration}-${sequence}`;
  return {
    target: input.target,
    approach: {
      display: {
        displayId: ctx.displayId,
        geometryVersion: ctx.geometryVersion,
        scaleFactor: ctx.scaleFactor,
        workAreaDip: { x: workArea.x, y: workArea.y, width: workArea.width, height: workArea.height },
      },
      petSize: { width: petSize.width, height: petSize.height },
      roamingAllowed: input.roamingAllowed === true,
    },
    context: {
      intentId: base, activityId: base, generation: ctx.windowGeneration,
      createdAt: now, now, source: 'desktop',
    },
    movement: {
      movementId: base, windowGeneration: ctx.windowGeneration,
      movementSource: 'roam', allowedDisplayId: ctx.displayId,
    },
  };
}

export function windowPosition(bounds: Rect, ctx: PetSpatialContext): ApproachWindowPosition {
  return {
    x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height,
    displayId: ctx.displayId, geometryVersion: ctx.geometryVersion,
  };
}

/** plan.anchor 为角色窗口底部中心；迁移路径使用窗口左上角。 */
export function approachAnchorTopLeft(
  plan: ApproachPlan | null | undefined,
  petSize: { width: number; height: number },
): ApproachPoint | null {
  if (!plan || plan.status !== 'reachable' || !plan.anchor) return null;
  const { anchor } = plan;
  if (![anchor.x, anchor.y].every(Number.isFinite)) return null;
  return { x: Math.round(anchor.x - petSize.width / 2), y: Math.round(anchor.y - petSize.height) };
}

export function positionMatchesAnchor(
  position: ApproachWindowPosition,
  anchor: { x: number; y: number; displayId: string; geometryVersion: number },
): boolean {
  if (position.displayId !== undefined && position.displayId !== anchor.displayId) return false;
  if (position.geometryVersion !== undefined && position.geometryVersion !== anchor.geometryVersion) return false;
  const centerX = position.x + position.width / 2;
  const bottom = position.y + position.height;
  return Math.abs(centerX - anchor.x) <= APPROACH_POSITION_TOLERANCE_DIP &&
    Math.abs(bottom - anchor.y) <= APPROACH_POSITION_TOLERANCE_DIP;
}
