/**
 * v7.9 Task 6：只读观察结果 → 外部失效 reason 的保守映射（纯函数，无 IO/定时器）。
 * 误判优先于漏报：探针限制/权限/畸形响应一律 unknown，不触发失效信号。
 */
import {
  APPROACH_POSITION_TOLERANCE_DIP,
  type DisplayGeometrySnapshot,
  type SpatialRect,
  type SpatialTarget,
} from '@wbfm/shared/schemas';
import type { PetApproachExternalInvalidationReason, PetSpatialContext } from '@wbfm/shared/pet';
import { checkApproachReobservation, type ApproachTargetObservation } from '../approach-reobserve';

const WINDOW_CLOSED_REASONS: ReadonlySet<string> = new Set([
  'window-not-available', 'window-closed', 'window-unavailable',
]);
const TARGET_GONE_REASONS: ReadonlySet<string> = new Set([
  'target-not-found', 'identity-mismatch', 'target-moved', 'target-out-of-bounds',
]);

export type ApproachExternalObservationOutcome =
  | { kind: 'ok' }
  | { kind: 'reason'; reason: PetApproachExternalInvalidationReason }
  | { kind: 'unknown' };

const unknown: ApproachExternalObservationOutcome = { kind: 'unknown' };
const ok: ApproachExternalObservationOutcome = { kind: 'ok' };

function reason(value: PetApproachExternalInvalidationReason): ApproachExternalObservationOutcome {
  return { kind: 'reason', reason: value };
}

function asObservation(raw: unknown): ApproachTargetObservation | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return raw as ApproachTargetObservation;
}

/**
 * 轮询映射：仅接受明确窗口关闭/遮挡/目标消失证据；其它失败（权限、截断、自绘、畸形）不判失效。
 * 是否连续确认由 monitor 的 confirmCount 控制。
 */
export function classifyPollObservation(raw: unknown): ApproachExternalObservationOutcome {
  const obs = asObservation(raw);
  if (!obs) return unknown;
  if (obs.available === false) {
    const reasonCode = typeof obs.reason === 'string' ? obs.reason : '';
    if (WINDOW_CLOSED_REASONS.has(reasonCode)) return reason('window-closed');
    if (TARGET_GONE_REASONS.has(reasonCode)) return reason('scroll-gone');
    return unknown;
  }
  if (obs.available !== true) return unknown;
  if (obs.occlusion === 'occluded' || obs.occlusion === 'partial') return reason('occluded');
  if (obs.occlusion !== undefined && obs.occlusion !== 'visible') return unknown;
  if (obs.verificationState === 'verified') return ok;
  return unknown;
}

function validRect(rect: SpatialRect | null | undefined): rect is SpatialRect {
  if (!rect || typeof rect !== 'object') return false;
  return [rect.x, rect.y, rect.width, rect.height].every((value) =>
    typeof value === 'number' && Number.isFinite(value)) && rect.width > 0 && rect.height > 0;
}

function buildRecheckContext(target: SpatialTarget, displayGeometry: DisplayGeometrySnapshot, now: number): PetSpatialContext {
  const rect = target.targetRect;
  return {
    windowGeneration: 0,
    x: 0, y: 0, width: 1, height: 1,
    displayId: rect?.displayId ?? '',
    geometryVersion: rect?.geometryVersion ?? displayGeometry.geometryVersion,
    scaleFactor: rect?.scaleFactor ?? 1,
    observedAt: Number.isFinite(now) && now >= 0 ? Math.floor(now) : 0,
  };
}

function sameDipRect(expected: SpatialRect, observed: SpatialRect): boolean {
  if (observed.space !== 'dipGlobal') return false;
  if (observed.displayId !== expected.displayId ||
      observed.geometryVersion !== expected.geometryVersion ||
      observed.scaleFactor !== expected.scaleFactor) return false;
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    if (Math.abs(observed[key] - expected[key]) > APPROACH_POSITION_TOLERANCE_DIP) return false;
  }
  return true;
}

/**
 * 滚轮复核映射：目标区滚动后 probe 显示窗口关闭→window-closed、遮挡→occluded、
 * 目标消失/失配/不可用→scroll-gone；探针限制/过期/畸形→null（不误判）。
 */
export function classifyWheelObservation(input: {
  observation: unknown;
  target: SpatialTarget;
  displayGeometry: DisplayGeometrySnapshot | null;
  now: number;
}): PetApproachExternalInvalidationReason | null {
  const obs = asObservation(input.observation);
  if (!obs) return null;
  if (obs.available === false) {
    const reasonCode = typeof obs.reason === 'string' ? obs.reason : '';
    if (WINDOW_CLOSED_REASONS.has(reasonCode)) return 'window-closed';
    if (TARGET_GONE_REASONS.has(reasonCode) || reasonCode === 'target-unverified') return 'scroll-gone';
    return null;
  }
  if (obs.available !== true) return null;
  if (obs.occlusion === 'occluded' || obs.occlusion === 'partial') return 'occluded';
  if (obs.occlusion !== undefined && obs.occlusion !== 'visible') return null;
  if (obs.verificationState !== 'verified') return 'scroll-gone';
  const expected = input.target.targetRect;
  if (!expected || expected.space !== 'dipGlobal') return null;
  if (input.displayGeometry) {
    const checked = checkApproachReobservation({
      target: input.target,
      ctx: buildRecheckContext(input.target, input.displayGeometry, input.now),
      displayGeometry: input.displayGeometry,
      observation: obs,
      now: input.now,
    });
    if (checked.ok) return null;
    if (checked.reason === 'target-occluded') return 'occluded';
    if (checked.reason === 'target-expired' || checked.reason === 'reobserve-failed' ||
        checked.reason === 'stale-observation' || checked.reason === 'stale-target-generation') {
      return null;
    }
    return 'scroll-gone';
  }
  const observedRect = obs.rect;
  if (!validRect(observedRect)) return null;
  if (observedRect.space !== 'dipGlobal') return null;
  return sameDipRect(expected, observedRect) ? null : 'scroll-gone';
}
