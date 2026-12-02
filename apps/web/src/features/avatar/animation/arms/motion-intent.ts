import type { BoneMask } from '../contracts';
import type { MotionSample } from '../motion';
import { maskIncludes } from '../mask';
import type { PoseLibrary } from '../pose';
import { ARM_INTENTS, POSE_ARM_INTENTS, type ArmPair } from '@wbfm/motion/poses';

const { HANG } = ARM_INTENTS;
import { lerpIntent, solveArmPair } from './solver';
import type { NormalizedBoneRef } from '../../pose/bones';

const ARM_BONES = new Set([
  'leftUpperArm', 'leftLowerArm', 'leftHand',
  'rightUpperArm', 'rightLowerArm', 'rightHand',
]);

/** 姿势自身是否写了手臂：用于判断缺失意图的一端能否安全回落到 HANG */
function animatesArms(poses: PoseLibrary, id: string): boolean {
  const pose = poses.get(id);
  if (!pose) return false;
  return Object.keys(pose.bones).some((name) => ARM_BONES.has(name));
}

/**
 * 动作采样 → 手臂意图：姿势/混合写完之后统一接管手臂。
 *
 * 只登记了一端的动作也接管：缺失端回自然垂臂，避免整段退回欧拉插值
 * （欧拉会经过「手臂水平」的中间态，跨模型还会反关节）。
 * 例外：缺失端姿势自己写了手臂又没有意图时保留欧拉（不静默，返回降级 id），
 * 避免把未知姿势的手臂强行按到垂臂上。
 *
 * 返回 null = 由意图接管且两端完整；否则返回需要补意图的姿势 id（降级标记）。
 */
export function applyMotionArmIntent(
  bones: Map<string, NormalizedBoneRef>,
  frameYaw: number,
  sample: MotionSample,
  weight: number,
  mask: BoneMask,
  poses: PoseLibrary,
): string | null {
  if (!maskIncludes(mask, 'leftArm') && !maskIncludes(mask, 'rightArm')) return null;
  const from = POSE_ARM_INTENTS[sample.from];
  const to = POSE_ARM_INTENTS[sample.to];
  if (!from && !to) return null;
  if (!from && animatesArms(poses, sample.from)) return sample.from;
  if (!to && animatesArms(poses, sample.to)) return sample.to;
  const fromPair: ArmPair = from ?? HANG;
  const toPair: ArmPair = to ?? HANG;
  const t = sample.from === sample.to ? 1 : sample.t;
  solveArmPair(
    bones,
    {
      left: lerpIntent(fromPair.left, toPair.left, t),
      right: lerpIntent(fromPair.right, toPair.right, t),
    },
    weight,
    frameYaw,
  );
  return null;
}
