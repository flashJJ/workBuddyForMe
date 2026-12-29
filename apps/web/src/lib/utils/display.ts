import { localDateKey } from '@wbfm/shared/schemas';

/** 展示用路径拼接：跟随 base 既有分隔符风格（Windows 反斜杠 / POSIX 正斜杠），不硬编码平台 */
export function joinDisplayPath(base: string, ...segments: string[]): string {
  const trimmed = base.replace(/[\\/]+$/, '');
  const sep = trimmed.includes('\\') ? '\\' : '/';
  return [trimmed, ...segments].join(sep);
}

/** ISO 时间按本地日 YYYY-MM-DD 展示（避免东八区凌晨显示前一天）；非法输入退化为前 10 字符 */
export function localDayLabel(iso: string): string {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? localDateKey(ms) : iso.slice(0, 10);
}
