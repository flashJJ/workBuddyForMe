import {
  STAGE_SAFE_BEHAVIORS,
  STAGE_SAFE_MOTIONS,
  type StageMotionGroup,
} from '@wbfm/shared/schemas';
import type { StageMotionCue } from './stage-motion-cue';

/**
 * v6.18：舞台安全集迁到 `@wbfm/shared/schemas`（生成器与运行时共用，B-119）。
 * 放行条件：行为自带走位/尾帧回站姿，且行为轨道声明腿脚时 `VrmStageStance` 让位。
 */
export { STAGE_SAFE_BEHAVIORS, STAGE_SAFE_MOTIONS };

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
