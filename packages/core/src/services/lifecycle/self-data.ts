/**
 * v7.70 ARC-01：按 selfKey 归属的自我域数据盘点。
 *
 * 产品策略（当前）：删除 VRM 后**保留**这些行（非破坏性，符合“目标机没有对应形象时
 * 数据仍在库中”的既有设计），但 selfKey 为导入时随机 fileRef，删除后 UI 无法再选到该形象，
 * 数据即不可达。因此在删除前提示并由调用方写入审计记录；不在此处自动清理。
 */
import type { DatabaseInstance } from '@wbfm/database';

/** 以 self_key 归属的十张自我域/情绪关系表（来自 v061/v063/v064 迁移） */
export const SELF_DATA_TABLES = [
  'avatar_selves',
  'avatar_self_memories',
  'avatar_self_desires',
  'avatar_self_reflections',
  'avatar_self_strategies',
  'avatar_self_events',
  'avatar_self_dates',
  'self_emotion_states',
  'emotion_events',
  'relationship_milestones',
] as const;

export type SelfDataTable = (typeof SELF_DATA_TABLES)[number];

export interface SelfDataSummary {
  total: number;
  counts: Partial<Record<SelfDataTable, number>>;
}

/** 只读盘点某个 selfKey 的自我域行数；旧库缺表时忽略该表，不阻断删除。 */
export function summarizeSelfData(db: DatabaseInstance, selfKey: string): SelfDataSummary {
  const counts: Partial<Record<SelfDataTable, number>> = {};
  let total = 0;
  for (const table of SELF_DATA_TABLES) {
    try {
      const row = db
        .prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE self_key = ?`)
        .get(selfKey) as { n?: number } | undefined;
      const count = Number(row?.n ?? 0);
      if (count > 0) {
        counts[table] = count;
        total += count;
      }
    } catch {
      /* 旧库/测试裁剪 schema 缺表时不阻断删除，也不计入 */
    }
  }
  return { total, counts };
}
