/**
 * v1.6 情绪轨恢复（从 restore-ops 拆出，守 300 行门禁）。
 *
 * v5.13：条目按 selfKey 归属。
 * - 新档：{ selfKey, state, events[] }；
 * - 旧档（schema ≤9）：每助手一条 { assistantId, state, events[] }，归入当前形象；
 *   多助手条目按「复合分最高、同分最近更新」收敛为一份，事件全部保留。
 */
import {
  emotionStateSchema,
  EMOTION_EVENT_SOURCES,
  EMOTION_PERSISTED_EVENT_TYPES,
  RELATIONSHIP_LEVEL_EVENT_TYPES,
  EXPRESSION_TAGS,
  type EmotionState,
} from '@wbfm/shared/schemas';
import {
  RECENT_EMOTION_EVENTS_LIMIT,
  RELATIONSHIP_INTIMACY_WEIGHT,
  RELATIONSHIP_TRUST_WEIGHT,
} from '@wbfm/shared/constants';
import { ApiError } from '@wbfm/shared/errors';
import type { DatabaseInstance } from '@wbfm/database';

/** 事件流水负载（与 EmotionEventRecord 同构，宽容 unknown 逐项校验） */
interface EmotionEventEntry {
  id: unknown;
  /** v5.13 新档：来源助手；旧档事件无此字段，归入条目助手 */
  assistantId?: unknown;
  type: unknown;
  source: unknown;
  emotion: unknown;
  intensity: unknown;
  messageId: unknown;
  createdAt: unknown;
}

/** 情绪轨归档负载条目（state 宽容 unknown 再校验） */
export interface EmotionTrackEntry {
  /** v5.13 新档 */
  selfKey?: string;
  /** v1–v9 旧档 */
  assistantId?: string;
  state: unknown;
  updatedAt?: string;
  events?: EmotionEventEntry[];
}

/** 解析 emotion.json（损坏归档给出与其他轨一致的校验错误） */
export function readEmotionTrackPayload(buf: Buffer): EmotionTrackEntry[] {
  try {
    return JSON.parse(buf.toString('utf-8')) as EmotionTrackEntry[];
  } catch {
    throw new ApiError('VALIDATION_ERROR', 'emotion.json 解析失败，归档可能已损坏');
  }
}

function validEvent(event: EmotionEventEntry): boolean {
  if (typeof event.id !== 'string' || typeof event.createdAt !== 'string') return false;
  const type = event.type as string;
  if (!(EMOTION_PERSISTED_EVENT_TYPES as readonly string[]).includes(type)) return false;
  if (!(EMOTION_EVENT_SOURCES as readonly string[]).includes(event.source as string)) return false;
  const isLevelEvent = (RELATIONSHIP_LEVEL_EVENT_TYPES as readonly string[]).includes(type);
  if (isLevelEvent) {
    // v2.0 等级事件：无表情/无消息外键，intensity=新等级（整数 0–3）
    if (event.emotion !== null && event.emotion !== undefined) return false;
    if (event.messageId !== null && event.messageId !== undefined) return false;
    return (
      typeof event.intensity === 'number' &&
      Number.isInteger(event.intensity) &&
      event.intensity >= 0 &&
      event.intensity <= 3
    );
  }
  if (
    event.emotion !== null &&
    event.emotion !== undefined &&
    !(EXPRESSION_TAGS as readonly string[]).includes(event.emotion as string)
  ) {
    return false;
  }
  if (
    event.intensity !== null &&
    event.intensity !== undefined &&
    (typeof event.intensity !== 'number' || event.intensity < 0 || event.intensity > 1)
  ) {
    return false;
  }
  return true;
}

function relationScore(state: EmotionState): number {
  return (
    RELATIONSHIP_INTIMACY_WEIGHT * state.relation.intimacy +
    RELATIONSHIP_TRUST_WEIGHT * state.relation.trust
  );
}

interface GroupedEntry {
  selfKey: string;
  states: EmotionState[];
  events: EmotionEventEntry[];
}

function groupEntries(entries: EmotionTrackEntry[], currentSelfKey: string): GroupedEntry[] {
  const groups = new Map<string, GroupedEntry>();
  for (const entry of entries) {
    const selfKey =
      typeof entry.selfKey === 'string' && entry.selfKey.trim()
        ? entry.selfKey
        : currentSelfKey;
    const group = groups.get(selfKey) ?? { selfKey, states: [], events: [] };
    const parsed = emotionStateSchema.safeParse(entry.state);
    if (parsed.success) group.states.push(parsed.data);
    for (const event of entry.events ?? []) {
      group.events.push({
        ...event,
        assistantId: event.assistantId ?? entry.assistantId,
      });
    }
    groups.set(selfKey, group);
  }
  return [...groups.values()];
}

/** 多助手旧状态合并：高分优先，同分最近更新；地板/最高纪录取最大 */
function mergeStates(states: EmotionState[]): EmotionState | null {
  if (states.length === 0) return null;
  const sorted = [...states].sort((a, b) => {
    const scoreDiff = relationScore(b) - relationScore(a);
    return scoreDiff !== 0 ? scoreDiff : b.updatedAt - a.updatedAt;
  });
  const primary = sorted[0]!;
  const recentById = new Map<string, EmotionState['recentEvents'][number]>();
  for (const state of states) {
    for (const event of state.recentEvents) {
      if (!recentById.has(event.id)) recentById.set(event.id, event);
    }
  }
  return {
    ...primary,
    relationship: {
      ...primary.relationship,
      highestLevelEver: Math.max(...states.map((s) => s.relationship.highestLevelEver)),
      levelFloor: Math.max(...states.map((s) => s.relationship.levelFloor)),
    },
    recentEvents: [...recentById.values()]
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, RECENT_EMOTION_EVENTS_LIMIT),
    updatedAt: Math.max(...states.map((s) => s.updatedAt)),
  };
}

/**
 * 恢复状态（INSERT OR IGNORE 不覆盖本机关系）+ 事件流水（逐条幂等，
 * 助手/消息外键不存在时置空——历史仍属于她，不因来源缺失丢弃）。
 */
export function restoreEmotionStates(
  db: DatabaseInstance,
  entries: EmotionTrackEntry[],
  currentSelfKey: string,
): { imported: number; skipped: number } {
  const assistantExists = db.prepare(`SELECT 1 FROM assistants WHERE id = ?`);
  const messageExists = db.prepare(`SELECT 1 FROM messages WHERE id = ?`);
  const insertState = db.prepare(
    `INSERT OR IGNORE INTO self_emotion_states(self_key, state_json, updated_at)
     VALUES (?, ?, ?)`,
  );
  const insertEvent = db.prepare(
    `INSERT OR IGNORE INTO emotion_events(
       id, self_key, assistant_id, type, source, emotion, intensity, message_id, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  let imported = 0;
  let skipped = 0;

  for (const group of groupEntries(entries, currentSelfKey)) {
    const state = mergeStates(group.states);
    if (!state) {
      skipped++;
      continue;
    }
    const result = insertState.run(
      group.selfKey,
      JSON.stringify(state),
      new Date(state.updatedAt).toISOString(),
    );
    if (result.changes > 0) imported++;
    else skipped++;

    for (const event of group.events) {
      if (!validEvent(event)) continue;
      try {
        const rawAssistantId = event.assistantId;
        const assistant =
          typeof rawAssistantId === 'string' && assistantExists.get(rawAssistantId)
            ? rawAssistantId
            : null;
        const messageId =
          typeof event.messageId === 'string' && messageExists.get(event.messageId)
            ? event.messageId
            : null;
        insertEvent.run(
          event.id,
          group.selfKey,
          assistant,
          event.type,
          event.source,
          event.emotion ?? null,
          event.intensity ?? null,
          messageId,
          event.createdAt,
        );
      } catch {
        /* 其他约束失败：跳过该事件 */
      }
    }
  }
  return { imported, skipped };
}
