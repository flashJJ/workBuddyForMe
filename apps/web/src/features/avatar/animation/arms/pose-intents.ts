import {
  CHIN_REST_RIGHT,
  EAT_BITE_RIGHT,
  EAT_HOLD,
  HANG,
  YAWN_RIGHT,
  type ArmPair,
} from './intents';

/**
 * 待机余兴/姿势 → 手臂意图。
 *
 * 数值来自真机对现有欧拉姿势的世界方向采样（2026-11-13）：
 * 保持已验收的观感，同时把方向与腕 roll 收归求解器。
 * 只登记需要接管手臂的姿势；未登记的姿势继续走原欧拉路径。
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
  'pose.stance-arms-crossed': {
    left: {
      upper: [0.808, -0.589, -0.011],
      lower: [-0.294, -0.939, 0.181],
      palm: [-0.794, 0.603, -0.073],
    },
    right: {
      upper: [-0.814, -0.581, 0],
      lower: [0.288, -0.941, 0.177],
      palm: [0.799, 0.596, -0.083],
    },
  },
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
  /**
   * 摊手（无奈 / 不知道）：大臂自然下垂附近，小臂前平举、掌心向上。
   * 数值按人体语义给定，不抄欧拉：A-pose 与 T-pose 模型的局部轴不同，
   * 只有世界方向能跨模型保持一致。
   */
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
  /** 鼓掌合掌：大臂垂在体侧，小臂向前内收，双手在胸前中线合拢，掌心内上相对 */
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
  /** 鼓掌张开：小臂朝前拉开，掌根分开、掌心仍相对 */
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
  /** 整理衣角：双手垂在髋前，小臂略内收，掌心朝向身体 */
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
  /** 指右前：右臂前伸、小臂接近伸直，左手垂臂 */
  'pose.point-right': {
    left: HANG.left,
    right: {
      upper: [-0.18, -0.32, 0.93],
      lower: [-0.08, 0.02, 0.99],
      palm: [0.7, -0.6, 0.1],
    },
  },
  /** 指左前（指右的镜像） */
  'pose.point-left': {
    left: {
      upper: [0.18, -0.32, 0.93],
      lower: [0.08, 0.02, 0.99],
      palm: [-0.7, -0.6, 0.1],
    },
    right: HANG.right,
  },
  /** 指正前：右臂向身体中线前伸 */
  'pose.point-front': {
    left: HANG.left,
    right: {
      upper: [-0.05, -0.28, 0.95],
      lower: [0.1, 0.02, 0.99],
      palm: [0.5, -0.7, 0.1],
    },
  },
  /** 看表：左腕抬到胸前、掌心向上，右手垂臂 */
  'pose.watch': {
    left: {
      upper: [0.28, -0.86, 0.42],
      lower: [-0.3, 0.35, 0.89],
      palm: [0.05, 0.92, 0.35],
    },
    right: HANG.right,
  },
  /** 写字：右手落在身前桌面高度、掌心向下，左手垂臂 */
  'pose.write': {
    left: HANG.left,
    right: {
      upper: [-0.3, -0.8, 0.5],
      lower: [0.1, -0.5, 0.86],
      palm: [0, -1, 0.25],
    },
  },
  /** 弹奏：左手扶琴颈、右手在身前扫弦 */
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
  /** 敬礼：右手到太阳穴、掌心朝下，左手垂臂 */
  'pose.salute': {
    left: HANG.left,
    right: {
      upper: [-0.95, -0.1, 0.15],
      lower: [0.7, 0.65, 0.15],
      palm: [-0.2, -0.9, 0.2],
    },
  },
  /** 掩口：右手挡在嘴前、掌心朝向自己，左手垂臂 */
  'pose.cover-mouth': {
    left: HANG.left,
    right: {
      upper: [-0.3, -0.85, 0.35],
      lower: [0.45, 0.85, 0.15],
      palm: [0.1, 0.1, -0.99],
    },
  },
  /** 伸手邀请：右臂前伸、掌心向上，左手垂臂 */
  'pose.offer-hand': {
    left: HANG.left,
    right: {
      upper: [-0.25, -0.55, 0.8],
      lower: [0.12, -0.1, 0.99],
      palm: [0, 1, 0.12],
    },
  },
  /** 托腮 / 打哈欠 / 干饭：单臂动作与执行器共用同一张意图表 */
  'pose.chin-rest': { left: HANG.left, right: CHIN_REST_RIGHT },
  'pose.yawn': { left: HANG.left, right: YAWN_RIGHT },
  'pose.eat-hold': EAT_HOLD,
  'pose.eat-bite': { left: EAT_HOLD.left, right: EAT_BITE_RIGHT },
  /** 右手挥手：大臂抬到肩侧、小臂竖起，三帧只摆小臂；左手垂臂 */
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
  /** 左手挥手（右手挥手的镜像） */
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
  /** 伸懒腰上举：双臂接近竖直、掌心朝前 */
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
  /** 侧伸展：左臂上举、右臂下垂，一上一下拉开侧腰 */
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
