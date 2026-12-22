// ── 演出结果与抑制原因（event_usage 落库口径，M4 接仓储） ──
export const EVENT_RUN_OUTCOMES = ['played', 'skipped', 'interrupted', 'suppressed'] as const;
export type EventRunOutcome = (typeof EVENT_RUN_OUTCOMES)[number];

export const EVENT_SUPPRESS_REASONS = [
  'master_off',
  'quiet_hours',
  'cooldown',
  'daily_cap',
  'frequency_tier',
  'queue_full',
  'no_outlet',
  'ignored',
  /** v2.0：展示等级未达剧本 minRelationshipLevel */
  'relationship_locked',
] as const;
export type EventSuppressReason = (typeof EVENT_SUPPRESS_REASONS)[number];

/** 打断/跳过/超时原因（interrupted/skipped 结果的 reason） */
export const EVENT_END_REASONS = [
  'user_skip',
  'conv_start',
  'higher_priority',
  'watchdog',
  'speech_wait_timeout',
] as const;
export type EventEndReason = (typeof EVENT_END_REASONS)[number];

/** 频率档：准入时对剧本 cooldownMs 乘的系数 */
export const EVENT_FREQUENCY_TIERS = ['low', 'standard', 'high'] as const;
export type EventFrequencyTier = (typeof EVENT_FREQUENCY_TIERS)[number];
export const EVENT_FREQUENCY_FACTORS: Record<EventFrequencyTier, number> = {
  low: 1.5,
  standard: 1,
  high: 0.6,
};
