/** v6.6：姿势语义子域 barrel（手臂意图 / 持物 grip / POSES 构造）。 */
export * as ARM_INTENTS from './intents';
export { lerpArmPair, mirrorIntent, palmInward } from './intents';
export type { ArmIntent, ArmPair, ArmVec } from './intents';
export { POSE_ARM_INTENTS } from './pose-intents';
export { PROP_GRIPS, HOLD_GRIP_BY_POSE, gripForPose, gripPoseForHand } from './grips';
export type { PropGripSpec } from './grips';
export { withArmSemantics } from './registry';
export { PREVIEW_POSES, isPreviewPose } from './preview';
