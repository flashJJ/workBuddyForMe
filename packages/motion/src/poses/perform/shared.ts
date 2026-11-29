import type { BoneMask, BoneRotation } from '../../contracts';

/** v6.0 M1 表演姿势的公共骨骼掩码与垂臂基准 */
export const ALL_BODY: BoneMask = {
  include: ['spine', 'head', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'],
};
export const UPPER_BODY: BoneMask = { include: ['spine', 'head', 'leftArm', 'rightArm'] };
export const HEAD_AND_ARMS: BoneMask = { include: ['head', 'leftArm', 'rightArm'] };

export const HANG_LEFT: Record<string, BoneRotation> = {
  leftUpperArm: { z: 1.05 },
  leftLowerArm: { z: 0.16 },
  leftHand: { z: 0.08 },
};
export const HANG_RIGHT: Record<string, BoneRotation> = {
  rightUpperArm: { z: -1.05 },
  rightLowerArm: { z: -0.16 },
  rightHand: { z: -0.08 },
};
