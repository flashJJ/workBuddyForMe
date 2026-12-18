/** v7.9 Task 5：ApproachController 的纯契约、输入守卫与代际判伪辅助（无状态、无窗口/时钟依赖）。 */
import type { ApproachPlan } from '../../media/spatial/approach-anchor';
import type { ApproachAnchor, SpatialTarget } from '../../media/spatial/target';
import type { PerformanceIntent } from '../intent';
import type { SpatialApproachOptions } from './spatial-approach';
import { SPATIAL_MOVE_SOURCES, type SpatialIntentContext, type SpatialMoveSource } from './spatial-types';

export const APPROACH_POSITION_TOLERANCE_DIP = 4;

export interface ApproachWindowPosition {
  x: number; y: number; width: number; height: number;
  displayId?: string; geometryVersion?: number;
}

export interface ApproachMoveBinding {
  movementId: string;
  windowGeneration: number;
  movementSource?: SpatialMoveSource;
  pathDip?: readonly { x: number; y: number }[];
  speedDip?: number;
  allowedDisplayId?: string | null;
}

export interface ApproachBeginInput {
  target: unknown;
  approach: SpatialApproachOptions;
  context: SpatialIntentContext;
  movement: ApproachMoveBinding;
}

export interface ApproachCorrelation {
  sessionId?: string;
  epoch?: number;
  targetId?: string;
  observationGeneration?: number;
  movementId?: string;
  windowGeneration?: number;
}

export interface ApproachArrivalCallback extends ApproachCorrelation {
  movementId: string;
  windowGeneration: number;
  position?: ApproachWindowPosition;
}

export interface ApproachObservationOptions { now?: number; correlation?: ApproachCorrelation }

export const APPROACH_PAUSE_REASONS = ['locked', 'sleeping', 'meeting', 'privacy', 'fullscreen', 'user-paused'] as const;
export type ApproachPauseReason = (typeof APPROACH_PAUSE_REASONS)[number];
export type ApproachPhase = 'idle' | 'approaching' | 'looking' | 'arrived' | 'indicating' | 'stopped';
export type ApproachOutcome = 'approach' | 'look' | 'arrived' | 'indicate' | 'recorded' | 'rejected' | 'stopped';

export interface ApproachIndication {
  targetId: string; observationGeneration: number; epoch: number;
  sessionId: string; activityId: string;
  anchor: ApproachAnchor; gaze: { targetX: number; targetY: number };
}

export interface ApproachDecision {
  outcome: ApproachOutcome; accepted: boolean; phase: ApproachPhase; reason: string;
  epoch: number; sessionId: string | null; activityId: string | null;
  targetId: string | null; observationGeneration: number | null;
  movementId: string | null; windowGeneration: number | null;
  plan: ApproachPlan | null; indication: ApproachIndication | null;
  intents: readonly PerformanceIntent[]; warnings: readonly string[];
}

export interface ApproachStateSnapshot {
  phase: ApproachPhase; epoch: number; sessionId: string | null; activityId: string | null;
  target: SpatialTarget | null; plan: ApproachPlan | null; indication: ApproachIndication | null;
  movementId: string | null; windowGeneration: number | null;
  lastPosition: ApproachWindowPosition | null; stopReason: string | null;
  intents: readonly PerformanceIntent[];
}

export interface StoredSession {
  epoch: number; sessionId: string; intentId: string; activityId: string;
  movementId: string; windowGeneration: number;
  target: SpatialTarget; plan: ApproachPlan; approach: SpatialApproachOptions;
  context: SpatialIntentContext; binding: ApproachMoveBinding;
  phase: 'approaching' | 'looking' | 'arrived' | 'indicating';
  intents: PerformanceIntent[];
  lastPosition: ApproachWindowPosition | null;
  indication: ApproachIndication | null;
  lastNow: number;
}

export const clone = <T>(value: T): T => structuredClone(value);
export const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
export const identityKey = (target: SpatialTarget): string => JSON.stringify(target.providerIdentity);

function validRect(area: { x: number; y: number; width: number; height: number } | null | undefined): boolean {
  return Boolean(area && finite(area.x) && finite(area.y) && finite(area.width) && finite(area.height) &&
    area.width > 0 && area.height > 0);
}

export function validApproach(approach: SpatialApproachOptions | null | undefined): approach is SpatialApproachOptions {
  if (!approach || typeof approach !== 'object') return false;
  const { display, petSize } = approach;
  if (!display || typeof display !== 'object' || typeof display.displayId !== 'string' || !display.displayId.trim() ||
      !Number.isInteger(display.geometryVersion) || display.geometryVersion < 0 ||
      !finite(display.scaleFactor) || display.scaleFactor <= 0 || !validRect(display.workAreaDip)) return false;
  if (!petSize || typeof petSize !== 'object' || !finite(petSize.width) || !finite(petSize.height) ||
      petSize.width <= 0 || petSize.height <= 0) return false;
  if (typeof approach.roamingAllowed !== 'boolean') return false;
  if (approach.gapDip !== undefined && (!finite(approach.gapDip) || approach.gapDip < 0)) return false;
  if (approach.clearRadiusDip !== undefined && (!finite(approach.clearRadiusDip) || approach.clearRadiusDip < 0)) return false;
  return true;
}

export function validBinding(binding: ApproachMoveBinding | null | undefined): binding is ApproachMoveBinding {
  if (!binding || typeof binding !== 'object') return false;
  if (typeof binding.movementId !== 'string' || !binding.movementId.trim()) return false;
  if (!Number.isInteger(binding.windowGeneration) || binding.windowGeneration < 0) return false;
  if (binding.movementSource !== undefined &&
      !(SPATIAL_MOVE_SOURCES as readonly string[]).includes(binding.movementSource)) return false;
  if (binding.speedDip !== undefined && (!finite(binding.speedDip) || binding.speedDip < 0)) return false;
  if (binding.pathDip !== undefined && (!Array.isArray(binding.pathDip) ||
      binding.pathDip.some((point) => !point || !finite(point.x) || !finite(point.y)))) return false;
  if (binding.allowedDisplayId !== undefined && binding.allowedDisplayId !== null &&
      (typeof binding.allowedDisplayId !== 'string' || !binding.allowedDisplayId.trim())) return false;
  return true;
}

export function validPosition(position: unknown): position is ApproachWindowPosition {
  if (!position || typeof position !== 'object') return false;
  const p = position as ApproachWindowPosition;
  if (![p.x, p.y, p.width, p.height].every((value) => finite(value))) return false;
  if (p.width <= 0 || p.height <= 0) return false;
  if (p.displayId !== undefined && (typeof p.displayId !== 'string' || !p.displayId.trim())) return false;
  if (p.geometryVersion !== undefined && (!Number.isInteger(p.geometryVersion) || p.geometryVersion < 0)) return false;
  return true;
}

/** 旧 session/旧目标/旧 movement 的 Promise 或回调一律返回拒绝原因；无关联字段则视为当前调用。 */
export function correlationMismatch(session: StoredSession, correlation?: ApproachCorrelation): string | null {
  if (!correlation) return null;
  if (correlation.sessionId !== undefined && correlation.sessionId !== session.sessionId) return 'stale-session';
  if (correlation.epoch !== undefined && correlation.epoch !== session.epoch) return 'stale-session';
  if (correlation.targetId !== undefined && correlation.targetId !== session.target.targetId) return 'target-mismatch';
  if (correlation.observationGeneration !== undefined &&
      correlation.observationGeneration !== session.target.observationGeneration) return 'stale-target-generation';
  if (correlation.movementId !== undefined && correlation.movementId !== session.movementId) return 'stale-movement';
  if (correlation.windowGeneration !== undefined && correlation.windowGeneration !== session.windowGeneration) {
    return 'stale-window-generation';
  }
  return null;
}

/** 只有实际窗口底部中心、显示几何与计划锚点一致（容差内）才允许进入指示。 */
export function positionMatches(session: StoredSession, position: ApproachWindowPosition): boolean {
  const plan = session.plan;
  if (plan.status !== 'reachable' || !plan.anchor) return false;
  if (position.displayId !== undefined && position.displayId !== plan.anchor.displayId) return false;
  if (position.geometryVersion !== undefined && position.geometryVersion !== plan.anchor.geometryVersion) return false;
  const centerX = position.x + position.width / 2;
  const bottom = position.y + position.height;
  return Math.abs(centerX - plan.anchor.x) <= APPROACH_POSITION_TOLERANCE_DIP &&
    Math.abs(bottom - plan.anchor.y) <= APPROACH_POSITION_TOLERANCE_DIP;
}
