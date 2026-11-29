import type { MotionDefinition } from '../../contracts';

/**
 * v6.0 M1：表演动作扩容（16 条）。
 *
 * 首尾统一回到中立锚点，方便 sequence 任意拼接；
 * `motion.point` 通过 directions 提供 left / front 变体，right 缺向回退基础动作。
 */

interface HoldOptions {
  anchor?: string;
  enterMs?: number;
  holdMs?: number;
}

function holdMotion(id: string, pose: string, options: HoldOptions = {}): MotionDefinition {
  const anchor = options.anchor ?? 'pose.idle-body';
  const enterMs = options.enterMs ?? 500;
  const holdMs = options.holdMs ?? 1200;
  return {
    id,
    durationMs: enterMs + holdMs + enterMs,
    keys: [
      { at: 0, pose: anchor },
      { at: enterMs, pose, easing: 'easeOut' },
      { at: enterMs + holdMs, pose },
      { at: enterMs + holdMs + enterMs, pose: anchor, easing: 'easeInOut' },
    ],
  };
}

/** 指向（默认右前）：sequence 可传 direction 切换左右 / 正前 */
export const POINT_MOTION: MotionDefinition = {
  ...holdMotion('motion.point', 'pose.point-right'),
  directions: { left: 'motion.point-left', front: 'motion.point-front' },
};
export const POINT_LEFT_MOTION: MotionDefinition = holdMotion(
  'motion.point-left',
  'pose.point-left',
);
export const POINT_FRONT_MOTION: MotionDefinition = holdMotion(
  'motion.point-front',
  'pose.point-front',
);

/** 摊手：无奈 / 不知道 */
export const PALM_UP_MOTION: MotionDefinition = holdMotion('motion.palm-up', 'pose.palm-up');

/** 鼓掌：两次拍手 + 回中立 */
export const CLAP_MOTION: MotionDefinition = {
  id: 'motion.clap',
  durationMs: 1800,
  keys: [
    { at: 0, pose: 'pose.idle-body' },
    { at: 300, pose: 'pose.clap', easing: 'easeOut' },
    { at: 550, pose: 'pose.clap-open', easing: 'easeInOut' },
    { at: 800, pose: 'pose.clap', easing: 'easeIn' },
    { at: 1050, pose: 'pose.clap-open', easing: 'easeInOut' },
    { at: 1800, pose: 'pose.idle-body', easing: 'easeInOut' },
  ],
};

/** 思考：托腮停留 */
export const THINK_MOTION: MotionDefinition = holdMotion('motion.think', 'pose.chin-rest', {
  enterMs: 600,
  holdMs: 1600,
});

/** 看表 */
export const WATCH_MOTION: MotionDefinition = holdMotion('motion.watch', 'pose.watch');

/** 整理衣角 */
export const TIDY_HEM_MOTION: MotionDefinition = holdMotion('motion.tidy-hem', 'pose.tidy-hem');

/** 敬礼 */
export const SALUTE_MOTION: MotionDefinition = holdMotion('motion.salute', 'pose.salute');

/** 掩口 */
export const COVER_MOUTH_MOTION: MotionDefinition = holdMotion(
  'motion.cover-mouth',
  'pose.cover-mouth',
);

/** 伸手邀请 */
export const OFFER_HAND_MOTION: MotionDefinition = holdMotion(
  'motion.offer-hand',
  'pose.offer-hand',
);

/** 摸口袋 */
export const CHECK_POCKET_MOTION: MotionDefinition = holdMotion(
  'motion.check-pocket',
  'pose.stance-hands-pocket',
);

/** 左手挥手：抬 → 外摆 → 内摆 → 外摆 → 内摆 → 放下 */
export const WAVE_LEFT_MOTION: MotionDefinition = {
  id: 'motion.wave-left',
  durationMs: 1900,
  keys: [
    { at: 0, pose: 'pose.arms-hang' },
    { at: 350, pose: 'pose.wave-left-raised', easing: 'easeOut' },
    { at: 650, pose: 'pose.wave-left-out', easing: 'easeInOut' },
    { at: 850, pose: 'pose.wave-left-in', easing: 'easeInOut' },
    { at: 1050, pose: 'pose.wave-left-out', easing: 'easeInOut' },
    { at: 1250, pose: 'pose.wave-left-in', easing: 'easeInOut' },
    { at: 1450, pose: 'pose.wave-left-raised', easing: 'easeInOut' },
    { at: 1900, pose: 'pose.arms-hang', easing: 'easeInOut' },
  ],
};

/** 好奇歪头：左右看两下 */
export const HEAD_TILT_CURIOUS_MOTION: MotionDefinition = {
  id: 'motion.head-tilt-curious',
  durationMs: 1600,
  keys: [
    { at: 0, pose: 'pose.head-neutral' },
    { at: 350, pose: 'pose.head-tilt-left', easing: 'easeOut' },
    { at: 800, pose: 'pose.head-tilt-right', easing: 'easeInOut' },
    { at: 1600, pose: 'pose.head-neutral', easing: 'easeInOut' },
  ],
};

/** 侧伸展：向右屈体拉开侧腰 */
export const SIDE_STRETCH_MOTION: MotionDefinition = holdMotion(
  'motion.side-stretch',
  'pose.side-stretch',
  { enterMs: 700, holdMs: 1400 },
);

/** 慢点头：一次幅度更大的确认 */
export const NOD_SLOW_MOTION: MotionDefinition = {
  id: 'motion.nod-slow',
  durationMs: 1600,
  keys: [
    { at: 0, pose: 'pose.head-neutral' },
    { at: 500, pose: 'pose.head-down', easing: 'easeInOut' },
    { at: 1000, pose: 'pose.head-down' },
    { at: 1600, pose: 'pose.head-neutral', easing: 'easeInOut' },
  ],
};

/** 本轮新增动作注册表（由 motions/index.ts 汇总进 MOTIONS） */
export const PERFORM_MOTIONS: readonly MotionDefinition[] = [
  POINT_MOTION,
  POINT_LEFT_MOTION,
  POINT_FRONT_MOTION,
  PALM_UP_MOTION,
  CLAP_MOTION,
  THINK_MOTION,
  WATCH_MOTION,
  TIDY_HEM_MOTION,
  SALUTE_MOTION,
  COVER_MOUTH_MOTION,
  OFFER_HAND_MOTION,
  CHECK_POCKET_MOTION,
  WAVE_LEFT_MOTION,
  HEAD_TILT_CURIOUS_MOTION,
  SIDE_STRETCH_MOTION,
  NOD_SLOW_MOTION,
];
