import type { ArmPair } from '../../contracts';
import { STRETCH_FORWARD } from './intents';

/** v6.6：伸展/侧伸姿势手臂意图（从 pose-intents.ts 拆出守行数门禁） */
export const STRETCH_POSE_ARM_INTENTS: Readonly<Record<string, ArmPair>> = {
  'pose.stance-stretch-forward': STRETCH_FORWARD,
  'pose.stance-stretch-up': {
    left: {
      upper: [0.35, 0.9, 0.2],
      lower: [0.3, 0.93, 0.15],
      palm: [0, 0.1, 1],
    },
    right: {
      upper: [-0.35, 0.9, 0.2],
      lower: [-0.3, 0.93, 0.15],
      palm: [0, 0.1, 1],
    },
  },
  'pose.side-stretch': {
    left: {
      upper: [0.75, 0.62, 0.15],
      lower: [0.8, 0.55, 0.1],
      palm: [0.3, 0.4, 0.86],
    },
    right: {
      upper: [-0.3, -0.95, 0.12],
      lower: [-0.3, -0.95, 0.12],
      palm: [0.85, -0.2, 0.3],
    },
  },
};
