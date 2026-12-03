/**
 * v6.13 M4：帧台账冲突汇总（面板与 debug 共用）。
 *
 * 台账仍保留 dev console 告警，但这里按「区域 + 写者组」聚合最近冲突，
 * 供「演出会话」面板与 `__stageDebug.conflicts` 读取，不再只能翻控制台。
 */

export interface FrameConflictEntry {
  region: string;
  owners: readonly string[];
  /** 最近一次出现时间（毫秒时间戳） */
  at: number;
  /** 同一区域同一组写者累计次数 */
  count: number;
}

/** 只保留最近 20 组，避免长跑无限增长 */
const MAX_ENTRIES = 20;
let entries: FrameConflictEntry[] = [];

function keyOf(region: string, owners: readonly string[]): string {
  return `${region}:${owners.join('|')}`;
}

export function recordFrameConflict(
  region: string,
  owners: readonly string[],
  at: number = Date.now(),
): void {
  if (owners.length === 0) return;
  const key = keyOf(region, owners);
  const index = entries.findIndex((entry) => keyOf(entry.region, entry.owners) === key);
  if (index >= 0) {
    const next = [...entries];
    next[index] = { ...next[index]!, at, count: next[index]!.count + 1 };
    entries = next;
    return;
  }
  entries = [...entries, { region, owners: [...owners], at, count: 1 }].slice(-MAX_ENTRIES);
}

export function frameConflicts(): readonly FrameConflictEntry[] {
  return entries;
}

/** 测试/换场清理 */
export function resetFrameConflicts(): void {
  entries = [];
}
