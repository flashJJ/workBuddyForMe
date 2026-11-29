import type { BoneRotation, PoseDefinition } from '../../contracts';
import { ALL_BODY, HANG_LEFT, HANG_RIGHT, HEAD_AND_ARMS, UPPER_BODY } from './shared';

/**
 * v6.0 M1：社交表演姿势（敬礼 / 掩口 / 邀请 / 左手挥手 / 侧伸展）。
 */

/** 敬礼：右手到太阳穴，左手自然下垂 */
export const SALUTE: PoseDefinition = {
  id: 'pose.salute',
  mask: UPPER_BODY,
  bones: {
    spine: { x: 0.02 },
    head: { x: 0.02 },
    ...HANG_LEFT,
    rightUpperArm: { x: 0.95, y: -0.35, z: -0.55 },
    rightLowerArm: { x: 0.25, z: -1.85 },
    rightHand: { y: -0.1, z: -0.25 },
  },
};

/** 掩口：右手挡住嘴，用于惊讶 / 忍住笑 */
export const COVER_MOUTH: PoseDefinition = {
  id: 'pose.cover-mouth',
  mask: HEAD_AND_ARMS,
  bones: {
    head: { x: 0.06 },
    ...HANG_LEFT,
    rightUpperArm: { x: 1.2, y: 0.2, z: -0.3 },
    rightLowerArm: { z: -1.75 },
    rightHand: { x: -0.15, z: -0.15 },
  },
};

/** 伸手邀请：右臂前伸、掌心向上，身体略前倾 */
export const OFFER_HAND: PoseDefinition = {
  id: 'pose.offer-hand',
  mask: UPPER_BODY,
  bones: {
    spine: { x: 0.05, y: -0.08 },
    head: { y: -0.15 },
    ...HANG_LEFT,
    rightUpperArm: { x: 1.05, y: -0.15, z: -0.35 },
    rightLowerArm: { z: -0.35 },
    rightHand: { z: 0.35 },
  },
};

const WAVE_LEFT_BASE: Record<string, BoneRotation> = {
  ...HANG_RIGHT,
  leftUpperArm: { z: -0.65 },
  leftLowerArm: { z: -0.2 },
};

const WAVE_LEFT_LEGS = {
  leftUpperLeg: {},
  leftLowerLeg: {},
  leftFoot: {},
  rightUpperLeg: {},
  rightLowerLeg: {},
  rightFoot: {},
};

/** 左手挥手：抬起 */
export const WAVE_LEFT_RAISED: PoseDefinition = {
  id: 'pose.wave-left-raised',
  mask: ALL_BODY,
  bones: {
    spine: { x: 0.01 },
    head: { z: 0.04 },
    ...WAVE_LEFT_BASE,
    ...WAVE_LEFT_LEGS,
  },
};

/** 左手挥手：外摆 */
export const WAVE_LEFT_OUT: PoseDefinition = {
  id: 'pose.wave-left-out',
  mask: ALL_BODY,
  bones: {
    spine: { x: 0.01 },
    head: { z: 0.04 },
    ...WAVE_LEFT_BASE,
    leftUpperArm: { y: 0.1, z: -0.72 },
    leftLowerArm: { z: -0.28 },
    leftHand: { y: 0.2, z: 0.45 },
    ...WAVE_LEFT_LEGS,
  },
};

/** 左手挥手：内摆 */
export const WAVE_LEFT_IN: PoseDefinition = {
  id: 'pose.wave-left-in',
  mask: ALL_BODY,
  bones: {
    spine: { x: 0.01 },
    head: { z: 0.04 },
    ...WAVE_LEFT_BASE,
    leftUpperArm: { y: -0.1, z: -0.58 },
    leftLowerArm: { z: -0.12 },
    leftHand: { y: -0.2, z: 0.35 },
    ...WAVE_LEFT_LEGS,
  },
};

/** 侧伸展：脊柱向左侧屈，双臂一上一下拉开侧腰 */
export const SIDE_STRETCH: PoseDefinition = {
  id: 'pose.side-stretch',
  mask: UPPER_BODY,
  bones: {
    spine: { z: 0.22 },
    neck: { z: 0.06 },
    head: { z: 0.15 },
    leftUpperArm: { x: -0.2, z: 1.45 },
    leftLowerArm: { z: 0.1 },
    leftHand: { z: 0.1 },
    rightUpperArm: { x: -0.2, z: -1.35 },
    rightLowerArm: { z: -0.1 },
  },
};
