import type { ArmPair } from '../../contracts';
import {
  CHIN_REST_RIGHT,
  CROSSED_ARMS,
  EAT_BITE_RIGHT,
  EAT_HOLD,
  GUARD_HEAD,
  HANG,
  STRETCH_FORWARD,
  YAWN_RIGHT,
} from './intents';
import { DESK_POSE_ARM_INTENTS } from './desk-intents';

/**
 * 姿势 → 手臂意图。
 *
 * 数值来自真机对现有欧拉姿势的世界方向采样（2026-11-13），
 * v6.6 起随姿势一起进入 POSES（`PoseDefinition.arms`），不再由 web 侧维护。
 */
export const POSE_ARM_INTENTS: Readonly<Record<string, ArmPair>> = {
  'pose.arms-hang': HANG,
  'pose.gesture-hang': HANG,
  'pose.idle-body': HANG,
  'pose.stance-hands-front': {
    left: {
      upper: [0.654, -0.754, 0.057],
      lower: [-0.128, -0.962, 0.242],
      palm: [-0.973, 0.228, -0.037],
    },
    right: {
      upper: [-0.661, -0.747, 0.066],
      lower: [0.122, -0.963, 0.241],
      palm: [0.975, 0.218, -0.049],
    },
  },
  'pose.stance-hands-pocket': {
    left: {
      upper: [0.746, -0.666, -0.016],
      lower: [0.298, -0.94, 0.164],
      palm: [-0.989, -0.144, 0.036],
    },
    right: {
      upper: [-0.752, -0.659, 0.012],
      lower: [-0.3, -0.938, 0.175],
      palm: [0.988, -0.154, 0],
    },
  },
  'pose.stance-arms-crossed': CROSSED_ARMS,
  'pose.shy': {
    left: {
      upper: [0.163, -0.341, 0.926],
      lower: [-0.983, 0.07, 0.167],
      palm: [-0.04, 0.26, -0.965],
    },
    right: {
      upper: [-0.922, -0.128, 0.366],
      lower: [0.586, -0.187, 0.788],
      palm: [0.745, 0.131, -0.654],
    },
  },
  'pose.palm-up': {
    left: {
      upper: [0.32, -0.92, 0.2],
      lower: [0.52, -0.1, 0.85],
      palm: [0.12, 1, 0.1],
    },
    right: {
      upper: [-0.32, -0.92, 0.2],
      lower: [-0.52, -0.1, 0.85],
      palm: [-0.12, 1, 0.1],
    },
  },
  'pose.clap': {
    left: {
      upper: [0.18, -0.8, 0.57],
      lower: [-0.6, 0.1, 0.79],
      palm: [-0.55, 0.73, 0.4],
    },
    right: {
      upper: [-0.18, -0.8, 0.57],
      lower: [0.6, 0.1, 0.79],
      palm: [0.55, 0.73, 0.4],
    },
  },
  'pose.clap-open': {
    left: {
      upper: [0.18, -0.8, 0.57],
      lower: [-0.15, 0.4, 0.9],
      palm: [-0.9, 0.1, 0.35],
    },
    right: {
      upper: [-0.18, -0.8, 0.57],
      lower: [0.15, 0.4, 0.9],
      palm: [0.9, 0.1, 0.35],
    },
  },
  'pose.tidy-hem': {
    left: {
      upper: [0.3, -0.94, 0.16],
      lower: [-0.18, -0.88, 0.42],
      palm: [0, -0.1, -1],
    },
    right: {
      upper: [-0.3, -0.94, 0.16],
      lower: [0.18, -0.88, 0.42],
      palm: [0, -0.1, -1],
    },
  },
  'pose.point-right': {
    left: HANG.left,
    right: {
      upper: [-0.18, -0.32, 0.93],
      lower: [-0.08, 0.02, 0.99],
      palm: [0.7, -0.6, 0.1],
    },
  },
  'pose.point-left': {
    left: {
      upper: [0.18, -0.32, 0.93],
      lower: [0.08, 0.02, 0.99],
      palm: [-0.7, -0.6, 0.1],
    },
    right: HANG.right,
  },
  'pose.point-front': {
    left: HANG.left,
    right: {
      upper: [-0.05, -0.28, 0.95],
      lower: [0.1, 0.02, 0.99],
      palm: [0.5, -0.7, 0.1],
    },
  },
  'pose.watch': {
    left: {
      upper: [0.28, -0.86, 0.42],
      lower: [-0.3, 0.35, 0.89],
      palm: [0.05, 0.92, 0.35],
    },
    right: HANG.right,
  },
  'pose.write': {
    left: HANG.left,
    right: {
      upper: [-0.3, -0.8, 0.5],
      lower: [0.1, -0.5, 0.86],
      palm: [0, -1, 0.25],
    },
  },
  'pose.strum': {
    left: {
      upper: [0.5, -0.5, 0.7],
      lower: [0.35, 0.3, 0.88],
      palm: [-0.9, 0, 0.35],
    },
    right: {
      upper: [-0.3, -0.72, 0.62],
      lower: [-0.18, 0.05, 0.98],
      palm: [0.3, -0.8, 0.4],
    },
  },
  'pose.salute': {
    left: HANG.left,
    right: {
      upper: [-0.95, -0.1, 0.15],
      lower: [0.7, 0.65, 0.15],
      palm: [-0.2, -0.9, 0.2],
    },
  },
  'pose.cover-mouth': {
    left: HANG.left,
    right: {
      upper: [-0.3, -0.85, 0.35],
      lower: [0.45, 0.85, 0.15],
      palm: [0.1, 0.1, -0.99],
    },
  },
  'pose.offer-hand': {
    left: HANG.left,
    right: {
      upper: [-0.25, -0.55, 0.8],
      lower: [0.12, -0.1, 0.99],
      palm: [0, 1, 0.12],
    },
  },
  'pose.chin-rest': { left: HANG.left, right: CHIN_REST_RIGHT },
  'pose.yawn': { left: HANG.left, right: YAWN_RIGHT },
  'pose.eat-hold': EAT_HOLD,
  'pose.eat-bite': { left: EAT_HOLD.left, right: EAT_BITE_RIGHT },
  'pose.react-guard-head': GUARD_HEAD,
  'pose.wave-raised': {
    left: HANG.left,
    right: {
      upper: [-0.7, 0.3, 0.15],
      lower: [-0.35, 0.9, 0.15],
      palm: [0, 0.15, 1],
    },
  },
  'pose.wave-out': {
    left: HANG.left,
    right: {
      upper: [-0.7, 0.3, 0.15],
      lower: [-0.45, 0.85, 0.18],
      palm: [0, 0.15, 1],
    },
  },
  'pose.wave-in': {
    left: HANG.left,
    right: {
      upper: [-0.7, 0.3, 0.15],
      lower: [0.15, 0.95, 0.12],
      palm: [0, 0.15, 1],
    },
  },
  'pose.wave-left-raised': {
    left: {
      upper: [0.7, 0.3, 0.15],
      lower: [0.35, 0.9, 0.15],
      palm: [0, 0.15, 1],
    },
    right: HANG.right,
  },
  'pose.wave-left-out': {
    left: {
      upper: [0.7, 0.3, 0.15],
      lower: [0.45, 0.85, 0.18],
      palm: [0, 0.15, 1],
    },
    right: HANG.right,
  },
  'pose.wave-left-in': {
    left: {
      upper: [0.7, 0.3, 0.15],
      lower: [-0.15, 0.95, 0.12],
      palm: [0, 0.15, 1],
    },
    right: HANG.right,
  },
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
  // v6.7：桌边动作组（打字 / 看纸 / 翻页 / 托腮 / 够桌角 / 看屏幕 / 离桌 / 拿杯 / 重心）
  ...DESK_POSE_ARM_INTENTS,
};
