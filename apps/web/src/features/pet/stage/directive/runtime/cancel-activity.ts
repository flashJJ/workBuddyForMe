import type { PetPerformanceRejection } from '@wbfm/shared/schemas';
import type { PetDirectiveController } from '../execute';
import type { DirectiveActivity } from './pet-directive-registry';

/** 清理当前活动启动的表现资源；座椅等待由其取消标记完成起身。 */
export function cancelActivitySideEffects(
  activity: DirectiveActivity,
  controller: PetDirectiveController | null,
  clearLine?: () => void,
  reason: PetPerformanceRejection = 'cancelled',
  detail = '表演已取消',
): void {
  if (activity.cancelled) return;
  activity.cancelled = true;
  if (reason === 'cancelled' || reason === 'quiet' || reason === 'sleeping' || reason === 'dnd') {
    activity.cancelReason = reason;
  }
  activity.cancelDetail = detail;
  activity.abortController.abort();
  activity.handle?.abort(reason, detail);
  for (const key of activity.vrmaRequestKeys) controller?.stopVrmaDirective?.(key);
  for (const id of activity.motionIds) controller?.stopScriptMotion?.(id);
  for (const id of activity.poseIds) controller?.clearPose?.(id);
  // 普通 move 按 revision 停止；即使同一 sequence 后续有 sit，也不能漏停
  // 前面的 move，更不能调用会取消座椅 sequence 的全局 stopStageMove。
  if (activity.moveRevisions.length > 0 && controller?.stopMoveIfRevision) {
    for (const revision of activity.moveRevisions) controller.stopMoveIfRevision(revision);
  } else if (activity.moves > 0 && !activity.seatStarted) {
    // 旧控制器没有 revision 能力时保留兜底；已受理座椅不能走全局 stop-move。
    controller?.stopStageMove?.();
  }
  if (activity.seatRevision !== null) controller?.standUpIfRevision?.(activity.seatRevision);
  if (activity.channels.includes('face')) controller?.clearFlash?.();
  if (activity.channels.includes('subtitle')) clearLine?.();
}
