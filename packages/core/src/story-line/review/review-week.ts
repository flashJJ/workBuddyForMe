import { ApiError } from '@wbfm/shared/errors';
import { makeLocalDate, parseLocalDay } from '../../self/temporal/self-date-math';
import type { StoryReviewWeek } from '@wbfm/shared/types';

const DAY_MS = 24 * 60 * 60 * 1000;

/** weekKey 必须是该本地周的周一；避免把任意日期当周键造成重复周。 */
export function resolveReviewWeek(weekKey: string): StoryReviewWeek {
  const monday = parseLocalDay(weekKey);
  if (!monday || Number.isNaN(monday.getTime()) || monday.getDay() !== 1) {
    throw new ApiError('VALIDATION_ERROR', 'weekKey 必须是本地周一（YYYY-MM-DD）');
  }
  const start = makeLocalDate(monday.getFullYear(), monday.getMonth() + 1, monday.getDate());
  const end = new Date(start.getTime() + 7 * DAY_MS);
  const sunday = new Date(end.getTime() - DAY_MS);
  const key = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${
    String(start.getDate()).padStart(2, '0')}`;
  return {
    weekKey: key,
    weekStart: start.toISOString(),
    weekEnd: end.toISOString(),
  };
}

export function currentReviewWeek(now = new Date()): StoryReviewWeek {
  const offset = (now.getDay() + 6) % 7;
  const monday = makeLocalDate(now.getFullYear(), now.getMonth() + 1, now.getDate() - offset);
  const key = `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, '0')}-${
    String(monday.getDate()).padStart(2, '0')}`;
  return resolveReviewWeek(key);
}
