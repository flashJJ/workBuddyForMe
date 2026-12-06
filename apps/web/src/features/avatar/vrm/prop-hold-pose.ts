import type { BehaviorClaim } from '../animation/frame/behavior-claims';
import { maskIncludes } from '../animation/mask';
import { gripForPose, gripPoseForHand } from '@wbfm/motion/poses';

/**
 * v6.2 M3：按持物手选姿势。
 *
 * - both / `ownsArm`（伞、花茎、麦克风等长杆）：整臂交给 prop:hold，杆向不随行为手腕甩动；
 * - 其余单手持物：行为占用同侧手臂时只补握型（避免与行为姿势打架反关节）；
 *   v6.6 起手型由 grip 决定，不再固定 cup-hold。
 */
export function poseForHold(
  poseId: string,
  hand: 'left' | 'right' | 'both',
  claims: readonly BehaviorClaim[],
): string {
  if (hand === 'both') return poseId;
  const grip = gripForPose(poseId);
  if (grip?.ownsArm) return poseId;
  const arm = hand === 'left' ? 'leftArm' : 'rightArm';
  if (!claims.some((claim) => maskIncludes(claim.mask, arm))) return poseId;
  const shape = grip?.handShape ?? 'cup-hold';
  return gripPoseForHand(hand, shape);
}
