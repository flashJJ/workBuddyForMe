/**
 * v7.9 Task 6：desktop 外部只读信号内部契约（会话绑定、只读探针、鼠标/滚轮事件、钩子工厂）。
 * 鼠标事件只用于即时命中判断，不落盘、不写日志、不进入 IPC。
 */
import type { DisplayGeometrySnapshot, SpatialTarget } from '@wbfm/shared/schemas';
import type { PetApproachExternalInvalidationReason } from '@wbfm/shared/pet';
import type { ApproachTargetObservation } from '../approach-reobserve';

export interface ApproachExternalSession {
  sessionKey: string;
  sessionId: string;
  epoch: number;
  windowGeneration: number;
  target: SpatialTarget;
  displayGeometry: DisplayGeometrySnapshot | null;
}

export interface ApproachExternalProbeContext {
  session: ApproachExternalSession;
  now: number;
}

export type ApproachExternalProbe = (
  context: ApproachExternalProbeContext,
) => ApproachTargetObservation | Promise<ApproachTargetObservation>;

export interface ApproachExternalHitTest {
  isPointInsidePet(x: number, y: number): boolean;
  isPointInsideTarget(x: number, y: number): boolean;
}

export interface ApproachMouseHookEvent {
  kind: 'click' | 'wheel';
  x: number;
  y: number;
}

export interface ApproachMouseHookHandlers {
  onEvent(event: ApproachMouseHookEvent): void;
}

export interface ApproachExternalMonitorHandle {
  stop(): void;
}

export type ApproachMouseHookFactory = (
  handlers: ApproachMouseHookHandlers,
) => ApproachExternalMonitorHandle | null;

export interface ApproachExternalRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function isApproachExternalReason(value: unknown): value is PetApproachExternalInvalidationReason {
  return value === 'occluded' || value === 'window-closed' ||
    value === 'scroll-gone' || value === 'user-clicked-elsewhere';
}

/** 仅用于注入命中判断的直角矩形测试；非法/负尺寸矩形 fail-closed 返回 false。 */
export function createRectPointHitTest(
  getRect: () => ApproachExternalRect | null | undefined,
): (x: number, y: number) => boolean {
  return (x, y) => {
    let rect: ApproachExternalRect | null | undefined;
    try {
      rect = getRect();
    } catch {
      return false;
    }
    if (!rect) return false;
    if (![rect.x, rect.y, rect.width, rect.height, x, y].every(Number.isFinite)) return false;
    if (rect.width <= 0 || rect.height <= 0) return false;
    return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
  };
}
