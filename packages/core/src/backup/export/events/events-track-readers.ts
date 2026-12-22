/** 备份 events 轨只读引用读取器（批次 17 从 export-events-track.ts 外提，守 260 行预警） */
import type { DatabaseInstance } from '@wbfm/database';

interface RawVrmRow {
  id: string;
  name: string;
  file_ref: string;
  byte_length: number;
  meta_json: string;
  created_at: string;
  voice_sid: number | null;
}

/** vrmAvatars 备份条目：元数据引用形态（与 VrmAvatar 同形，不带字节） */
export interface BackupVrmAvatarEntry {
  id: string;
  name: string;
  fileRef: string;
  byteLength: number;
  meta: unknown;
  /** v4.6：用户绑定的声线；旧备份缺省 null */
  voiceSid?: number | null;
  createdAt: string;
}

interface RawMotionRow {
  id: string; name: string; file_ref: string; byte_length: number;
  source: string | null; note: string | null; entry_key: string | null;
  segment: string; mood: string; min_relationship_level: number | null;
  created_at: string; canonical_id: string | null; checksum: string | null;
  performance_json: string | null; updated_at: string | null;
}

export function readVrmAvatarRefs(db: DatabaseInstance): BackupVrmAvatarEntry[] {
  // vrm_avatars 无独立仓储（v030 起服务直连 SQL）；备份内联只读 SELECT，
  // 不经过 VrmAvatarService（其构造会 mkdir 数据目录）。
  const rows = db
    .prepare(
      `SELECT id, name, file_ref, byte_length, meta_json, created_at, voice_sid
         FROM vrm_avatars ORDER BY created_at DESC`,
    )
    .all() as RawVrmRow[];
  return rows.map((row) => {
    let meta: unknown = {};
    try {
      meta = JSON.parse(row.meta_json || '{}');
    } catch {
      meta = {};
    }
    return {
      id: row.id,
      name: row.name,
      fileRef: row.file_ref,
      byteLength: row.byte_length,
      meta,
      voiceSid: row.voice_sid ?? null,
      createdAt: row.created_at,
    };
  });
}

/** v7.4：仅导出动作元数据；坏 performance 标记无效，由恢复端安全跳过该行。 */
export function readMotionAssetRefs(db: DatabaseInstance) {
  const rows = db.prepare(
    `SELECT id, name, file_ref, byte_length, source, note, entry_key, segment, mood,
            min_relationship_level, created_at, canonical_id, checksum,
            performance_json, updated_at
       FROM motion_assets ORDER BY created_at DESC`,
  ).all() as RawMotionRow[];
  return rows.map((row) => {
    let performance: Record<string, unknown> = {};
    let performanceValid = true;
    try {
      const raw = row.performance_json ?? '{}';
      // 防止人工写入的超深/超大 JSON 在 JSON.stringify 整份归档时才抛 RangeError。
      if (raw.length > 256_000) throw new Error('performance JSON too large');
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        performanceValid = false;
      } else {
        const candidate = parsed as Record<string, unknown>;
        JSON.stringify(candidate);
        performance = candidate;
      }
    } catch {
      performanceValid = false;
    }
    return {
      id: row.id, name: row.name, fileRef: row.file_ref, byteLength: row.byte_length,
      source: row.source, note: row.note, entryKey: row.entry_key, segment: row.segment,
      mood: row.mood, minRelationshipLevel: row.min_relationship_level, createdAt: row.created_at,
      canonicalId: row.canonical_id, checksum: row.checksum,
      performance, performanceValid, updatedAt: row.updated_at,
    };
  });
}

export function stripRuntimeSourceAvailability<T extends { knowledgeRefs?: unknown[] }>(messages: T[]): T[] {
  return messages.map((message) => message.knowledgeRefs ? { ...message, knowledgeRefs: message.knowledgeRefs
    .map((ref) => {
      if (!ref || typeof ref !== 'object') return ref;
      const { available: _available, ...persisted } = ref as { available?: boolean };
      return persisted;
    }) } : message);
}
