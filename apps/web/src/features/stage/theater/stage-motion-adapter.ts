import type { StageMotionGroup } from '@wbfm/shared/schemas';
import type { StageMotionCue } from './stage-motion-cue';

/**
 * 舞台动作安全白名单（v6.11：行为扩容，站姿改为可让位）。
 *
 * 舞台的腿脚由 `VrmStageStance` 固定；v6.11 起行为轨道声明腿脚时站姿让位，
 * 因此全身社交行为可以上台。仍排除会改常驻状态或依赖外部交互的行为。
 */
export const STAGE_SAFE_MOTIONS: readonly string[] = [
  'motion.nod',
  'motion.nod-double',
  'motion.tilt',
  'motion.glance',
  'motion.shake',
  'motion.look-around',
];

/**
 * 舞台可用的全身行为（v6.11 扩容）。
 *
 * 放行条件：行为自带走位/尾帧回站姿，且行为轨道声明了腿脚时由
 * `VrmStageStance` 让位（见 vrm-pose-layer），不再靠「只放行鞠躬」。
 * 仍排除会改常驻状态的 idle/sleep/wake/face-away 与被拎起/落地。
 */
export const STAGE_SAFE_BEHAVIORS: readonly string[] = [
  'behavior.bow',
  'behavior.hands-on-hips',
  'behavior.chin-rest',
  'behavior.hug',
  'behavior.yawn',
  'behavior.eat-rice',
  'behavior.work-focus',
  'behavior.wake',
  'behavior.scold-fat',
  'behavior.head-pat',
];

const GROUP_MOTION: Readonly<Record<StageMotionGroup, string>> = {
  idle: 'motion.nod',
  listening: 'motion.glance',
  thinking: 'motion.tilt',
  working: 'motion.nod-double',
};

export interface StageMotionSource {
  motion: StageMotionGroup;
  motionId?: string;
  behaviorId?: string;
}

/**
 * 台词 cue → 舞台动作。
 * 显式 `motionId` / `behaviorId` 优先；不在白名单时静默回落到分组默认，
 * 动作未注册也不会阻断台词。
 */
export function stageMotionCue(source: StageMotionSource): StageMotionCue {
  if (source.motionId && STAGE_SAFE_MOTIONS.includes(source.motionId)) {
    return { kind: 'motion', id: source.motionId, fadeMs: 160 };
  }
  if (source.behaviorId && STAGE_SAFE_BEHAVIORS.includes(source.behaviorId)) {
    return { kind: 'behavior', id: source.behaviorId };
  }
  return { kind: 'motion', id: GROUP_MOTION[source.motion], fadeMs: 160 };
}
