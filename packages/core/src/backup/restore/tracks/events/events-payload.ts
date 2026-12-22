/** events 轨负载类型与解析校验 helper（从 restore-events.ts 外提，守 260 行预警） */
import {
  EVENT_RUN_OUTCOMES,
  EVENT_SUPPRESS_REASONS,
  stagePlanSchema,
} from '@wbfm/shared/schemas';
import { ApiError } from '@wbfm/shared/errors';

interface AssistantEntry {
  id: unknown;
  name: unknown;
  emoji?: unknown;
  color?: unknown;
  systemPrompt?: unknown;
  temperature?: unknown;
  topP?: unknown;
  maxTokens?: unknown;
  knowledgeBaseIds?: unknown;
  enabledTools?: unknown;
  /** v2.4 M4：助手级技能勾选（旧档缺失回落空数组） */
  skillNames?: unknown;
  retrieveAlways?: unknown;
  memoryEnabled?: unknown;
  expressionEnabled?: unknown;
  personalityFrankness?: unknown;
  personalityTsundere?: unknown;
  personalityShy?: unknown;
  personalityTolerance?: unknown;
  /** v1.8：助手选用的角色卡 id（旧档缺省；无 FK，配合恢复后悬挂清理 */
  cardId?: unknown;
  /** v2.20：助手显式默认阶段（旧档缺省/null） */
  stagePlan?: unknown;
  sortOrder?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

interface UsageEntry {
  id: unknown;
  assistantId?: unknown;
  eventId: unknown;
  dateKey: unknown;
  playedAt: unknown;
  outcome: unknown;
  reason?: unknown;
  priority: unknown;
}

export interface EventsTrackPayload {
  assistants?: AssistantEntry[];
  schedules?: unknown[];
  usage?: UsageEntry[];
  triggers?: unknown[];
}

export interface EventsRestoreCounts {
  assistants: { imported: number; skipped: number };
  schedules: { imported: number; skipped: number };
  usage: { imported: number; skipped: number };
  triggers: { imported: number; skipped: number };
}

/** 解析 events.json（损坏归档给出与其他轨一致的校验错误） */
export function readEventsTrackPayload(buf: Buffer): EventsTrackPayload {
  try {
    return JSON.parse(buf.toString('utf-8')) as EventsTrackPayload;
  } catch {
    throw new ApiError('VALIDATION_ERROR', 'events.json 解析失败，归档可能已损坏');
  }
}

export function num01(value: unknown): number {
  return typeof value === 'number' && value >= 0 && value <= 1 ? value : 0.5;
}

/** v2.20：阶段计划为可选字段；非法/缺失不阻断助手恢复 */
export function stagePlanJson(value: unknown): string | null {
  const parsed = stagePlanSchema.safeParse(value);
  return parsed.success ? JSON.stringify(parsed.data) : null;
}

export function validUsage(entry: UsageEntry): boolean {
  if (typeof entry.id !== 'string' || typeof entry.eventId !== 'string') return false;
  if (typeof entry.assistantId !== 'string') return false;
  if (typeof entry.dateKey !== 'string' || typeof entry.playedAt !== 'string') return false;
  if (Number.isNaN(Date.parse(entry.playedAt))) return false;
  if (!(EVENT_RUN_OUTCOMES as readonly string[]).includes(entry.outcome as string)) return false;
  if (
    entry.outcome === 'suppressed' &&
    (typeof entry.reason !== 'string' ||
      !(EVENT_SUPPRESS_REASONS as readonly string[]).includes(entry.reason))
  ) {
    return false;
  }
  return typeof entry.priority === 'number';
}
