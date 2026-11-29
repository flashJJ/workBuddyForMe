import type { DatabaseInstance } from '../../client';
import {
  EMOTION_EVENT_SOURCES,
  EMOTION_PERSISTED_EVENT_TYPES,
  EXPRESSION_TAGS,
  type EmotionEventSource,
  type EmotionEventView,
  type EmotionPersistedEventType,
  type ExpressionTag,
} from '@wbfm/shared/schemas';

/** 情绪事件流水行（不含对话原文） */
export interface EmotionEventRow {
  id: string;
  self_key: string;
  assistant_id: string | null;
  type: string;
  source: string;
  emotion: string | null;
  intensity: number | null;
  message_id: string | null;
  created_at: string;
}

/** 仓储层事件记录：即 shared 的 wire 视图（ISO 时间字符串，无对话原文） */
export type EmotionEventRecord = EmotionEventView;

export interface AddEmotionEventInput {
  id: string;
  /** soulEvent 四类或 v2.0 等级变迁（level_up/down 时 intensity=新等级 0–3） */
  type: EmotionPersistedEventType;
  source: EmotionEventSource;
  emotion?: ExpressionTag | null;
  intensity?: number | null;
  messageId?: string | null;
  /** 事件时刻毫秒 */
  timestampMs: number;
}

function mapRow(row: EmotionEventRow): EmotionEventRecord | null {
  if (!(EMOTION_PERSISTED_EVENT_TYPES as readonly string[]).includes(row.type)) return null;
  if (!(EMOTION_EVENT_SOURCES as readonly string[]).includes(row.source)) return null;
  const isLevelEvent = row.type === 'level_up' || row.type === 'level_down';
  if (isLevelEvent) {
    // 等级事件：无表情/无消息外键，intensity=新等级（整数 0–3）
    if (row.emotion !== null || row.message_id !== null) return null;
    if (
      row.intensity === null ||
      !Number.isInteger(row.intensity) ||
      row.intensity < 0 ||
      row.intensity > 3
    ) {
      return null;
    }
  } else if (
    row.emotion !== null &&
    !(EXPRESSION_TAGS as readonly string[]).includes(row.emotion)
  ) {
    return null;
  }
  if (
    !isLevelEvent &&
    row.intensity !== null &&
    (!Number.isFinite(row.intensity) || row.intensity < 0 || row.intensity > 1)
  ) {
    return null;
  }
  return {
    id: row.id,
    selfKey: row.self_key,
    assistantId: row.assistant_id,
    type: row.type as EmotionPersistedEventType,
    source: row.source as EmotionEventSource,
    emotion: row.emotion as ExpressionTag | null,
    intensity: row.intensity,
    messageId: row.message_id,
    createdAt: row.created_at,
  };
}

export function createEmotionEventRepository(db: DatabaseInstance) {
  return {
    /** assistantId 只作来源；助手删除后由外键置空，事件仍归属于 selfKey */
    add(selfKey: string, assistantId: string | null, input: AddEmotionEventInput): void {
      db.prepare(
        `INSERT INTO emotion_events(
           id, self_key, assistant_id, type, source, emotion, intensity, message_id, created_at
         ) VALUES (
           @id, @selfKey, @assistantId, @type, @source, @emotion, @intensity, @messageId, @createdAt
         )`,
      ).run({
        id: input.id,
        selfKey,
        assistantId,
        type: input.type,
        source: input.source,
        emotion: input.emotion ?? null,
        intensity: input.intensity ?? null,
        messageId: input.messageId ?? null,
        createdAt: new Date(input.timestampMs).toISOString(),
      });
    },

    /** 当前形象的最近事件（按时间倒序，默认 20 条） */
    listBySelf(selfKey: string, limit = 20): EmotionEventRecord[] {
      const rows = db
        .prepare(
          `SELECT id, self_key, assistant_id, type, source, emotion, intensity, message_id, created_at
             FROM emotion_events WHERE self_key = ?
             ORDER BY created_at DESC, id DESC LIMIT ?`,
        )
        .all(selfKey, limit) as EmotionEventRow[];
      const records: EmotionEventRecord[] = [];
      for (const row of rows) {
        const record = mapRow(row);
        if (record) records.push(record);
      }
      return records;
    },

    /** 备份用：全表导出（表小，一次读取） */
    listAll(): EmotionEventRecord[] {
      const rows = db
        .prepare(
          `SELECT id, self_key, assistant_id, type, source, emotion, intensity, message_id, created_at
             FROM emotion_events ORDER BY created_at ASC, id ASC`,
        )
        .all() as EmotionEventRow[];
      const records: EmotionEventRecord[] = [];
      for (const row of rows) {
        const record = mapRow(row);
        if (record) records.push(record);
      }
      return records;
    },

    /** 备份恢复：幂等插入（已存在的 id 跳过）；助手/消息不存在由调用方置空 */
    restoreOne(
      selfKey: string,
      assistantId: string | null,
      record: Omit<EmotionEventRecord, 'selfKey' | 'assistantId'>,
    ): void {
      db.prepare(
        `INSERT OR IGNORE INTO emotion_events(
           id, self_key, assistant_id, type, source, emotion, intensity, message_id, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        record.id,
        selfKey,
        assistantId,
        record.type,
        record.source,
        record.emotion,
        record.intensity,
        record.messageId,
        record.createdAt,
      );
    },

    deleteBySelf(selfKey: string): number {
      return db.prepare(`DELETE FROM emotion_events WHERE self_key = ?`).run(selfKey).changes;
    },
  };
}

export type EmotionEventRepository = ReturnType<typeof createEmotionEventRepository>;
