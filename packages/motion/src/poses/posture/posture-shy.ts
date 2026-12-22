import type { BoneMask, PoseDefinition } from '../../contracts';

const ALL_BODY: BoneMask = {
  include: ['spine', 'head', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'],
};

/** 害羞：低头侧倾 + 双手在身前交握（左右手落在中线附近，手腕略内扣） */
export const SHY: PoseDefinition = {
  id: 'pose.shy',
  mask: ALL_BODY,
  bones: {
    spine: { x: 0.1, z: 0.05 },
    neck: { x: 0.06 },
    head: { x: 0.14, y: -0.08, z: 0.16 },
    leftUpperArm: { x: 1.2, z: 1.4 },
    leftLowerArm: { z: 1.6 },
    leftHand: { z: 0.1 },
    rightUpperArm: { x: 1.2, z: -0.4 },
    rightLowerArm: { z: -1.8 },
    rightHand: { z: -0.1 },
    leftUpperLeg: {},
    leftLowerLeg: {},
    leftFoot: {},
    rightUpperLeg: {},
    rightLowerLeg: {},
    rightFoot: {},
  },
};

/** 生气叉腰：双手扶髋、上身后仰、下巴抬起 */
export const SCOLD_HUFF: PoseDefinition = {
  id: 'pose.scold-huff',
  mask: ALL_BODY,
  bones: {
    spine: { x: -0.06 },
    neck: { x: -0.04 },
    head: { x: -0.08 },
    leftUpperArm: { x: 0.12, z: 0.78 },
    leftLowerArm: { x: 0.2, z: 1.45 },
    leftHand: { z: 0.28 },
    rightUpperArm: { x: 0.12, z: -0.78 },
    rightLowerArm: { x: 0.2, z: -1.45 },
    rightHand: { z: -0.28 },
    leftUpperLeg: {},
    leftLowerLeg: {},
    leftFoot: {},
    rightUpperLeg: {},
    rightLowerLeg: {},
    rightFoot: {},
  },
};
