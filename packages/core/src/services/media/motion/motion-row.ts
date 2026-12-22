/** 待机动作行映射与时间规范化（批次 24 从 motion-service.ts 外提，守 260 行预警） */
import {
  DEFAULT_MOTION_MOOD,
  DEFAULT_MOTION_SEGMENT,
  motionMoodSchema,
  motionSegmentSchema,
  relationshipLevelSchema,
  type MotionAsset,
} from '@wbfm/shared/schemas';

/** 待机动作记录（数据库行） */
export interface MotionAssetRow {
  id: string;
  name: string;
  file_ref: string;
  byte_length: number;
  source: string | null;
  note: string | null;
  /** v033（v2.2）新增四列 */
  entry_key: string | null;
  segment: string;
  mood: string;
  min_relationship_level: number | null;
  created_at: string;
  canonical_id: string | null;
  checksum: string | null;
  performance_json: string | null;
  updated_at: string | null;
}

export function normalizeCreatedAt(value: string): string {
  // v032 默认值是 SQLite UTC `YYYY-MM-DD HH:MM:SS`；仅规范化这一确定格式。
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) {
    const parsed = new Date(`${value.replace(' ', 'T')}Z`);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return value;
}

export function timestampMs(value: string | null): number | null {
  if (value == null) return null;
  // 带毫秒的 SQLite UTC 文本不能交给宿主本地时区解析。
  const sqlite = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{3})?$/.test(value);
  const parsed = Date.parse(sqlite ? `${value.replace(' ', 'T')}Z` : normalizeCreatedAt(value));
  return Number.isNaN(parsed) ? null : parsed;
}

export function nextUpdatedAt(previous: string): string {
  const now = Date.now();
  const previousMs = timestampMs(previous);
  return new Date(previousMs !== null && now <= previousMs ? previousMs + 1 : now).toISOString();
}

export function readPerformanceJson(raw: string | null): {
  performance: Record<string, unknown>;
  performanceValid: boolean;
} {
  if (raw == null) return { performance: {}, performanceValid: true };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { performance: {}, performanceValid: false };
    }
    return { performance: parsed as Record<string, unknown>, performanceValid: true };
  } catch {
    return { performance: {}, performanceValid: false };
  }
}

/**
 * 行 → 契约。段与档位**读兼容**：库里出现词表外的值（老库被外部改坏、
 * 未来枚举收缩）一律回落缺省，绝不因一个坏列值让整条动作读不出来。
 */
export function rowToMotion(row: MotionAssetRow): MotionAsset {
  const segment = motionSegmentSchema.safeParse(row.segment);
  const mood = motionMoodSchema.safeParse(row.mood);
  const level = relationshipLevelSchema.safeParse(row.min_relationship_level);
  const performance = readPerformanceJson(row.performance_json);
  return {
    ...performance,
    id: row.id,
    name: row.name,
    fileRef: row.file_ref,
    canonicalId: row.canonical_id ?? undefined,
    checksum: row.checksum ?? undefined,
    byteLength: row.byte_length,
    source: row.source ?? undefined,
    note: row.note ?? undefined,
    entryKey: row.entry_key ?? undefined,
    segment: segment.success ? segment.data : DEFAULT_MOTION_SEGMENT,
    mood: mood.success ? mood.data : DEFAULT_MOTION_MOOD,
    minRelationshipLevel: level.success ? level.data : undefined,
    createdAt: normalizeCreatedAt(row.created_at),
    updatedAt: normalizeCreatedAt(row.updated_at ?? row.created_at),
  };
}
