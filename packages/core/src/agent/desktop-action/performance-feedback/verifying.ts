/** v7.71 U5-2：verifying 阶段收尾（只读复核结果 → 结果表达状态）。 */
import {
  applyTrustedEvent,
  identityFromAssociation,
  type TaskPerformanceState,
  type TaskPerformanceStepResult,
  type TaskPerformanceTrustedEvent,
} from '@wbfm/shared/schemas';
import { safePerformanceReason } from './mapping';
import type {
  TaskPerformanceRecordView,
  TaskPerformanceVerificationView,
} from './types';

/** 仅 succeeded + grantState=succeeded + verification.status=matched 才允许 completed。 */
export function closeVerifyingStage(
  state: TaskPerformanceState,
  record: TaskPerformanceRecordView,
  verification: TaskPerformanceVerificationView | null,
): TaskPerformanceStepResult {
  const identity = identityFromAssociation(state.association);
  let event: TaskPerformanceTrustedEvent;
  if (
    verification?.status === 'matched' &&
    record.outcome === 'succeeded' &&
    record.grantState === 'succeeded'
  ) {
    event = { type: 'verification', trusted: true, identity, ok: true, readonly: true };
  } else if (verification?.status === 'mismatch') {
    event = {
      type: 'verification',
      trusted: true,
      identity,
      ok: false,
      readonly: true,
      reason: safePerformanceReason(verification.reasonCode, 'verification-mismatch'),
    };
  } else {
    const reason = verification?.status === 'timeout' || verification?.status === 'unknown'
      ? `verification-${verification.status}`
      : 'verification-unresolved';
    event = {
      type: 'verification',
      trusted: true,
      identity,
      ok: false,
      readonly: true,
      unresolved: true,
      reason,
    };
  }
  return applyTrustedEvent(state, event);
}
