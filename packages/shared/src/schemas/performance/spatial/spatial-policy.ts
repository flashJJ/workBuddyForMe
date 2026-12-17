/**
 * v7.71 U4-1：空间目标/窗口移动回调的代际判伪、取消关联与统一回执。
 * 纯逻辑：不注册第二套 target/movement 状态，不写窗口；旧目标/旧 movement 只能得到 rejected 回执。
 */
import type { ExecutionReceipt, ExecutionStatus, PerformanceIntent } from '../intent';

export interface SpatialTargetCallback {
  targetId: string;
  observationGeneration: number;
  expiresAt?: number | null;
  attentionId?: string;
  generation?: number;
}

export type SpatialTargetCallbackCheck =
  | { accepted: true }
  | { accepted: false; reason: 'target-expired' | 'stale-target-generation' | 'target-mismatch' };

/** 目标回调晚到/过期/清除后不得驱动新活动；当前目标必须同 targetId + observationGeneration。 */
export function checkSpatialTargetCallback(
  callback: SpatialTargetCallback,
  current: SpatialTargetCallback | null,
  now: number,
): SpatialTargetCallbackCheck {
  if (!callback || typeof callback.targetId !== 'string' || !callback.targetId.trim() ||
      !Number.isInteger(callback.observationGeneration) || callback.observationGeneration < 0) {
    return { accepted: false, reason: 'target-mismatch' };
  }
  if (callback.expiresAt !== undefined && callback.expiresAt !== null && callback.expiresAt <= now) {
    return { accepted: false, reason: 'target-expired' };
  }
  if (!current || current.targetId !== callback.targetId) {
    return { accepted: false, reason: 'target-mismatch' };
  }
  if (current.expiresAt !== undefined && current.expiresAt !== null && current.expiresAt <= now) {
    return { accepted: false, reason: 'target-expired' };
  }
  if (callback.observationGeneration !== current.observationGeneration) {
    return { accepted: false, reason: 'stale-target-generation' };
  }
  return { accepted: true };
}

export interface SpatialMovementCallback {
  movementId: string;
  windowGeneration: number;
}

export type SpatialMovementCallbackCheck =
  | { accepted: true }
  | { accepted: false; reason: 'stale-window-generation' | 'no-active-movement' | 'stale-movement' };

/** 旧 movementId/windowGeneration 回调不能停止或写入新移动；与主进程仲裁者同口径。 */
export function checkSpatialMovementCallback(
  callback: SpatialMovementCallback,
  active: SpatialMovementCallback | null,
  currentWindowGeneration: number,
): SpatialMovementCallbackCheck {
  if (!callback || typeof callback.movementId !== 'string' || !callback.movementId.trim() ||
      !Number.isInteger(callback.windowGeneration) || callback.windowGeneration < 0 ||
      !Number.isInteger(currentWindowGeneration) || currentWindowGeneration < 0) {
    return { accepted: false, reason: 'stale-movement' };
  }
  if (callback.windowGeneration !== currentWindowGeneration) {
    return { accepted: false, reason: 'stale-window-generation' };
  }
  if (!active) return { accepted: false, reason: 'no-active-movement' };
  if (callback.movementId !== active.movementId) return { accepted: false, reason: 'stale-movement' };
  return { accepted: true };
}

export interface SpatialReceiptOptions {
  reason?: string;
  startedAt?: number;
  finishedAt?: number;
}

/** 统一回执形状：保留 intent/activity/request 关联与 generation，不缺省成无归属结果。 */
export function createSpatialReceipt(
  intent: PerformanceIntent,
  status: ExecutionStatus,
  options: SpatialReceiptOptions = {},
): ExecutionReceipt {
  return {
    intentId: intent.intentId,
    ...(intent.activityId ? { activityId: intent.activityId } : {}),
    ...(intent.requestId ? { requestId: intent.requestId } : {}),
    status,
    ...(options.reason ? { reason: options.reason } : {}),
    ...(options.startedAt !== undefined ? { startedAt: options.startedAt } : {}),
    ...(options.finishedAt !== undefined ? { finishedAt: options.finishedAt } : {}),
    generation: intent.generation,
  };
}

export function rejectStaleSpatialCallback(
  intent: PerformanceIntent,
  check: Extract<SpatialTargetCallbackCheck | SpatialMovementCallbackCheck, { accepted: false }>,
  finishedAt: number,
): ExecutionReceipt {
  return createSpatialReceipt(intent, 'rejected', { reason: check.reason, finishedAt });
}
