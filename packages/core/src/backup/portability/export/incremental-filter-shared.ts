/**
 * v7.35 M2：增量归档筛选的公共比较与小工具（从 incremental-filter.ts 纯搬运拆出；行为不变）。
 */

export function isAfter(value: unknown, since: string): boolean {
  if (typeof value !== 'string' || value.length === 0) return true;
  // v032 默认 createdAt 是 SQLite UTC `YYYY-MM-DD HH:mm:ss`，不能直接与 ISO since 做字符串比较。
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
    ? `${value.replace(' ', 'T')}Z`
    : value;
  const time = Date.parse(normalized);
  const sinceTime = Date.parse(since);
  if (Number.isNaN(time) || Number.isNaN(sinceTime)) return value > since;
  return time > sinceTime;
}

export function parseArray<T>(raw: string | undefined): T[] | null {
  if (raw === undefined) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : null;
  } catch {
    return null;
  }
}
