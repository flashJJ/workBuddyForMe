import type { PoseDefinition } from '../contracts';
import { withArmSemantics } from './semantics';
import { BASE_POSES } from './registry/base-poses';

export {
  FINGER_SEGMENTS,
  HAND_SHAPES,
  type FingerName,
  type FingerPose,
  type HandShape,
  type HandShapeName,
} from './hands';

export {
  ARMS_HANG,
  ARMS_LIMP,
  GESTURE_HANG,
  WAVE_IN,
  WAVE_OUT,
  WAVE_RAISED,
} from './arms';

export {
  BOW,
  CHIN_REST,
  EAT_BITE,
  EAT_CYCLE,
  EAT_HOLD,
  HANDS_ON_HIPS,
  HUG,
  YAWN,
} from './daily';

export {
  HAND_LEFT_CUP_HOLD,
  HAND_LEFT_FIST,
  HAND_LEFT_OPEN,
  HAND_LEFT_RELAXED,
  HAND_LEFT_STEM_GRIP,
  HAND_LEFT_SUPPORT,
  HAND_POSES,
  HAND_RIGHT_CUP_HOLD,
  HAND_RIGHT_FIST,
  HAND_RIGHT_OPEN,
  HAND_RIGHT_RELAXED,
  HAND_RIGHT_STEM_GRIP,
  HAND_RIGHT_SUPPORT,
  PROP_HOLD,
} from './hands';

export {
  HEAD_DOWN,
  HEAD_GLANCE_LEFT,
  HEAD_GLANCE_RIGHT,
  HEAD_LIFT,
  HEAD_LOOK_UP_LEFT,
  HEAD_LOOK_UP_RIGHT,
  HEAD_NEUTRAL,
  HEAD_SHAKE_LEFT,
  HEAD_SHAKE_RIGHT,
  HEAD_TILT_LEFT,
  HEAD_TILT_RIGHT,
  HEAD_UP,
} from './head';

export {
  LEGS_DANGLE,
  LEGS_STAND,
  STOMP_DOWN,
  STOMP_LIFT,
} from './legs';

export {
  LIFT_STRUGGLE,
} from './lift';

export {
  IDLE_BODY,
  IDLE_TORSO,
  SCOLD_HUFF,
  SHY,
  SIT_READY,
  STANCE_ARMS_CROSSED,
  STANCE_HANDS_FRONT,
  STANCE_HANDS_POCKET,
  STANCE_LEAN_WALL,
  STANCE_NEUTRAL,
  STANCE_STRETCH_FORWARD,
  STANCE_STRETCH_UP,
  STANCE_TIPTOE,
  STANCE_WEIGHT_LEFT,
  STANCE_WEIGHT_RIGHT,
  STRETCH_CYCLE,
} from './posture';

export {
  REACT_DODGE_LEFT,
  REACT_FLINCH,
  REACT_GUARD_HEAD,
  REACT_LEAN_BACK,
  REACT_NUZZLE,
  REACT_STARTLE,
} from './react';

export {
  CROUCH,
  KNEEL,
  LEAN_DESK,
  SIT_CROSS_LEGGED,
  SIT_DESK,
  SIT_FLOOR,
  SIT_SILL,
} from './sitting';

export {
  CLAP,
  CLAP_OPEN,
  COVER_MOUTH,
  OFFER_HAND,
  PALM_UP,
  POINT_FRONT,
  POINT_LEFT,
  POINT_RIGHT,
  SALUTE,
  SIDE_STRETCH,
  STRUM,
  TIDY_HEM,
  WATCH,
  WAVE_LEFT_IN,
  WAVE_LEFT_OUT,
  WAVE_LEFT_RAISED,
  WRITE,
} from './perform';

export {
  LAND_SETTLE,
  SCRUFF_ARCH,
} from './torso';

/** v6.6：POSES 是唯一对外的姿势快照；带意图的姿势自动携带 arms 并去掉手臂欧拉 */
export const POSES: readonly PoseDefinition[] = withArmSemantics(BASE_POSES);

/** 语义层（手臂意图 / 持物握法 / 姿势注册）统一从 semantics 子目录导出 */
export * from './semantics';
export * from './desk';
