import { POSE_ARM_INTENTS } from '@wbfm/motion/poses';
import type { MotionLibrary } from '../motion';
import type { PoseLibrary } from '../pose';
import { POSE_EXECUTORS } from '../adapters/vrm-executors';

const ARM_BONES = new Set([
  'leftUpperArm', 'leftLowerArm', 'leftHand',
  'rightUpperArm', 'rightLowerArm', 'rightHand',
]);

/**
 * v7.14：动作是否写手臂（执行器 / 手臂意图 / 手臂骨骼欧拉任一命中）。
 * 纯头/躯干动作不应压制垂臂层，否则待机 clip 本身没写手臂时会露出绑定 T-pose。
 */
export function motionWritesArms(
  motionId: string,
  motions: MotionLibrary,
  poses: PoseLibrary,
): boolean {
  const motion = motions.get(motionId);
  if (!motion) return false;
  return motion.keys.some((key) => {
    if (POSE_EXECUTORS[key.pose]) return true;
    const pose = poses.get(key.pose);
    if (!pose) return false;
    if (pose.arms || POSE_ARM_INTENTS[key.pose]) return true;
    return Object.keys(pose.bones).some((bone) => ARM_BONES.has(bone));
  });
}
