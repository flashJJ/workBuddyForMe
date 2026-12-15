/** v7.9 Task 5：目标矩形 → 底部安全通道停靠点；纯几何，不移动窗口、不生成点击坐标。 */
import type { SpatialRect } from './geometry';
import type { ApproachAnchor, SpatialTarget } from './target';

export interface AnchorDisplay {
  displayId: string;
  geometryVersion: number;
  scaleFactor: number;
  /** DIP 全局工作区；不接受物理/图像矩形混用。 */
  workAreaDip: { x: number; y: number; width: number; height: number };
}

export interface ApproachAnchorOptions {
  display: AnchorDisplay;
  petSize: { width: number; height: number };
  /** 角色窗口与目标之间保留的 DIP 间距。 */
  gapDip?: number;
  /** 目标中心周围禁止角色窗口覆盖的安全半径。 */
  clearRadiusDip?: number;
  /** v7.8 尚未 go 时只输出原地注视。 */
  roamingAllowed?: boolean;
  now: number;
}

export type ApproachPlan = {
  status: 'reachable';
  anchor: ApproachAnchor;
  movement: { required: true; movementKind: 'window-bounds'; observationGeneration: number };
  gaze: { targetX: number; targetY: number };
} | {
  status: 'look_in_place' | 'needs_confirmation' | 'unavailable';
  reason: string;
  anchor: null;
  movement: { required: false };
  gaze: { targetX: number; targetY: number } | null;
};

function validRect(rect: SpatialRect | null, display: AnchorDisplay): rect is SpatialRect & { space: 'dipGlobal' } {
  return Boolean(rect && rect.space === 'dipGlobal' && rect.displayId === display.displayId &&
    rect.geometryVersion === display.geometryVersion && Number.isFinite(rect.x) &&
    Number.isFinite(rect.y) && rect.width > 0 && rect.height > 0);
}

function overlaps(anchor: ApproachAnchor, size: { width: number; height: number },
    target: SpatialRect, clearance: number): boolean {
  const left = anchor.x - size.width / 2;
  const right = anchor.x + size.width / 2;
  const top = anchor.y - size.height;
  return right > target.x - clearance && left < target.x + target.width + clearance &&
    anchor.y > target.y - clearance && top < target.y + target.height + clearance;
}

export function resolveApproachAnchor(target: SpatialTarget, options: ApproachAnchorOptions): ApproachPlan {
  const gaze = target.targetRect && validRect(target.targetRect, options.display)
    ? { targetX: target.targetRect.x + target.targetRect.width / 2,
      targetY: target.targetRect.y + target.targetRect.height / 2 }
    : null;
  const look = (status: 'look_in_place' | 'needs_confirmation' | 'unavailable', reason: string): ApproachPlan =>
    ({ status, reason, anchor: null, movement: { required: false }, gaze });

  if (target.expiresAt <= options.now || target.verificationState === 'stale') {
    return look('unavailable', 'target-expired');
  }
  if (target.verificationState === 'needs_confirmation' || target.verificationState === 'unlocated' ||
      target.confidence < 0.6) return look('needs_confirmation', 'target-ambiguous');
  const rect = target.targetRect;
  if (target.verificationState !== 'verified' || !target.actionable || !validRect(rect, options.display)) {
    return look('unavailable', 'target-unverified');
  }
  if (!options.roamingAllowed) return look('look_in_place', 'roaming-disabled');
  if (!gaze) return look('unavailable', 'target-center-unavailable');

  const { workAreaDip: area } = options.display;
  const width = options.petSize.width, height = options.petSize.height;
  const clearance = options.clearRadiusDip ?? 32;
  const gap = Math.max(options.gapDip ?? 24, clearance);
  if (!(width > 0 && height > 0) || width > area.width || height > area.height) {
    return look('unavailable', 'pet-size-invalid');
  }
  const baseY = area.y + area.height - gap;
  if (baseY - height < area.y) return look('look_in_place', 'no-safe-channel');

  const targetCenter = rect.x + rect.width / 2;
  const candidates = [targetCenter, rect.x - width / 2 - gap, rect.x + rect.width + width / 2 + gap];
  for (const centerX of candidates) {
    const minX = area.x + width / 2;
    const maxX = area.x + area.width - width / 2;
    const x = Math.min(maxX, Math.max(minX, centerX));
    const anchor: ApproachAnchor = {
      x, y: baseY, space: 'dipGlobal', displayId: options.display.displayId,
      scaleFactor: options.display.scaleFactor, geometryVersion: options.display.geometryVersion,
      observedAt: options.now,
    };
    if (!overlaps(anchor, options.petSize, rect, clearance)) {
      return { status: 'reachable', anchor,
        movement: { required: true, movementKind: 'window-bounds',
          observationGeneration: target.observationGeneration }, gaze };
    }
  }
  return look('look_in_place', 'target-occupied-channel');
}
