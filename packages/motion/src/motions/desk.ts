import type { MotionDefinition } from '../contracts';

/**
 * v6.7：桌边动作组（L2）。
 *
 * 全部由 L1 桌边姿势组合而成，手臂方向由 `pose.desk-*` 自带的 arms 意图提供；
 * 这里的时长与停顿来自参考动作的节奏观察（见 docs/plan/archive/v6/v6.7/reference-sources.md）。
 */

/** 打字循环：指腹轻点，双臂几乎不动，1.8s 一轮 */
export const DESK_TYPE_LOOP: MotionDefinition = {
  id: 'motion.desk-type-loop',
  durationMs: 1800,
  loop: true,
  keys: [
    { at: 0, pose: 'pose.desk-type' },
    { at: 280, pose: 'pose.desk-type-tap', easing: 'easeInOut' },
    { at: 560, pose: 'pose.desk-type' },
    { at: 1050, pose: 'pose.desk-type-tap', easing: 'easeInOut' },
    { at: 1330, pose: 'pose.desk-type' },
    { at: 1800, pose: 'pose.desk-type' },
  ],
};

/** 翻页：压纸 → 捏页 → 翻过 → 回位，2.6s */
export const PAGE_TURN: MotionDefinition = {
  id: 'motion.page-turn',
  durationMs: 2600,
  keys: [
    { at: 0, pose: 'pose.desk-read' },
    { at: 700, pose: 'pose.desk-page', easing: 'easeInOut' },
    { at: 1200, pose: 'pose.desk-page' },
    { at: 1700, pose: 'pose.desk-read', easing: 'easeInOut' },
    { at: 2600, pose: 'pose.desk-read' },
  ],
};

/** 拿杯喝一口：桌面 → 托起 → 就口 → 放下，3.4s；需要茶杯道具配合 */
export const DESK_SIP: MotionDefinition = {
  id: 'motion.desk-sip',
  durationMs: 3400,
  keys: [
    { at: 0, pose: 'pose.desk-type' },
    { at: 800, pose: 'pose.desk-sip', easing: 'easeInOut' },
    { at: 1400, pose: 'pose.desk-sip-drink', easing: 'easeInOut' },
    { at: 2000, pose: 'pose.desk-sip-drink' },
    { at: 2600, pose: 'pose.desk-sip', easing: 'easeInOut' },
    { at: 3400, pose: 'pose.desk-type' },
  ],
};

/** 桌边重心转移：双手留桌面，5s 一个来回 */
export const DESK_SHIFT: MotionDefinition = {
  id: 'motion.desk-shift',
  durationMs: 5000,
  loop: true,
  keys: [
    { at: 0, pose: 'pose.desk-shift-left' },
    { at: 900, pose: 'pose.desk-shift-left' },
    { at: 2500, pose: 'pose.desk-shift-right', easing: 'easeInOut' },
    { at: 3400, pose: 'pose.desk-shift-right' },
    { at: 5000, pose: 'pose.desk-shift-left', easing: 'easeInOut' },
  ],
};

/**
 * 工作态阶段循环：打字 → 看屏幕 → 看纸 → 思考 → 回打字，26s 一轮。
 * 用于 `behavior.work-focus` 的 loop，避免长时间只有一个姿势。
 */
export const WORK_CYCLE: MotionDefinition = {
  id: 'motion.work-cycle',
  durationMs: 26000,
  loop: true,
  keys: [
    { at: 0, pose: 'pose.desk-type' },
    { at: 9000, pose: 'pose.desk-type' },
    { at: 9800, pose: 'pose.desk-look', easing: 'easeInOut' },
    { at: 12000, pose: 'pose.desk-look' },
    { at: 12800, pose: 'pose.desk-read', easing: 'easeInOut' },
    { at: 19000, pose: 'pose.desk-read' },
    { at: 19800, pose: 'pose.desk-think', easing: 'easeInOut' },
    { at: 23000, pose: 'pose.desk-think' },
    { at: 23800, pose: 'pose.desk-type', easing: 'easeInOut' },
    { at: 26000, pose: 'pose.desk-type' },
  ],
};
