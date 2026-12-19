/**
 * v7.9 Task 5 D1-A：模型面 pet_approach 引用解析。
 * 只从服务端一次性目标引用还原完整目标/候选；任何引用不可用即 fail-closed，
 * 不把模型自报坐标透传到主进程。
 */
import type { PetApproachInput, PetApproachToolInput, SpatialTarget } from '@wbfm/shared/schemas';
import {
  parseApproachCandidates,
  type PetApproachCandidate,
} from '@wbfm/shared/pet';
import type {
  ApproachTargetRefFailureReason,
  ApproachTargetRefRedeemResult,
} from '../../pet/approach-target-refs';

const CANDIDATE_LABEL_MAX = 80;
const CANDIDATE_MAX_CONFIDENCE = 0.4;

export interface PetApproachTargetRefResolver {
  redeem(ref: string): ApproachTargetRefRedeemResult;
}

export type ResolvedPetApproach =
  | { ok: true; target: PetApproachInput }
  | { ok: false; reason: string };

function sameWindowIdentity(
  a: SpatialTarget['providerIdentity'],
  b: SpatialTarget['providerIdentity'],
): boolean {
  if (a.provider !== b.provider) return false;
  switch (a.provider) {
    case 'uia':
      return b.provider === 'uia' && a.windowHandle === b.windowHandle && a.processId === b.processId;
    case 'browser-dom':
      return b.provider === 'browser-dom' && a.runId === b.runId &&
        a.frameId === b.frameId && a.pageGeneration === b.pageGeneration;
    case 'shell':
      return b.provider === 'shell' && a.itemId === b.itemId && a.shellPathHash === b.shellPathHash;
    case 'screenshot-vlm':
      return b.provider === 'screenshot-vlm' && a.captureId === b.captureId &&
        a.imageGeneration === b.imageGeneration;
    case 'user-pick':
      return b.provider === 'user-pick' && a.pickId === b.pickId;
    default:
      return false;
  }
}

function fail(reason: string): ResolvedPetApproach {
  return { ok: false, reason };
}

function refFailureReason(
  prefix: 'approach-target' | 'approach-candidate',
  reason: ApproachTargetRefFailureReason,
): string {
  if (reason === 'target-stale') return `${prefix}-stale`;
  if (reason === 'target-mismatch') return `${prefix}-mismatch`;
  return `${prefix}-${reason}`;
}

export function resolvePetApproachToolInput(
  input: PetApproachToolInput,
  resolver: PetApproachTargetRefResolver | null | undefined,
): ResolvedPetApproach {
  if (input.action === 'clear') return { ok: true, target: { action: 'clear' } };
  if (!resolver) return fail('approach-target-refs-unavailable');
  const resolvedPrimary = resolver.redeem(input.targetRef);
  if (!resolvedPrimary.ok) return fail(refFailureReason('approach-target', resolvedPrimary.reason));
  const target = resolvedPrimary.target;
  const payload: Extract<PetApproachInput, { action: 'set' }> = {
    action: 'set',
    target,
    ...(input.roamingAllowed !== undefined ? { roamingAllowed: input.roamingAllowed } : {}),
  };
  if (!input.candidates || input.candidates.length === 0) {
    return { ok: true, target: payload };
  }
  const seenRefs = new Set<string>([input.targetRef]);
  const seenTargets = new Set<string>([`${target.targetId}:${target.observationGeneration}`]);
  const candidates: PetApproachCandidate[] = [];
  for (let index = 0; index < input.candidates.length; index += 1) {
    const item = input.candidates[index]!;
    if (seenRefs.has(item.targetRef)) return fail('approach-candidate-duplicate');
    seenRefs.add(item.targetRef);
    const resolved = resolver.redeem(item.targetRef);
    if (!resolved.ok) return fail(refFailureReason('approach-candidate', resolved.reason));
    const candidateTarget = resolved.target;
    const targetKey = `${candidateTarget.targetId}:${candidateTarget.observationGeneration}`;
    if (seenTargets.has(targetKey)) return fail('approach-candidate-duplicate');
    seenTargets.add(targetKey);
    if (!candidateTarget.targetRect) return fail('approach-candidate-missing-rect');
    if (candidateTarget.observationGeneration !== target.observationGeneration) {
      return fail('approach-candidate-generation-mismatch');
    }
    if (!sameWindowIdentity(target.providerIdentity, candidateTarget.providerIdentity)) {
      return fail('approach-candidate-window-mismatch');
    }
    if (candidateTarget.expiresAt > target.expiresAt) return fail('approach-candidate-ttl');
    const label = (resolved.meta?.label ?? '').trim() || candidateTarget.kind;
    candidates.push({
      candidateId: `ref-${index + 1}`,
      labelSummary: label.slice(0, CANDIDATE_LABEL_MAX) || '目标',
      confidence: Math.min(Math.max(candidateTarget.confidence, 0), CANDIDATE_MAX_CONFIDENCE),
      target: {
        ...candidateTarget,
        verificationState: 'needs_confirmation',
        actionable: false,
        approachAnchor: null,
      },
    });
  }
  if (parseApproachCandidates(candidates) === null) return fail('approach-candidates-invalid');
  payload.candidates = candidates;
  return { ok: true, target: payload };
}
