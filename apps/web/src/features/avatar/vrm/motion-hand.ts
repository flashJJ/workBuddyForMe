import { MOTIONS, POSES, poses } from '@wbfm/motion';

const ARM_BONE = /^(left|right)(UpperArm|LowerArm|Hand|Index|Middle|Ring|Little|Thumb)/;
const FINGER_BONE = /(Index|Middle|Ring|Little|Thumb)/;

function poseUsesHand(poseId: string, hand: 'left' | 'right'): boolean {
  const pose = POSES.find((item) => item.id === poseId);
  if (!pose) return false;
  // 另一侧手常被写成 HANG 垂臂，不算主动占用
  if (pose.arms?.[hand] && pose.arms[hand] !== poses.ARM_INTENTS.HANG[hand]) return true;
  // 只把“手指/主动手臂”算占用：很多姿势的另侧手只是 HANG 垂臂，不应误伤
  return Object.keys(pose.bones).some(
    (bone) => bone.startsWith(hand) && ARM_BONE.test(bone) && FINGER_BONE.test(bone),
  );
}

/**
 * v6.18：剧本动作是否占用某只手。
 *
 * 手持道具期间，若动作也要写同一侧手臂（如撑伞时 point-front），动作会覆盖
 * 握型导致手指扭曲、道具悬空；调用方据此跳过该动作，让持物 grip 独占手部。
 */
export function motionUsesHand(
  motionId: string,
  hand: 'left' | 'right' | 'both',
): boolean {
  const motion = MOTIONS.find((item) => item.id === motionId);
  if (!motion) return false;
  if (hand === 'both') {
    return motion.keys.some((key) => poseUsesHand(key.pose, 'left') || poseUsesHand(key.pose, 'right'));
  }
  return motion.keys.some((key) => poseUsesHand(key.pose, hand));
}
