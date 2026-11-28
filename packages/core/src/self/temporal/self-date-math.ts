/**
 * v5.10 本地日期纯函数：只用本地年月日做运算，
 * 避免 24 小时折算与夏令时误差；测试可直接注入 Date。
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'] as const;

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** 本地日 YYYY-MM-DD */
export function formatLocalDay(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 中文月日：12 月 1 日 */
export function formatLocalDateLabel(date: Date): string {
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

/** 星期X（本地） */
export function weekdayLabel(date: Date): string {
  return `星期${WEEKDAYS[date.getDay()]}`;
}

/** 两个时刻相差的自然日数（按本地年月日，不受时分秒影响） */
export function daysBetween(from: Date, to: Date): number {
  const a = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const b = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((b - a) / DAY_MS);
}

/** 按本地年月日构造日期；month 为 1–12 */
export function makeLocalDate(year: number, month: number, day: number): Date {
  return new Date(year, month - 1, day, 0, 0, 0, 0);
}

/** 本地当天 00:00 的 ISO 字符串（用于审计时间窗计数） */
export function startOfLocalDayIso(date: Date): string {
  return makeLocalDate(date.getFullYear(), date.getMonth() + 1, date.getDate()).toISOString();
}

/** 本地本周一 00:00 的 ISO 字符串 */
export function startOfLocalWeekIso(date: Date): string {
  const offset = (date.getDay() + 6) % 7;
  return startOfLocalDayIso(
    makeLocalDate(date.getFullYear(), date.getMonth() + 1, date.getDate() - offset),
  );
}

/** ISO 字符串 → 本地日（只保留年月日）；非法输入返回 null */
export function localDayOf(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return makeLocalDate(parsed.getFullYear(), parsed.getMonth() + 1, parsed.getDate());
}

/** YYYY-MM-DD → 本地日（按字段解析，避免 UTC 偏移导致日期前移） */
export function parseLocalDay(value: string | null | undefined): Date | null {
  if (!value) return null;
  const matched = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!matched) return localDayOf(value);
  return makeLocalDate(Number(matched[1]), Number(matched[2]), Number(matched[3]));
}

/** 某年某月是否存在该日（2 月 29 允许；2 月 30 拒绝） */
export function isValidMonthDay(month: number, day: number): boolean {  if (!Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const probe = new Date(2024, month - 1, day);
  return probe.getMonth() === month - 1 && probe.getDate() === day;
}

/** 平年把 2 月 29 回落到 2 月 28；其余日期原样 */
export function normalizeMonthDay(year: number, month: number, day: number): { month: number; day: number } {
  if (month === 2 && day === 29 && !isLeapYear(year)) return { month: 2, day: 28 };
  return { month, day };
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}
