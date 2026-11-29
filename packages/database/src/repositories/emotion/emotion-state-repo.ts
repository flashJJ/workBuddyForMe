import type { DatabaseInstance } from '../../client';
import { emotionStateSchema, type EmotionState } from '@wbfm/shared/schemas';

/** 情绪状态表行（state_json 为完整 EmotionState JSON） */
export interface EmotionStateRow {
  self_key: string;
  state_json: string;
  updated_at: string;
}

/** repo 领域对象：形象键 + 结构化状态 + ISO 更新时间列 */
export interface EmotionStateRecord {
  selfKey: string;
  state: EmotionState;
  updatedAt: string;
}

/** 备份轨条目形态（selfKey + state；updatedAt 随 JSON 与列双写） */
export type EmotionStateEntry = EmotionStateRecord;

function mapRow(row: EmotionStateRow): EmotionStateRecord | null {
  try {
    const parsed: unknown = JSON.parse(row.state_json);
    // 只接受契约合法的状态；损坏行不向上抛出，按「无状态」回落（服务层给默认值）
    const result = emotionStateSchema.safeParse(parsed);
    if (!result.success) return null;
    return { selfKey: row.self_key, state: result.data, updatedAt: row.updated_at };
  } catch {
    return null;
  }
}

export function createEmotionStateRepository(db: DatabaseInstance) {
  return {
    get(selfKey: string): EmotionStateRecord | null {
      const row = db
        .prepare(
          `SELECT self_key, state_json, updated_at
             FROM self_emotion_states WHERE self_key = ?`,
        )
        .get(selfKey) as EmotionStateRow | undefined;
      return row ? mapRow(row) : null;
    },

    list(): EmotionStateRecord[] {
      const rows = db
        .prepare(
          `SELECT self_key, state_json, updated_at
             FROM self_emotion_states ORDER BY self_key ASC`,
        )
        .all() as EmotionStateRow[];
      const records: EmotionStateRecord[] = [];
      for (const row of rows) {
        const record = mapRow(row);
        if (record) records.push(record);
      }
      return records;
    },

    /**
     * upsert：state.updatedAt（毫秒真值）同步为 ISO 列，保证列与 JSON 不漂移；
     * selfKey 不依赖助手是否存在（换形象后旧数据仍保留）。
     */
    upsert(selfKey: string, state: EmotionState): EmotionStateRecord {
      const iso = new Date(state.updatedAt).toISOString();
      db.prepare(
        `INSERT INTO self_emotion_states(self_key, state_json, updated_at)
         VALUES (@selfKey, @stateJson, @iso)
         ON CONFLICT(self_key) DO UPDATE
           SET state_json = excluded.state_json, updated_at = excluded.updated_at`,
      ).run({ selfKey, stateJson: JSON.stringify(state), iso });
      return { selfKey, state, updatedAt: iso };
    },

    delete(selfKey: string): boolean {
      return db.prepare(`DELETE FROM self_emotion_states WHERE self_key = ?`).run(selfKey)
        .changes > 0;
    },
  };
}

export type EmotionStateRepository = ReturnType<typeof createEmotionStateRepository>;
