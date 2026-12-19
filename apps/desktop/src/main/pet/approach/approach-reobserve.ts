/**
 * v7.9 Task 5/6 P2：到达前只读 reobserve 的最小契约与严格校验。
 * 只读观察仅用于复核原目标身份/几何/可见性；不替换 session 目标、不升级 actionable、
 * 不生成写/激活路由。任一字段不匹配按明确 reason 取消，由 coordinator 走既有取消语义。
 */
import {
  APPROACH_POSITION_TOLERANCE_DIP,
  type DisplayGeometrySnapshot,
  type SpatialRect,
  type SpatialTarget,
  type TargetVerificationState,
} from '@wbfm/shared/schemas';
import { PET_ATTENTION_MAX_TTL_MS, type PetSpatialContext } from '@wbfm/shared/pet';
import { normalizeApproachTarget } from './approach-context';

export type ApproachReobservePhase = 'pre-move' | 'pre-arrival';

export interface ApproachReobserveRequest {
  /** 当前会话已规范化的目标（不得修改原目标或升级信任）。 */
  target: SpatialTarget;
  displayGeometry: DisplayGeometrySnapshot | null;
  windowGeneration: number;
  sessionId: string;
  epoch: number;
  movementId: string | null;
  phase: ApproachReobservePhase;
  now: number;
}

export type ApproachObservationOcclusion = 'visible' | 'occluded' | 'partial' | 'unknown';

export interface ApproachTargetObservation {
  available: boolean;
  reason?: string;
  targetId?: string;
  providerIdentity?: SpatialTarget['providerIdentity'] | null;
  observationGeneration?: number;
  verificationState?: TargetVerificationState;
  occlusion?: ApproachObservationOcclusion;
  /** 只读观察得到的矩形；支持 physicalGlobal（按同一 DisplayGeometry 规范化）或 dipGlobal。 */
  rect?: SpatialRect | null;
  display?: {
    displayId: string;
    geometryVersion: number;
    scaleFactor: number;
  } | null;
  observedAt?: number;
  expiresAt?: number;
  /** 只读观察 provider 通常输出 false；仅作信息，绝不用于升级原目标。 */
  actionable?: boolean;
  confidence?: number;
}

export type ApproachReobserveFn = (
  request: ApproachReobserveRequest,
) => ApproachTargetObservation | Promise<ApproachTargetObservation>;

export type ApproachReobserveFailureReason =
  | 'reobserve-failed'
  | 'target-expired'
  | 'target-unavailable'
  | 'window-unavailable'
  | 'target-mismatch'
  | 'stale-target-generation'
  | 'stale-observation'
  | 'target-unverified'
  | 'target-occluded'
  | 'display-geometry-changed'
  | 'target-out-of-bounds'
  | 'target-moved'
  | 'unsupported-provider';

export type ApproachReobserveCheck =
  | { ok: true; observation: ApproachTargetObservation }
  | { ok: false; reason: ApproachReobserveFailureReason };

const fail = (reason: ApproachReobserveFailureReason): ApproachReobserveCheck => ({ ok: false, reason });

function unavailableReason(reason: unknown): ApproachReobserveFailureReason {
  if (reason === 'target-expired') return 'target-expired';
  if (reason === 'window-not-available' || reason === 'window-closed' || reason === 'window-unavailable') {
    return 'window-unavailable';
  }
  if (reason === 'identity-mismatch' || reason === 'identity-missing') return 'target-mismatch';
  if (reason === 'unsupported-provider') return 'unsupported-provider';
  if (reason === 'reobserve-failed') return 'reobserve-failed';
  return 'target-unavailable';
}

function sameProviderIdentity(
  expected: SpatialTarget['providerIdentity'],
  observed: unknown,
): boolean {
  if (!observed || typeof observed !== 'object' || Array.isArray(observed)) return false;
  const a = expected as unknown as Record<string, unknown>;
  const b = observed as Record<string, unknown>;
  if (a.provider !== b.provider) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if (a[key] !== b[key]) return false;
  }
  return true;
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function validObservedRect(rect: SpatialRect | null | undefined): rect is SpatialRect {
  if (!rect || typeof rect !== 'object') return false;
  return [rect.x, rect.y, rect.width, rect.height].every(finiteNumber) &&
    rect.width > 0 && rect.height > 0;
}

/** 校验只读复核结果与原目标/当前显示几何/会话窗口上下文一致；fail-closed 返回明确原因。 */
export function checkApproachReobservation(input: {
  target: SpatialTarget;
  ctx: PetSpatialContext;
  displayGeometry: DisplayGeometrySnapshot | null;
  observation: unknown;
  now: number;
}): ApproachReobserveCheck {
  const { target, ctx, displayGeometry, now } = input;
  if (!finiteNumber(now)) return fail('reobserve-failed');
  if (target.expiresAt <= now) return fail('target-expired');
  const raw = input.observation;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail('reobserve-failed');
  const observation = raw as ApproachTargetObservation;
  if (observation.available !== true) return fail(unavailableReason(observation.reason));
  if (observation.expiresAt !== undefined) {
    if (!finiteNumber(observation.expiresAt)) return fail('reobserve-failed');
    if (observation.expiresAt <= now) return fail('target-expired');
  }
  if (observation.observedAt !== undefined) {
    if (!finiteNumber(observation.observedAt) || observation.observedAt < 0) return fail('reobserve-failed');
    if (observation.observedAt > now) return fail('reobserve-failed');
    if (observation.observedAt < target.observedAt) return fail('stale-observation');
    if (now - observation.observedAt > PET_ATTENTION_MAX_TTL_MS) return fail('stale-observation');
  }
  if (observation.targetId !== undefined && observation.targetId !== target.targetId) {
    return fail('target-mismatch');
  }
  if (!sameProviderIdentity(target.providerIdentity, observation.providerIdentity)) {
    return fail('target-mismatch');
  }
  if (observation.observationGeneration !== undefined) {
    if (typeof observation.observationGeneration !== 'number' ||
        !Number.isInteger(observation.observationGeneration) || observation.observationGeneration < 0) {
      return fail('reobserve-failed');
    }
    if (observation.observationGeneration < target.observationGeneration) {
      return fail('stale-target-generation');
    }
  }
  // 遮挡/可见性先于 verificationState 判定，保留更明确的失败原因；未提供 occlusion 按旧响应兼容视为未知不阻断。
  if (observation.occlusion !== undefined && observation.occlusion !== 'visible') {
    return fail('target-occluded');
  }
  if (observation.verificationState !== 'verified') return fail('target-unverified');

  const expectedRect = target.targetRect;
  if (!expectedRect || expectedRect.space !== 'dipGlobal') return fail('display-geometry-changed');
  if (ctx.displayId !== expectedRect.displayId ||
      ctx.geometryVersion !== expectedRect.geometryVersion ||
      ctx.scaleFactor !== expectedRect.scaleFactor) return fail('display-geometry-changed');
  if (!validObservedRect(observation.rect)) return fail('target-unverified');
  if (observation.rect.space !== 'physicalGlobal' && observation.rect.space !== 'dipGlobal') {
    return fail('target-unverified');
  }

  const probe: SpatialTarget = {
    ...target,
    providerIdentity: target.providerIdentity,
    verificationState: 'verified',
    actionable: false,
    confidence: finiteNumber(observation.confidence) ? observation.confidence : target.confidence,
    targetRect: observation.rect,
    approachAnchor: null,
    observedAt: target.observedAt,
    expiresAt: target.expiresAt,
  };
  const normalized = normalizeApproachTarget(probe, displayGeometry);
  const observedRect = normalized.targetRect;
  if (!observedRect || observedRect.space !== 'dipGlobal') return fail('display-geometry-changed');
  if (observedRect.displayId !== expectedRect.displayId ||
      observedRect.geometryVersion !== expectedRect.geometryVersion ||
      observedRect.scaleFactor !== expectedRect.scaleFactor) return fail('display-geometry-changed');
  const observedDisplay = observation.display;
  if (observedDisplay !== undefined && observedDisplay !== null) {
    if (observedDisplay.displayId !== expectedRect.displayId ||
        observedDisplay.geometryVersion !== expectedRect.geometryVersion ||
        observedDisplay.scaleFactor !== expectedRect.scaleFactor) {
      return fail('display-geometry-changed');
    }
  }
  const display = displayGeometry?.displays.find((candidate) =>
    candidate.displayId === expectedRect.displayId &&
    candidate.geometryVersion === expectedRect.geometryVersion &&
    candidate.scaleFactor === expectedRect.scaleFactor &&
    candidate.geometryVersion === displayGeometry.geometryVersion);
  if (!display) return fail('display-geometry-changed');
  const bounds = display.boundsDip;
  if (observedRect.x < bounds.x || observedRect.y < bounds.y ||
      observedRect.x + observedRect.width > bounds.x + bounds.width ||
      observedRect.y + observedRect.height > bounds.y + bounds.height) {
    return fail('target-out-of-bounds');
  }
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    if (Math.abs(observedRect[key] - expectedRect[key]) > APPROACH_POSITION_TOLERANCE_DIP) {
      return fail('target-moved');
    }
  }
  return { ok: true, observation };
}
