/**
 * v7.9 Task 6：approach 事件 → 外部信号会话的纯派生（仅 active phase；无 IO/定时器）。
 * 会话键与 web 指示层同口径：`${snapshot.sessionId}:${snapshot.epoch}`。
 */
import type { DisplayGeometrySnapshot, SpatialTarget } from '@wbfm/shared/schemas';
import {
  isValidApproachExternalSessionKey,
  type PetApproachEvent,
} from '@wbfm/shared/pet';
import type { ApproachReobserveRequest } from '../approach-reobserve';
import type { ApproachExternalSession } from './types';

const ACTIVE_PHASES: ReadonlySet<string> = new Set(['looking', 'approaching', 'arrived', 'indicating']);
const MAX_SESSION_ID_LENGTH = 160;

export function readActiveApproachExternalSession(
  event: PetApproachEvent | null | undefined,
  displayGeometry: DisplayGeometrySnapshot | null,
): ApproachExternalSession | null {
  if (!event || typeof event !== 'object') return null;
  const snapshot = event.snapshot;
  if (!snapshot || typeof snapshot !== 'object') return null;
  if (typeof snapshot.phase !== 'string' || !ACTIVE_PHASES.has(snapshot.phase)) return null;
  const sessionId = typeof snapshot.sessionId === 'string' ? snapshot.sessionId : '';
  if (!sessionId || sessionId.trim() !== sessionId || sessionId.length > MAX_SESSION_ID_LENGTH) return null;
  if (!Number.isSafeInteger(snapshot.epoch) || snapshot.epoch < 0) return null;
  const sessionKey = `${sessionId}:${snapshot.epoch}`;
  if (!isValidApproachExternalSessionKey(sessionKey)) return null;
  const target = snapshot.target as SpatialTarget | null;
  if (!target || typeof target !== 'object' || typeof target.targetId !== 'string' || !target.targetId) {
    return null;
  }
  if (!Number.isSafeInteger(event.windowGeneration) || event.windowGeneration < 0) return null;
  return {
    sessionKey,
    sessionId,
    epoch: snapshot.epoch,
    windowGeneration: event.windowGeneration,
    target: structuredClone(target),
    displayGeometry,
  };
}

/** 同一会话内目标几何/身份/窗口代际变化才重启监控（事件 generation 变化不重启）。 */
export function sessionFingerprint(session: ApproachExternalSession): string {
  const target = session.target;
  const rect = target.targetRect;
  return [
    session.sessionKey,
    session.windowGeneration,
    target.targetId,
    target.observationGeneration,
    JSON.stringify(target.providerIdentity),
    rect ? `${rect.space}:${rect.x}:${rect.y}:${rect.width}:${rect.height}:${rect.displayId}:${rect.geometryVersion}:${rect.scaleFactor}` : '',
  ].join('|');
}

export function buildApproachExternalReobserveRequest(
  session: ApproachExternalSession,
  now: number,
): ApproachReobserveRequest {
  return {
    target: session.target,
    displayGeometry: session.displayGeometry,
    windowGeneration: session.windowGeneration,
    sessionId: session.sessionId,
    epoch: session.epoch,
    movementId: null,
    phase: 'pre-arrival',
    now,
  };
}
