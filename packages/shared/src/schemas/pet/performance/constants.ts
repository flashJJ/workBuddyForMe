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

export const PET_PERFORMANCE_SAY_MAX_CHARS = 600;
export const PET_PERFORMANCE_SAY_MIN_DURATION_MS = 1_000;
export const PET_PERFORMANCE_SAY_MAX_DURATION_MS = 30_000;
/** 单段 sequence 上限：v7.13 分类放大 4×（30s → 120s） */
export const PET_PERFORMANCE_MAX_SEQUENCE_MS = 120_000;
/** 与剧本 `SEQUENCE_MAX_STEPS` 同口径（v7.13：8 → 40） */
export const PET_PERFORMANCE_MAX_SEQUENCE_ITEMS = 40;
/** 单轮对话最多几条表演指令（v7.13：3 → 24，8×） */
export const PET_PERFORMANCE_MAX_CALLS_PER_TURN = 24;
/** 动作时长无法从指令推导时的保守估算（毫秒） */
export const PET_PERFORMANCE_DEFAULT_MOTION_MS = 2_000;
/** v6.4 M0：内联 scene beats 在 v6.4 不执行，回执 detail 用它区分「未支持」与「未知」 */
export const PET_SCENE_INLINE_UNSUPPORTED_DETAIL = 'inline-scene-unsupported';

export const PET_PERFORMANCE_STATUSES = ['completed', 'rejected', 'aborted'] as const;
export type PetPerformanceStatus = (typeof PET_PERFORMANCE_STATUSES)[number];
