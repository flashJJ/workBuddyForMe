/**
 * v6.3 M0：表演契约常量（拒绝原因 / 上限 / 状态）。
 *
 * 与 `PET_SAY_MAX_LENGTH` 同口径，单测锁死，避免两处漂移。
 */

/** 拒绝原因枚举；回执的 `reason` 只能取这里的值 */
export const PET_PERFORMANCE_REJECTIONS = [
  'unknown_capability',
  'busy',
  'quiet',
  'sleeping',
  'dnd',
  'budget_exceeded',
  'channel_offline',
  'unsupported_avatar',
  /** v6.3 M3b：用户主动停止试演/表演 */
  'cancelled',
] as const;
export type PetPerformanceRejection = (typeof PET_PERFORMANCE_REJECTIONS)[number];

export const PET_PERFORMANCE_SAY_MAX_CHARS = 120;
export const PET_PERFORMANCE_SAY_MIN_DURATION_MS = 1_000;
export const PET_PERFORMANCE_SAY_MAX_DURATION_MS = 15_000;
/** 单段 sequence 上限：桌宠一次表演不该长到抢走工作焦点 */
export const PET_PERFORMANCE_MAX_SEQUENCE_MS = 30_000;
/** 与剧本 `SEQUENCE_MAX_STEPS` 同口径 */
export const PET_PERFORMANCE_MAX_SEQUENCE_ITEMS = 8;
/** 单轮对话最多几条表演指令（M3 工具门控消费） */
export const PET_PERFORMANCE_MAX_CALLS_PER_TURN = 3;
/** 动作时长无法从指令推导时的保守估算（毫秒） */
export const PET_PERFORMANCE_DEFAULT_MOTION_MS = 2_000;
/** v6.4 M0：内联 scene beats 在 v6.4 不执行，回执 detail 用它区分「未支持」与「未知」 */
export const PET_SCENE_INLINE_UNSUPPORTED_DETAIL = 'inline-scene-unsupported';

export const PET_PERFORMANCE_STATUSES = ['completed', 'rejected', 'aborted'] as const;
export type PetPerformanceStatus = (typeof PET_PERFORMANCE_STATUSES)[number];
