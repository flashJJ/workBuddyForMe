/**
 * v7.9：approach 请求 → ApproachController.begin 输入的纯准备（TTL/候选/可移动/坐标规范化）。
 * 不读时钟、不写窗口；任何非法保持既有 fail-closed（返回 null 或交给 begin 拒绝）。
 */
import type { ApproachBeginInput, DisplayGeometrySnapshot } from '@wbfm/shared/schemas';
import type { PetApproachCandidate, PetApproachOrigin, PetSpatialContext } from '@wbfm/shared/pet';
import type { Rect } from '../pet-state';
import { normalizeApproachSessionCandidates } from './approach-candidates';
import {
  buildApproachBeginInput, isApproachTargetTravelSafe, isApproachTtlAllowed,
  normalizeApproachOrigin, normalizeApproachTarget, type ApproachRequestInput,
} from './approach-context';

export interface PreparedApproachRequest {
  begin: ApproachBeginInput;
  candidates: PetApproachCandidate[];
  origin: PetApproachOrigin;
}

export function prepareApproachRequest(args: {
  request: ApproachRequestInput;
  ctx: PetSpatialContext;
  workArea: Rect;
  petSize: { width: number; height: number };
  sequence: number;
  now: number;
  displayGeometry: DisplayGeometrySnapshot | null;
}): PreparedApproachRequest | null {
  const target = normalizeApproachTarget(args.request.target, args.displayGeometry);
  if (!isApproachTtlAllowed(target, args.now)) return null;
  const candidates = normalizeApproachSessionCandidates(args.request.candidates, {
    target, ctx: args.ctx, displayGeometry: args.displayGeometry, now: args.now,
  });
  const roamingAllowed = args.request.roamingAllowed === true &&
    isApproachTargetTravelSafe(target, args.ctx, args.displayGeometry);
  const begin = buildApproachBeginInput({
    input: { ...args.request, target, roamingAllowed }, ctx: args.ctx, workArea: args.workArea,
    petSize: args.petSize, sequence: args.sequence, now: args.now, displayGeometry: args.displayGeometry,
  });
  return { begin, candidates, origin: normalizeApproachOrigin(args.request.origin) };
}
