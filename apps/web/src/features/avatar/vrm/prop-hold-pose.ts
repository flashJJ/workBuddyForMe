import type { BehaviorClaim } from '../animation/frame/behavior-claims';
import { maskIncludes } from '../animation/mask';
import { gripForPose, gripPoseForHand } from '../animation/arms/prop-grips';

/**
 * v6.2 M3：按持物手选姿势。
 *
 * - both：manifest 给的双手姿势直接接管双臂；
 * - left/right：行为已经占用该侧手臂时只补握型（避免与行为姿势打架反关节）；
 *   v6.6 起手型由 grip 决定，不再固定 cup-hold。
 */
export function poseForHold(
  poseId: string,
  hand: 'left' | 'right' | 'both',
  claims: readonly BehaviorClaim[],
): string {
  if (hand === 'both') return poseId;
  const arm = hand === 'left' ? 'leftArm' : 'rightArm';
  if (!claims.some((claim) => maskIncludes(claim.mask, arm))) return poseId;
  const shape = gripForPose(poseId)?.handShape ?? 'cup-hold';
  return gripPoseForHand(hand, shape);
}
