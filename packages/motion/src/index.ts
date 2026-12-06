/** v4.0 M2：动效纯数据包（类型、默认内容与注册表），不依赖渲染库 */
export * from './contracts';
export * from './runtime';
export * as poses from './poses';
export * as motions from './motions';
export * as behaviors from './behaviors';
export { POSES } from './poses';
export { MOTIONS } from './motions';
export { BEHAVIORS } from './behaviors';
export { DEFAULT_MOTION_CONTENT, type MotionContent } from './content';
export {
  motionPackPayloadSchema,
  type MotionPackBehavior,
  type MotionPackMotion,
  type MotionPackPayload,
  type MotionPackPose,
} from './pack';
