import type { SelfDate, SelfDateView } from '@wbfm/shared/types';
import { daysBetween, formatLocalDay, makeLocalDate, normalizeMonthDay } from './self-date-math';

/**
 * v5.10 纪念日发生日计算：只做公历按年重复与第 N 个，
 * 不读写数据库；停用或未来起始年返回 null。
 */

export interface SelfDateOccurrence {
  /** 下一次发生日（本地日） */
  on: Date;
  daysUntil: number;
  ordinal: number | null;
}

export function occurrenceFor(date: SelfDate, now: Date): SelfDateOccurrence | null {
  if (!date.enabled) return null;
  const nowDay = makeLocalDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
  if (date.year !== null && nowDay.getFullYear() < date.year) return null;

  let year = nowDay.getFullYear();
  let monthDay = normalizeMonthDay(year, date.month, date.day);
  let on = makeLocalDate(year, monthDay.month, monthDay.day);
  if (daysBetween(nowDay, on) < 0) {
    year += 1;
    monthDay = normalizeMonthDay(year, date.month, date.day);
    on = makeLocalDate(year, monthDay.month, monthDay.day);
  }
  return {
    on,
    daysUntil: daysBetween(nowDay, on),
    ordinal: date.year === null ? null : year - date.year + 1,
  };
}

/** 下一次发生日；停用或未来起始年为 null */
export function nextSelfDateOccurrence(date: SelfDate, now: Date): SelfDateOccurrence | null {
  return occurrenceFor(date, now);
}

export function toSelfDateView(date: SelfDate, now: Date): SelfDateView {
  const occurrence = occurrenceFor(date, now);
  return {
    ...date,
    daysUntil: occurrence?.daysUntil ?? null,
    ordinal: occurrence?.ordinal ?? null,
    nextOn: occurrence ? formatLocalDay(occurrence.on) : null,
  };
}

export function compareSelfDateViews(a: SelfDateView, b: SelfDateView): number {
  if (a.daysUntil === null && b.daysUntil !== null) return 1;
  if (a.daysUntil !== null && b.daysUntil === null) return -1;
  if (a.daysUntil !== null && b.daysUntil !== null && a.daysUntil !== b.daysUntil) {
    return a.daysUntil - b.daysUntil;
  }
  return a.month - b.month || a.day - b.day || Number(a.id) - Number(b.id);
}
