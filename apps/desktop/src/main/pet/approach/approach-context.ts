/**
 * v7.9 Task 5：主进程 approach 请求 → ApproachController 输入的纯适配。
 * 只做坐标/代际组装与暂停信号映射，不写窗口、不读系统状态。
 */
import {
  APPROACH_POSITION_TOLERANCE_DIP,
  type ApproachBeginInput,
  type ApproachDecision,
  type ApproachPauseReason,
  type ApproachPlan,
  type ApproachStateSnapshot,
  type ApproachWindowPosition,
  type DisplayGeometrySnapshot,
  type SpatialTarget,
} from '@wbfm/shared/schemas';
import { PET_ATTENTION_MAX_TTL_MS } from '@wbfm/shared/pet';
import type {
  PetApproachCandidate, PetApproachEvent, PetApproachOrigin, PetRoamingSignalSnapshot,
  PetSpatialContext,
} from '@wbfm/shared/pet';
import { convertRect } from '../../computer/display/display-geometry-math';
import { PET_EDGE_MARGIN, type Rect } from '../pet-state';

export interface ApproachRequestInput {
  target: SpatialTarget;
  roamingAllowed?: boolean;
  /** 会话来源：显式请求缺省 user-request；后台观察可传 background 以受渲染层门控。 */
  origin?: PetApproachOrigin;
  /** v7.9 Task 6：可选多义候选（未知输入，由 coordinator 按会话严格校验后过滤）。 */
  candidates?: unknown;
}

/** 组装主进程只读事件：仅活跃会话携带有效候选；无候选时事件字段与旧版完全一致。 */
export function buildPetApproachEvent(args: {
  ctx: PetSpatialContext;
  generation: number;
  origin: PetApproachOrigin;
  snapshot: ApproachStateSnapshot;
  decision: ApproachDecision | null;
  candidates: readonly PetApproachCandidate[];
}): PetApproachEvent {
  const { ctx, snapshot } = args;
  const active = snapshot.sessionId !== null && snapshot.phase !== 'stopped' && snapshot.phase !== 'idle';
  const candidates = active && args.candidates.length > 0 ? structuredClone([...args.candidates]) : [];
  return {
    windowGeneration: ctx.windowGeneration,
    geometryVersion: ctx.geometryVersion,
    generation: args.generation,
    origin: args.origin,
    display: {
      displayId: ctx.displayId, geometryVersion: ctx.geometryVersion, scaleFactor: ctx.scaleFactor,
    },
    snapshot,
    decision: args.decision,
    ...(candidates.length > 0 ? { candidates } : {}),
  };
}

/** 仅接受白名单 origin；缺省/非法回落 user-request（向后兼容显式请求入口）。 */
export function normalizeApproachOrigin(value: unknown): PetApproachOrigin {
  return value === 'background' ? 'background' : 'user-request';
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

/**
 * 真实 UIA/窗口观察返回 physicalGlobal；按同一 DisplayGeometry 规范化成 dipGlobal 后才进入锚点解析。
 * 任一字段不匹配/换算失败保持原目标，由 resolveApproachAnchor fail-closed。
 */
export function normalizeApproachTarget(
  target: SpatialTarget,
  displayGeometry: DisplayGeometrySnapshot | null | undefined,
): SpatialTarget {
  const rect = target.targetRect;
  if (!rect || rect.space !== 'physicalGlobal' || !displayGeometry) return target;
  const display = displayGeometry.displays.find((candidate) =>
    candidate.displayId === rect.displayId &&
    candidate.geometryVersion === rect.geometryVersion &&
    candidate.geometryVersion === displayGeometry.geometryVersion &&
    candidate.scaleFactor === rect.scaleFactor);
  if (!display) return target;
  try {
    const converted = convertRect(rect, 'physicalGlobal', 'dipGlobal', display);
    return {
      ...target,
      targetRect: {
        ...converted, space: 'dipGlobal', displayId: display.displayId,
        scaleFactor: display.scaleFactor, geometryVersion: display.geometryVersion,
        observedAt: rect.observedAt,
      },
    };
  } catch {
    return target;
  }
}

/** TTL 不超过与 attention/指示共用的上限，避免超长 timer 溢出或两端口径不一致。 */
export function isApproachTtlAllowed(target: SpatialTarget, now: number): boolean {
  return target.expiresAt - target.observedAt <= PET_ATTENTION_MAX_TTL_MS &&
    target.expiresAt - now <= PET_ATTENTION_MAX_TTL_MS;
}

/** 只读接近不升级写信任：仅 actionable=true、同显现代际 dipGlobal 且落在显示器 bounds 内才允许移动。 */
export function isApproachTargetTravelSafe(
  target: SpatialTarget,
  ctx: PetSpatialContext,
  displayGeometry: DisplayGeometrySnapshot | null | undefined,
): boolean {
  const rect = target.targetRect;
  if (target.actionable !== true || !rect || rect.space !== 'dipGlobal' ||
      rect.displayId !== ctx.displayId || rect.geometryVersion !== ctx.geometryVersion ||
      rect.scaleFactor !== ctx.scaleFactor ||
      !(rect.width > 0 && rect.height > 0) ||
      ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) return false;
  const display = displayGeometry?.displays.find((candidate) =>
    candidate.displayId === rect.displayId && candidate.geometryVersion === rect.geometryVersion &&
    candidate.scaleFactor === rect.scaleFactor);
  if (!display) return false;
  const bounds = display.boundsDip;
  return rect.x >= bounds.x && rect.y >= bounds.y &&
    rect.x + rect.width <= bounds.x + bounds.width &&
    rect.y + rect.height <= bounds.y + bounds.height;
}

/** 组装 controller 输入：display 用当前窗口所在显示器 DIP 工作区，movement 绑定当前窗口代际。 */
export function buildApproachBeginInput(args: {
  input: ApproachRequestInput;
  ctx: PetSpatialContext;
  workArea: Rect;
  petSize: { width: number; height: number };
  sequence: number;
  now: number;
  displayGeometry?: DisplayGeometrySnapshot | null;
}): ApproachBeginInput {
  const { input, ctx, workArea, petSize, sequence, now } = args;
  const base = `approach-${ctx.windowGeneration}-${sequence}`;
  const target = normalizeApproachTarget(input.target, args.displayGeometry);
  // 水平内缩与漫游 clamp 的 PET_EDGE_MARGIN 同口径，避免边缘目标到点后因 clamp 被误判 position-mismatch。
  const laneWidth = Math.max(0, workArea.width - PET_EDGE_MARGIN * 2);
  return {
    target,
    approach: {
      display: {
        displayId: ctx.displayId,
        geometryVersion: ctx.geometryVersion,
        scaleFactor: ctx.scaleFactor,
        workAreaDip: {
          x: workArea.x + PET_EDGE_MARGIN, y: workArea.y, width: laneWidth, height: workArea.height,
        },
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
