/** v5.10 关系里程碑中文标签：关系写入与时间线共用同一份口径。 */

export const SELF_MILESTONE_LABELS: Record<string, string> = {
  day_1: '我们认识的第一天',
  day_30: '我们一起走过了三十天',
  day_100: '我们一起走过了一百天',
  day_365: '我们一起走过了一年',
  collab_10: '我们一起完成了十件事',
  collab_50: '我们一起完成了五十件事',
};

export function selfMilestoneLabel(key: string): string | null {
  return SELF_MILESTONE_LABELS[key] ?? null;
}
