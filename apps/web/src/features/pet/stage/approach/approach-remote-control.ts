import type { ApproachBeginInput, ApproachDecision } from '@wbfm/shared/schemas';
import type { PetApproachCandidate, PetApproachControlAction } from '@wbfm/shared/pet';
import { getPetBridge } from '../../pet-bridge';
import { readApproachAttentionDisplay, type ApproachAttentionDisplay } from './approach-attention';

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
  void bridge.controlApproach({ action, ...(reason !== undefined ? { reason } : {}) }).catch(() => { /* 远端接近控制为尽力转发，失败不阻断本地交互 */ });
  return true;
}

/** 声明式请求签名：仅所选几何/身份字段变化才重建会话（纯函数，无状态）。 */
export function approachRequestSignature(request: ApproachBeginInput): string {
  const raw = request as unknown as {
    target?: { targetId?: unknown; observationGeneration?: unknown; expiresAt?: unknown; targetRect?: Record<string, unknown> | null };
    approach?: { display?: Record<string, unknown>; petSize?: unknown; roamingAllowed?: unknown; gapDip?: unknown; clearRadiusDip?: unknown };
    context?: Record<string, unknown>;
    movement?: Record<string, unknown>;
  } | null;
  const rect = raw?.target?.targetRect;
  return JSON.stringify([
    raw?.target?.targetId, raw?.target?.observationGeneration, raw?.target?.expiresAt,
    rect?.x, rect?.y, rect?.width, rect?.height, rect?.space,
    rect?.displayId, rect?.geometryVersion, rect?.scaleFactor,
    raw?.approach?.display?.displayId, raw?.approach?.display?.geometryVersion,
    raw?.approach?.display?.scaleFactor, raw?.approach?.petSize, raw?.approach?.roamingAllowed,
    raw?.approach?.gapDip, raw?.approach?.clearRadiusDip,
    raw?.context?.intentId, raw?.context?.activityId, raw?.context?.generation, raw?.context?.createdAt,
    raw?.movement?.movementId, raw?.movement?.windowGeneration,
    raw?.movement?.movementSource, raw?.movement?.allowedDisplayId,
  ]);
}

export function readRequestDisplay(request: unknown): ApproachAttentionDisplay | null {
  if (!request || typeof request !== 'object') return null;
  const approach = (request as { approach?: { display?: unknown } }).approach;
  return readApproachAttentionDisplay(approach?.display);
}

/** v7.9 Task 6：按当前时钟过滤已过期候选；事件已校验候选 TTL 不超过主目标与上限。 */
export function selectLiveApproachCandidates(
  candidates: readonly PetApproachCandidate[] | undefined,
  now: number,
): readonly PetApproachCandidate[] {
  if (!Array.isArray(candidates) || candidates.length === 0 || !Number.isFinite(now)) return [];
  return candidates.filter((candidate) => Boolean(candidate?.target) && candidate.target.expiresAt > now);
}
