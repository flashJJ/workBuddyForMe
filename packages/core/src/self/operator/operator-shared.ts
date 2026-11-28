import { daysBetween, localDayOf } from '../temporal/self-date-math';

/**
 * v5.12 操作者视野共用文本工具：摘要截断、相对时间、LIKE 转义。
 * 近况（overview）与按需检索（search）共用，避免口径分叉。
 */

const HOUR_MS = 60 * 60 * 1000;

export function clip(text: string, max: number): string {
  const value = text.trim();
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

/** 摘要正文可能带【对话摘要】等小标题，取第一句纯文本 */
export function firstSentence(raw: string): string {
  const cleaned = raw
    .replace(/【[^】]*】/g, ' ')
    .replace(/[#*`>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const cut = cleaned.search(/[。！？\n]/);
  return cut >= 0 ? cleaned.slice(0, cut) : cleaned;
}

/** 本地自然日 + 小时/分钟的相对时间 */
export function relativeLabel(iso: string | null, now: Date): string {
  if (!iso) return '';
  const day = localDayOf(iso);
  if (!day) return '';
  const diff = daysBetween(day, now);
  if (diff <= 0) {
    const ms = now.getTime() - Date.parse(iso);
    if (Number.isFinite(ms) && ms >= HOUR_MS) {
      return `${Math.floor(ms / HOUR_MS)} 小时前`;
    }
    if (Number.isFinite(ms) && ms > 0) {
      return `${Math.max(1, Math.floor(ms / 60_000))} 分钟前`;
    }
    return '刚刚';
  }
  if (diff === 1) return '昨天';
  return `${diff} 天前`;
}

/** SQLite LIKE 字面量转义（配合 ESCAPE '\'） */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}
