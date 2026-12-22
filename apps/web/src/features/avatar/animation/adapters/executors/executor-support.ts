import * as THREE from 'three';
import { aimBone } from '../../../performance/arm-relax';
import type { NormalizedBoneRef } from '../../../pose/bones';
import {
  ARM_INTENTS,
  FINGER_SEGMENTS,
  HAND_POSES,
  HAND_SHAPES,
  gripPoseForHand,
  type ArmVec,
  type FingerName,
  type PropGripSpec,
} from '@wbfm/motion/poses';
import type { BoneMask, PoseDefinition } from '../../contracts';
import { applyPose } from '../../pose';
import { lerpIntent, solveArm, solveArmTargets } from '../../arms/solver';
import { handCurlSign, type HandRig, type Skeleton } from '../../skeleton';

const { HANG, HUG, LIFT_ARM } = ARM_INTENTS;
/**
 * 姿势执行器：局部欧拉无法表达的姿势（世界空间朝向求解）。
 *
 * 垂臂沿用 performance/arm-relax.ts；悬空四肢沿用迁移前的目标方向与相位，
 * 保证迁移前后视觉一致。
 */
export type PoseExecutor = (
  skeleton: Skeleton,
  normBones: Map<string, NormalizedBoneRef>,
  weight: number,
  t: number,
  /** 额外转身角（弧度）：世界方向目标随身体朝向旋转，背对时不镜像到中线 */
  frameYaw?: number,
) => void;

export interface Limb {
  side: 'left' | 'right';
  upper: string;
  lower: string;
  end: string;
  u: readonly [number, number, number];
  l: readonly [number, number, number];
  phase: number;
  w: number;
  /** 有掌心意图时走统一求解器；腿省略 */
  palm?: ArmVec;
}

export const LIFT_ARMS: readonly Limb[] = [
  { side: 'left', upper: 'leftUpperArm', lower: 'leftLowerArm', end: 'leftHand', u: [0.28, -1, -0.1], l: [0.1, -1, 0.12], phase: 0, w: 1, palm: LIFT_ARM.left.palm },
  { side: 'right', upper: 'rightUpperArm', lower: 'rightLowerArm', end: 'rightHand', u: [-0.28, -1, -0.1], l: [-0.1, -1, 0.12], phase: 0.9, w: 1, palm: LIFT_ARM.right.palm },
];

export const LIFT_LEGS: readonly Limb[] = [
  { side: 'left', upper: 'leftUpperLeg', lower: 'leftLowerLeg', end: 'leftFoot', u: [0.06, -1, 0.3], l: [0.03, -1, -0.2], phase: 0.4, w: 0.8 },
  { side: 'right', upper: 'rightUpperLeg', lower: 'rightLowerLeg', end: 'rightFoot', u: [-0.06, -1, 0.3], l: [-0.03, -1, -0.2], phase: 1.2, w: 0.8 },
];

/**
 * v3.0 M1：点击反应的“向前环抱”。
 * 从垂臂意图插值到拥抱意图（含掌心），避免欧拉插值经过「手臂水平」的中间态。
 */

/** v6.6：躯干只取 L1 姿势的脊柱/头，避免与姿势数据两份拷贝漂移 */
export const TORSO_MASK: BoneMask = { include: ['spine', 'head'] };
/** 伸懒腰躯干：微微后仰、抬头（L1 的 stretch-cycle 只登记 id，这里补躯干） */
export const STRETCH_TORSO: PoseDefinition = {
  id: 'pose.stretch.torso',
  mask: TORSO_MASK,
  bones: { spine: { x: -0.12 }, neck: { x: -0.06 }, head: { x: -0.12 } },
};

const AIM = new THREE.Vector3();
const CURL_AXIS = new THREE.Vector3(0, 0, 1);
const CURL_QUAT = new THREE.Quaternion();

/**
 * 自然手型：直接复用 L1 的 relaxed 手型（MCP / PIP / DIP 逐节微屈）。
 * 归一化骨架的 rest 为 T-pose、掌心朝下，因此手指屈曲轴是局部 Z：
 * 左手 +Z、右手 -Z；手指继承手臂旋转，垂臂后仍指向掌心一侧。
 */
const FINGER_CURLS = HAND_SHAPES.relaxed.fingers;

const HAND_POSE_BY_ID = new Map(HAND_POSES.map((pose) => [pose.id, pose]));

/** v6.6：持物执行器 = 手臂意图 + 手型；锚点与朝向由 manifest 负责 */
export function holdExecutor(grip: PropGripSpec): PoseExecutor {
  return (skeleton, bones, weight, _t, frameYaw = 0) => {
    if (weight <= 0) return;
    const side = grip.hand === 'left' ? 'left' : 'right';
    solveArm(bones, side, grip[side], weight, frameYaw);
    if (grip.hand === 'both') solveArm(bones, 'left', grip.left, weight, frameYaw);
    const handPose = HAND_POSE_BY_ID.get(gripPoseForHand(side, grip.handShape));
    if (handPose) applyPose(skeleton, handPose, { weight, additive: false });
    if (grip.hand === 'both') {
      const leftHand = HAND_POSE_BY_ID.get(gripPoseForHand('left', grip.handShape));
      if (leftHand) applyPose(skeleton, leftHand, { weight, additive: false });
    }
  };
}

/** 双手自然微屈；weight 0..1，直接写 base × 屈曲角，避免逐帧累加 */
export function curlHands(
  bones: Map<string, NormalizedBoneRef>,
  weight: number,
  rig: HandRig = 'vrm0',
): void {
  if (weight <= 0) return;
  for (const side of ['left', 'right'] as const) {
    const sign = handCurlSign(side, rig);
    for (const [finger, segments] of Object.entries(FINGER_SEGMENTS)) {
      const curls = FINGER_CURLS[finger as FingerName].curls;
      for (let i = 0; i < segments.length; i += 1) {
        const ref = bones.get(`${side}${segments[i]}`);
        if (!ref) continue;
        CURL_QUAT.setFromAxisAngle(CURL_AXIS, sign * (curls[i] ?? 0) * weight);
        ref.node.quaternion.copy(ref.baseQuat).multiply(CURL_QUAT);
      }
    }
  }
}

export function aimLimbs(
  bones: Map<string, NormalizedBoneRef>,
  weight: number,
  t: number,
  limbs: readonly Limb[],
  frameYaw = 0,
): void {
  if (weight <= 0) return;
  for (const limb of limbs) {
    const upper = bones.get(limb.upper);
    const lower = bones.get(limb.lower);
    const end = bones.get(limb.end);
    if (!upper || !lower || !end) continue;
    const sway = Math.sin(t * 1.9 + limb.phase) * 0.03;
    if (limb.palm) {
      solveArmTargets(
        bones,
        limb.side,
        [limb.u[0] + sway, limb.u[1], limb.u[2]],
        [limb.l[0] + sway * 0.6, limb.l[1], limb.l[2]],
        limb.palm,
        weight * limb.w,
        frameYaw,
      );
      continue;
    }
    AIM.set(limb.u[0] + sway, limb.u[1], limb.u[2]);
    aimBone(upper.node, lower.node, AIM, weight * limb.w);
    AIM.set(limb.l[0] + sway * 0.6, limb.l[1], limb.l[2]);
    aimBone(lower.node, end.node, AIM, weight * limb.w);
  }
}

export function aimHugArms(
  bones: Map<string, NormalizedBoneRef>,
  progress: number,
  fromHang = true,
  frameYaw = 0,
): void {
  const t = Math.max(0, Math.min(1, progress));
  for (const side of ['left', 'right'] as const) {
    if (fromHang) {
      solveArm(bones, side, lerpIntent(HANG[side], HUG[side], t), 1, frameYaw);
    } else {
      // 行为轨道：从当前基准（上一姿势）直接向拥抱目标过渡
      solveArm(bones, side, HUG[side], t, frameYaw);
    }
  }
}

/**
 * 过渡协议执行器：动作进出时按采样进度在世界方向间插值（0=原始姿态，1=目标姿态）
 */
export const TRANSITION_EXECUTORS: ReadonlySet<string> = new Set([
  'pose.react-flinch',
  'pose.bow',
  'pose.hands-on-hips',
  'pose.chin-rest',
  'pose.yawn',
  'pose.hug',
]);

/**
 * 动作采样段 → 过渡执行器与进度：
 * - 进入（to 是执行器姿势）= t；停留（from=to）= 1；退出（from 是执行器姿势）= 1-t。
 */
export function resolveTransitionExecutor(
  from: string,
  to: string,
  t: number,
): { id: string; progress: number } | null {
  if (TRANSITION_EXECUTORS.has(from)) return { id: from, progress: to === from ? 1 : 1 - t };
  if (TRANSITION_EXECUTORS.has(to)) return { id: to, progress: t };
  return null;
}
