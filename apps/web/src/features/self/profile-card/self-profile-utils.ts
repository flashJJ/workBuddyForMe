/** 自我档案输入工具：清单切分/回填与导出导入预检（客户端） */
export const splitList = (value: string): string[] =>
  value
    .split(/[,，、\n]/)
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 8);

export const joinList = (value: string[]): string => value.join('\n');

/** 客户端预检：只接受本应用导出格式，并给出摘要供确认 */
export function summarizeImport(raw: unknown): {
  source: string;
  memories: number;
  desires: number;
  strategies: number;
  dates: number;
} | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const data = raw as {
    format?: unknown;
    version?: unknown;
    self?: { selfKey?: unknown; displayName?: unknown };
    memories?: unknown;
    desires?: unknown;
    strategies?: unknown;
    dates?: unknown;
  };
  if (data.format !== 'wbfm-self-export' || data.version !== 1) return null;
  if (typeof data.self?.selfKey !== 'string' || !data.self.selfKey.trim()) return null;
  const count = (value: unknown) => (Array.isArray(value) ? value.length : 0);
  return {
    source:
      typeof data.self.displayName === 'string' && data.self.displayName.trim()
        ? data.self.displayName.trim()
        : data.self.selfKey,
    memories: count(data.memories),
    desires: count(data.desires),
    strategies: count(data.strategies),
    dates: count(data.dates),
  };
}
