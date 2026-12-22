import {
  ARM_INTENTS,
  BOW as BOW_POSE,
  CHIN_REST,
  EAT_HOLD,
  HANDS_ON_HIPS as HANDS_ON_HIPS_POSE,
  HUG as HUG_POSE,
  PROP_GRIPS,
  REACT_FLINCH,
  REACT_NUZZLE,
  SCOLD_HUFF as SCOLD_HUFF_POSE,
  YAWN,
} from '@wbfm/motion/poses';
import { applyPose } from '../pose';
import { aimEatCycle, aimStretchCycle } from './vrm-arm-cycles';
import { aimLeanDesk, aimLiftStruggle } from './vrm-gesture-arms';
import { solveArm, solveArmPair, solveHang, solveHangSide } from '../arms/solver';
import {
  LIFT_ARMS,
  LIFT_LEGS,
  STRETCH_TORSO,
  TORSO_MASK,
  aimHugArms,
  aimLimbs,
  curlHands,
  holdExecutor,
  type PoseExecutor,
} from './executors/executor-support';

export type { PoseExecutor } from './executors/executor-support';
export { TRANSITION_EXECUTORS, curlHands, resolveTransitionExecutor } from './executors/executor-support';

const { BOW, CHIN_REST_RIGHT, HANDS_ON_HIPS, HANG, SCOLD_HUFF, YAWN_RIGHT } = ARM_INTENTS;
export const POSE_EXECUTORS: Readonly<Record<string, PoseExecutor>> = {
  'pose.arms-hang': (skeleton, bones, weight, t, frameYaw = 0) => {
    // weight 0 表示「让位给 clip 自带手臂动画」，不能强行覆盖
    if (weight <= 0) return;
    solveHang(bones, weight, t, frameYaw);
    curlHands(bones, weight, skeleton.rigFrame.handRig);
  },
  'pose.prop-hold': holdExecutor(PROP_GRIPS.generic),
  'pose.hold-book': holdExecutor(PROP_GRIPS.book),
  'pose.hold-cup': holdExecutor(PROP_GRIPS.cup),
  'pose.hold-stem': holdExecutor(PROP_GRIPS.stem),
  'pose.hold-phone': holdExecutor(PROP_GRIPS.phone),
  'pose.hold-mic': holdExecutor(PROP_GRIPS.mic),
  'pose.hold-bottle': holdExecutor(PROP_GRIPS.bottle),
  'pose.hold-umbrella': holdExecutor(PROP_GRIPS.umbrella),
  'pose.hold-fan': holdExecutor(PROP_GRIPS.fan),
  'pose.hold-paper': holdExecutor(PROP_GRIPS.paper),
  /** 手势退出基准：无论权重都写自然垂臂，供 exit 轨道做回落基准 */
  'pose.gesture-hang': (skeleton, bones, _weight, _t, frameYaw = 0) => {
    solveHang(bones, 1, 0, frameYaw);
    curlHands(bones, 1, skeleton.rigFrame.handRig);
  },
  'pose.arms-limp': (_skeleton, bones, weight, t, frameYaw = 0) => {
    solveHang(bones, weight, t, frameYaw);
    aimLimbs(bones, weight, t, LIFT_ARMS, frameYaw);
  },
  'pose.legs-dangle': (_skeleton, bones, weight, t, frameYaw = 0) =>
    aimLimbs(bones, weight, t, LIFT_LEGS, frameYaw),
  'pose.lift-struggle': (skeleton, bones, weight, t, frameYaw = 0) => {
    if (weight <= 0) return;
    aimLiftStruggle(skeleton, bones, weight, t, frameYaw);
  },
  'pose.react-flinch': (skeleton, bones, weight, _t, frameYaw = 0) => {
    applyPose(skeleton, REACT_FLINCH, { weight, mask: TORSO_MASK });
    aimHugArms(bones, weight, true, frameYaw);
  },
  'pose.react-nuzzle': (skeleton, bones, weight, _t, frameYaw = 0) => {
    applyPose(skeleton, REACT_NUZZLE, { weight, mask: TORSO_MASK });
    solveArmPair(bones, HANG, weight, frameYaw);
    curlHands(bones, weight, skeleton.rigFrame.handRig);
  },
  'pose.bow': (skeleton, bones, weight, _t, frameYaw = 0) => {
    applyPose(skeleton, BOW_POSE, { weight, mask: TORSO_MASK });
    // 躯干前倾时双臂略前摆，双手不要藏到身后
    solveArmPair(bones, BOW, weight, frameYaw);
    curlHands(bones, weight, skeleton.rigFrame.handRig);
  },
  'pose.hands-on-hips': (skeleton, bones, weight, _t, frameYaw = 0) => {
    applyPose(skeleton, HANDS_ON_HIPS_POSE, { weight, mask: TORSO_MASK });
    solveArmPair(bones, HANDS_ON_HIPS, weight, frameYaw);
    curlHands(bones, weight, skeleton.rigFrame.handRig);
  },
  'pose.scold-huff': (skeleton, bones, weight, _t, frameYaw = 0) => {
    applyPose(skeleton, SCOLD_HUFF_POSE, { weight, mask: TORSO_MASK });
    solveArmPair(bones, SCOLD_HUFF, weight, frameYaw);
    curlHands(bones, weight, skeleton.rigFrame.handRig);
  },
  'pose.chin-rest': (skeleton, bones, weight, _t, frameYaw = 0) => {
    applyPose(skeleton, CHIN_REST, { weight, mask: TORSO_MASK });
    solveHangSide(bones, 'left', weight, 0, frameYaw);
    solveArm(bones, 'right', CHIN_REST_RIGHT, weight, frameYaw);
    curlHands(bones, weight, skeleton.rigFrame.handRig);
  },
  'pose.yawn': (skeleton, bones, weight, _t, frameYaw = 0) => {
    applyPose(skeleton, YAWN, { weight, mask: TORSO_MASK });
    solveHangSide(bones, 'left', weight, 0, frameYaw);
    solveArm(bones, 'right', YAWN_RIGHT, weight, frameYaw);
    curlHands(bones, weight, skeleton.rigFrame.handRig);
  },
  'pose.hug': (skeleton, bones, weight, _t, frameYaw = 0) => {
    applyPose(skeleton, HUG_POSE, { weight, mask: TORSO_MASK });
    aimHugArms(bones, weight, false, frameYaw);
    curlHands(bones, weight, skeleton.rigFrame.handRig);
  },
  'pose.lean-desk': (skeleton, bones, weight, _t, frameYaw = 0) =>
    aimLeanDesk(skeleton, bones, weight, frameYaw),
  'pose.stretch-cycle': (skeleton, bones, weight, t, frameYaw = 0) => {
    applyPose(skeleton, STRETCH_TORSO, { weight });
    aimStretchCycle(bones, weight, t, frameYaw);
    curlHands(bones, weight, skeleton.rigFrame.handRig);
  },
  'pose.eat-cycle': (skeleton, bones, weight, t, frameYaw = 0) => {
    applyPose(skeleton, EAT_HOLD, { weight, mask: TORSO_MASK });
    aimEatCycle(bones, weight, t, frameYaw);
    curlHands(bones, weight, skeleton.rigFrame.handRig);
  },
};
