import { describe, expect, it } from 'vitest';
import type { BehaviorClaim } from '../../animation/frame/behavior-claims';
import { poseForHold } from '../prop-hold-pose';

function claim(parts: string[]): BehaviorClaim[] {
  return parts.map((part) => ({
    ref: 'test',
    mask: { include: [part] },
    weight: 1,
  })) as unknown as BehaviorClaim[];
}

describe('v6.2 M3：持物手姿势选择', () => {
  it('both 直接用 manifest 的双手姿势', () => {
    expect(poseForHold('pose.eat-hold', 'both', claim(['rightArm']))).toBe('pose.eat-hold');
  });

  it('行为占臂时只补对应手的握型', () => {
    expect(poseForHold('pose.prop-hold', 'right', claim(['rightArm']))).toBe('pose.hand-right-cup-hold');
    expect(poseForHold('pose.prop-hold', 'left', claim(['leftArm']))).toBe('pose.hand-left-cup-hold');
  });

  it('B-123：长杆道具（ownsArm）行为占臂时仍整臂接管', () => {
    expect(poseForHold('pose.hold-umbrella', 'right', claim(['rightArm']))).toBe('pose.hold-umbrella');
    expect(poseForHold('pose.hold-stem', 'right', claim(['rightArm']))).toBe('pose.hold-stem');
    expect(poseForHold('pose.hold-mic', 'right', claim(['rightArm']))).toBe('pose.hold-mic');
  });

  it('未占臂时保持原姿势', () => {
    expect(poseForHold('pose.prop-hold', 'left', claim(['rightArm']))).toBe('pose.prop-hold');
    expect(poseForHold('pose.prop-hold', 'right', [])).toBe('pose.prop-hold');
  });
});
