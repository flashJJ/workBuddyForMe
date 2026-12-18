import type { ApproachDecision } from '@wbfm/shared/schemas';
import type { PetApproachControlAction } from '@wbfm/shared/pet';
import { getPetBridge } from '../../pet-bridge';

/** 远端会话下本地同步命令只做转发占位，不修改本地/远端状态；后续由主进程事件收口。 */
export const REJECTED_REMOTE_APPROACH_DECISION = {
  accepted: false, outcome: 'rejected', phase: 'approaching', reason: 'remote-control', intents: [],
} as unknown as ApproachDecision;

export function forwardRemoteApproachControl(
  remoteActive: boolean,
  action: PetApproachControlAction,
  reason?: string,
): boolean {
  if (!remoteActive) return false;
  const bridge = getPetBridge();
  if (!bridge?.controlApproach) return false;
  void bridge.controlApproach({ action, ...(reason !== undefined ? { reason } : {}) }).catch(() => undefined);
  return true;
}
