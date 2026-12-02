import type { BoneMask, BoneRotation, PoseDefinition } from '../../contracts';
import { handShapeBones, type HandShapeName } from '../hands';

/**
 * v6.7：桌边动作组（L1）。
 *
 * 只写躯干、头、腿与手指；手臂方向由 `POSE_ARM_INTENTS` 里的桌边意图统一求解。
 * 桌面高度按「站立伏案」标定，v6.8 的课桌以这组手部落点为准。
 */

const DESK_MASK: BoneMask = { include: ['spine', 'head', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'] };

function hands(left: HandShapeName, right: HandShapeName): Record<string, BoneRotation> {
  return { ...handShapeBones('left', left), ...handShapeBones('right', right) };
}

/** 打字轻点：在 type 手型上把食指/中指再压一点，动作用它做细碎节奏 */
function typeTapHands(): Record<string, BoneRotation> {
  const bones = hands('type', 'type');
  bones.leftIndexProximal = { z: 0.62 };
  bones.leftMiddleProximal = { z: 0.68 };
  bones.rightIndexProximal = { z: -0.62 };
  bones.rightMiddleProximal = { z: -0.68 };
  return bones;
}

const LEGS_NEUTRAL = {
  leftUpperLeg: {},
  leftLowerLeg: {},
  leftFoot: {},
  rightUpperLeg: {},
  rightLowerLeg: {},
  rightFoot: {},
};

/** 打字：坐在/站在桌前，双手落在键位，视线略低 */
export const DESK_TYPE: PoseDefinition = {
  id: 'pose.desk-type',
  mask: DESK_MASK,
  bones: {
    spine: { x: 0.18 },
    neck: { x: 0.02 },
    head: { x: 0.04 },
    ...LEGS_NEUTRAL,
    ...hands('type', 'type'),
  },
};

/** 打字轻点：同一姿势的指尖微变体，避免循环像静态图 */
export const DESK_TYPE_TAP: PoseDefinition = {
  id: 'pose.desk-type-tap',
  mask: DESK_MASK,
  bones: {
    spine: { x: 0.18 },
    neck: { x: 0.02 },
    head: { x: 0.05 },
    ...LEGS_NEUTRAL,
    ...typeTapHands(),
  },
};

/** 看纸：左手压纸、右手捏页 */
export const DESK_READ: PoseDefinition = {
  id: 'pose.desk-read',
  mask: DESK_MASK,
  bones: {
    spine: { x: 0.22 },
    neck: { x: 0.03 },
    head: { x: 0.1 },
    ...LEGS_NEUTRAL,
    ...hands('relaxed', 'relaxed'),
  },
};

/** 翻页：右手抬起捏住页角 */
export const DESK_PAGE: PoseDefinition = {
  id: 'pose.desk-page',
  mask: DESK_MASK,
  bones: {
    spine: { x: 0.22 },
    neck: { x: 0.03 },
    head: { x: 0.12 },
    ...LEGS_NEUTRAL,
    ...hands('relaxed', 'relaxed'),
  },
};

/** 托腮思考：右肘撑桌、手托下巴，左手搭桌 */
export const DESK_THINK: PoseDefinition = {
  id: 'pose.desk-think',
  mask: DESK_MASK,
  bones: {
    spine: { x: 0.14 },
    neck: { x: 0.01 },
    head: { x: -0.02, z: 0.03 },
    ...LEGS_NEUTRAL,
    ...hands('relaxed', 'relaxed'),
  },
};

/** 够桌角：右臂前伸，肩保持下沉 */
export const DESK_REACH: PoseDefinition = {
  id: 'pose.desk-reach',
  mask: DESK_MASK,
  bones: {
    spine: { x: 0.2 },
    neck: { x: 0.02 },
    head: { x: 0.06 },
    ...LEGS_NEUTRAL,
    ...hands('relaxed', 'open'),
  },
};

/** 看屏幕：左手搭桌、右手搭鼠标，头略抬 */
export const DESK_LOOK: PoseDefinition = {
  id: 'pose.desk-look',
  mask: DESK_MASK,
  bones: {
    spine: { x: 0.12 },
    neck: { x: -0.02 },
    head: { x: -0.08, y: 0.06 },
    ...LEGS_NEUTRAL,
    ...hands('relaxed', 'relaxed'),
  },
};

/** 离桌放松：直腰、双手离桌 */
export const DESK_REST: PoseDefinition = {
  id: 'pose.desk-rest',
  mask: DESK_MASK,
  bones: {
    spine: { x: 0.04 },
    neck: {},
    head: { x: 0.01 },
    ...LEGS_NEUTRAL,
    ...hands('relaxed', 'relaxed'),
  },
};

/** 拿杯：右手从桌面托起杯子 */
export const DESK_SIP: PoseDefinition = {
  id: 'pose.desk-sip',
  mask: DESK_MASK,
  bones: {
    spine: { x: 0.1 },
    neck: { x: 0.01 },
    head: { x: -0.02 },
    ...LEGS_NEUTRAL,
    ...hands('type', 'support'),
  },
};

/** 喝一口：右手抬到嘴边 */
export const DESK_SIP_DRINK: PoseDefinition = {
  id: 'pose.desk-sip-drink',
  mask: DESK_MASK,
  bones: {
    spine: { x: 0.08 },
    neck: { x: -0.04 },
    head: { x: -0.1 },
    ...LEGS_NEUTRAL,
    ...hands('type', 'cup-hold'),
  },
};

/** 重心压左：双手仍在桌面，髋部与脊柱轻微侧移 */
export const DESK_SHIFT_LEFT: PoseDefinition = {
  id: 'pose.desk-shift-left',
  mask: DESK_MASK,
  bones: {
    spine: { x: 0.16, z: 0.06 },
    neck: { x: 0.02 },
    head: { x: 0.04, z: -0.02 },
    leftUpperLeg: { z: 0.04 },
    leftLowerLeg: {},
    leftFoot: {},
    rightUpperLeg: { z: 0.07 },
    rightLowerLeg: { x: 0.08 },
    rightFoot: {},
    ...hands('type', 'type'),
  },
};

/** 重心压右（左镜像） */
export const DESK_SHIFT_RIGHT: PoseDefinition = {
  id: 'pose.desk-shift-right',
  mask: DESK_MASK,
  bones: {
    spine: { x: 0.16, z: -0.06 },
    neck: { x: 0.02 },
    head: { x: 0.04, z: 0.02 },
    leftUpperLeg: { z: -0.07 },
    leftLowerLeg: { x: 0.08 },
    leftFoot: {},
    rightUpperLeg: { z: -0.04 },
    rightLowerLeg: {},
    rightFoot: {},
    ...hands('type', 'type'),
  },
};

export const DESK_POSES: readonly PoseDefinition[] = [
  DESK_TYPE,
  DESK_TYPE_TAP,
  DESK_READ,
  DESK_PAGE,
  DESK_THINK,
  DESK_REACH,
  DESK_LOOK,
  DESK_REST,
  DESK_SIP,
  DESK_SIP_DRINK,
  DESK_SHIFT_LEFT,
  DESK_SHIFT_RIGHT,
];
