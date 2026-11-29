import type { BoneRotation, PoseDefinition } from '../../contracts';
import { ALL_BODY, HANG_LEFT, HANG_RIGHT, UPPER_BODY } from './shared';

/**
 * v6.0 M1：上半身表演姿势（指 / 摊手 / 鼓掌 / 看表 / 整理衣角）。
 * 角度都在 constraints 单轴限位内；手指用「食指伸直 + 其余半握」读成指向。
 */

/** 指向手型：食指伸直，其余三指半握；side 决定屈曲方向 */
function pointHand(side: 'left' | 'right'): Record<string, BoneRotation> {
  const sign = side === 'left' ? 1 : -1;
  const curled = (amount: number): BoneRotation => ({ z: sign * amount });
  return {
    [`${side}IndexProximal`]: { z: 0 },
    [`${side}IndexIntermediate`]: { z: 0 },
    [`${side}IndexDistal`]: { z: 0 },
    [`${side}MiddleProximal`]: curled(0.95),
    [`${side}MiddleIntermediate`]: curled(1.2),
    [`${side}MiddleDistal`]: curled(0.7),
    [`${side}RingProximal`]: curled(1.0),
    [`${side}RingIntermediate`]: curled(1.25),
    [`${side}RingDistal`]: curled(0.75),
    [`${side}LittleProximal`]: curled(1.05),
    [`${side}LittleIntermediate`]: curled(1.3),
    [`${side}LittleDistal`]: curled(0.8),
    [`${side}ThumbMetacarpal`]: curled(0.2),
    [`${side}ThumbProximal`]: curled(0.3),
    [`${side}ThumbDistal`]: curled(0.2),
  };
}

/** 指右前：右臂前抬、食指指出，身体略向右转 */
export const POINT_RIGHT: PoseDefinition = {
  id: 'pose.point-right',
  mask: ALL_BODY,
  bones: {
    spine: { x: 0.03, y: -0.06 },
    neck: { y: -0.08 },
    head: { x: -0.02, y: -0.14 },
    ...HANG_LEFT,
    rightUpperArm: { x: 1.35, y: -0.25, z: -0.35 },
    rightLowerArm: { z: -0.15 },
    rightHand: { y: -0.2, z: -0.1 },
    ...pointHand('right'),
    leftUpperLeg: {},
    leftLowerLeg: {},
    leftFoot: {},
    rightUpperLeg: {},
    rightLowerLeg: {},
    rightFoot: {},
  },
};

/** 指左前：左臂前抬、食指指出（指右的镜像） */
export const POINT_LEFT: PoseDefinition = {
  id: 'pose.point-left',
  mask: ALL_BODY,
  bones: {
    spine: { x: 0.03, y: 0.06 },
    neck: { y: 0.08 },
    head: { x: -0.02, y: 0.14 },
    ...HANG_RIGHT,
    leftUpperArm: { x: 1.35, y: 0.25, z: 0.35 },
    leftLowerArm: { z: 0.15 },
    leftHand: { y: 0.2, z: 0.1 },
    ...pointHand('left'),
    leftUpperLeg: {},
    leftLowerLeg: {},
    leftFoot: {},
    rightUpperLeg: {},
    rightLowerLeg: {},
    rightFoot: {},
  },
};

/** 指正前：右臂向身体中线前伸 */
export const POINT_FRONT: PoseDefinition = {
  id: 'pose.point-front',
  mask: ALL_BODY,
  bones: {
    spine: { x: 0.04 },
    neck: { x: 0.04 },
    head: { x: 0.04, y: -0.06 },
    ...HANG_LEFT,
    rightUpperArm: { x: 1.45, y: 0.05, z: -0.12 },
    rightLowerArm: { z: -0.08 },
    rightHand: { y: -0.1 },
    ...pointHand('right'),
    leftUpperLeg: {},
    leftLowerLeg: {},
    leftFoot: {},
    rightUpperLeg: {},
    rightLowerLeg: {},
    rightFoot: {},
  },
};

/** 摊手：双前臂抬起、掌心向上，配合歪头读成「不知道 / 没办法」 */
export const PALM_UP: PoseDefinition = {
  id: 'pose.palm-up',
  mask: UPPER_BODY,
  bones: {
    spine: { x: 0.02 },
    neck: { x: -0.02 },
    head: { x: -0.02, z: 0.1 },
    leftUpperArm: { x: 0.55, z: 0.55 },
    leftLowerArm: { z: 0.95 },
    leftHand: { z: 0.45 },
    rightUpperArm: { x: 0.55, z: -0.55 },
    rightLowerArm: { z: -0.95 },
    rightHand: { z: -0.45 },
  },
};

/** 鼓掌合掌：双手在胸前合拢 */
export const CLAP: PoseDefinition = {
  id: 'pose.clap',
  mask: UPPER_BODY,
  bones: {
    spine: { x: 0.04 },
    head: { x: 0.06 },
    leftUpperArm: { x: 0.95, z: 0.75 },
    leftLowerArm: { x: 0.15, z: 1.15 },
    leftHand: { z: 0.2 },
    rightUpperArm: { x: 0.95, z: -0.75 },
    rightLowerArm: { x: 0.15, z: -1.15 },
    rightHand: { z: -0.2 },
  },
};

/** 鼓掌张开：双掌分开，作为两次拍手之间的过渡 */
export const CLAP_OPEN: PoseDefinition = {
  id: 'pose.clap-open',
  mask: UPPER_BODY,
  bones: {
    spine: { x: 0.03 },
    head: { x: 0.04 },
    leftUpperArm: { x: 0.9, z: 0.9 },
    leftLowerArm: { x: 0.1, z: 0.65 },
    leftHand: { z: 0.3 },
    rightUpperArm: { x: 0.9, z: -0.9 },
    rightLowerArm: { x: 0.1, z: -0.65 },
    rightHand: { z: -0.3 },
  },
};

/** 看表：左腕抬到胸前、低头看表盘 */
export const WATCH: PoseDefinition = {
  id: 'pose.watch',
  mask: UPPER_BODY,
  bones: {
    spine: { x: 0.04 },
    neck: { x: 0.08 },
    head: { x: 0.16, y: 0.1, z: 0.04 },
    ...HANG_RIGHT,
    leftUpperArm: { x: 0.85, z: 0.75 },
    leftLowerArm: { x: 0.3, z: 1.55 },
    leftHand: { z: 0.5 },
  },
};

/** 写字：右手持笔落在身前，低头看纸 */
export const WRITE: PoseDefinition = {
  id: 'pose.write',
  mask: UPPER_BODY,
  bones: {
    spine: { x: 0.1 },
    neck: { x: 0.08 },
    head: { x: 0.15, y: -0.05 },
    ...HANG_LEFT,
    rightUpperArm: { x: 0.7, y: 0.1, z: -0.6 },
    rightLowerArm: { z: -1.1 },
    rightHand: { z: -0.2 },
  },
};

/** 弹奏：左手扶琴颈、右手在琴身扫弦 */
export const STRUM: PoseDefinition = {
  id: 'pose.strum',
  mask: UPPER_BODY,
  bones: {
    spine: { x: 0.03 },
    head: { x: 0.06, z: 0.04 },
    leftUpperArm: { x: 0.55, z: 0.65 },
    leftLowerArm: { z: 1.5 },
    leftHand: { z: 0.2 },
    rightUpperArm: { x: 0.75, z: -0.35 },
    rightLowerArm: { z: -0.95 },
    rightHand: { z: -0.1 },
  },
};

/** 整理衣角：双手落在腰前，低头看衣摆 */
export const TIDY_HEM: PoseDefinition = {
  id: 'pose.tidy-hem',
  mask: UPPER_BODY,
  bones: {
    spine: { x: 0.1 },
    neck: { x: 0.06 },
    head: { x: 0.12 },
    leftUpperArm: { x: 0.55, z: 0.95 },
    leftLowerArm: { z: 1.25 },
    leftHand: { z: 0.35 },
    rightUpperArm: { x: 0.55, z: -0.95 },
    rightLowerArm: { z: -1.25 },
    rightHand: { z: -0.35 },
  },
};
