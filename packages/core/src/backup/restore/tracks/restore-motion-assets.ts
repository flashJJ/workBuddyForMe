/**
 * v7.4：motionAssets.json 恢复。只写元数据引用，不接收/落盘 VRMA 二进制。
 * 旧行可缺省 v033/v074 可选列；非法行、performance 损坏与 id/file_ref/canonical_id
 * 冲突均跳过。INSERT OR IGNORE 保证幂等且不覆盖本机记录。
 */
import type { DatabaseInstance } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import { z } from 'zod';
import { MOTION_ENTRY_KEY_MAX } from '@wbfm/shared/schemas';

export interface MotionAssetRestoreCounts {
  imported: number;
  skipped: number;
}

const nonEmptyText = (max: number) => z.string().min(1).max(max)
  .refine((value) => value.trim().length > 0);
const nullableText = (max: number) => z.string().max(max).nullable().optional();
const optionalId = z.string().trim().min(1).max(127).nullable().optional();

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

const motionEntrySchema = z.object({
  id: nonEmptyText(80),
  name: nonEmptyText(80),
  fileRef: nonEmptyText(120),
  byteLength: z.number().int().positive().refine(Number.isSafeInteger),
  source: nullableText(200),
  note: nullableText(200),
  entryKey: nullableText(MOTION_ENTRY_KEY_MAX),
  // 词表外旧值按既有 row mapper 回落缺省，不让整行元数据无法恢复。
  segment: z.string().max(40).nullable().optional(),
  mood: z.string().max(40).nullable().optional(),
  minRelationshipLevel: z.number().int().min(0).max(3).nullable().optional(),
  createdAt: nonEmptyText(120),
  canonicalId: optionalId,
  checksum: z.string().regex(/^[a-f0-9]{64}$/i).nullable().optional(),
  performance: z.unknown().refine(isPlainObject).optional(),
  performanceValid: z.boolean().optional(),
  updatedAt: z.string().max(120).nullable().optional(),
}).strict();

export function readMotionAssetsPayload(buf: Buffer): unknown[] {
  try {
    const parsed: unknown = JSON.parse(buf.toString('utf-8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    throw new ApiError('VALIDATION_ERROR', 'motionAssets.json 解析失败，归档可能已损坏');
  }
}

export function restoreMotionAssets(
  db: DatabaseInstance,
  entries: unknown[],
): MotionAssetRestoreCounts {
  const counts = { imported: 0, skipped: 0 };
  // v074 在历史重复 canonicalId 时会跳过唯一索引，因此不能只依赖 OR IGNORE 去重。
  const exists = db.prepare(`SELECT 1 FROM motion_assets
    WHERE id = ? OR file_ref = ? OR (? IS NOT NULL AND canonical_id = ?) LIMIT 1`);
  const insert = db.prepare(
    `INSERT OR IGNORE INTO motion_assets
       (id, name, file_ref, byte_length, source, note, entry_key, segment, mood,
        min_relationship_level, created_at, canonical_id, checksum,
        performance_json, updated_at)
     VALUES
       (@id, @name, @fileRef, @byteLength, @source, @note, @entryKey, @segment, @mood,
        @minRelationshipLevel, @createdAt, @canonicalId, @checksum,
        @performanceJson, @updatedAt)`,
  );

  for (const raw of entries) {
    const parsed = motionEntrySchema.safeParse(raw);
    if (!parsed.success || parsed.data.performanceValid === false) {
      counts.skipped++;
      continue;
    }
    const row = parsed.data;
    try {
      const performance = row.performance ?? {};
      if (exists.get(row.id, row.fileRef, row.canonicalId ?? null, row.canonicalId ?? null)) {
        counts.skipped++;
        continue;
      }
      const result = insert.run({
        id: row.id,
        name: row.name,
        fileRef: row.fileRef,
        byteLength: row.byteLength,
        source: row.source ?? null,
        note: row.note ?? null,
        entryKey: row.entryKey ?? null,
        segment: row.segment ?? 'single',
        mood: row.mood ?? 'normal',
        minRelationshipLevel: row.minRelationshipLevel ?? null,
        createdAt: row.createdAt,
        canonicalId: row.canonicalId ?? null,
        checksum: row.checksum ?? null,
        performanceJson: JSON.stringify(performance),
        updatedAt: row.updatedAt ?? null,
      });
      if (result.changes > 0) counts.imported++;
      else counts.skipped++;
    } catch {
      // JSON 无法序列化、约束冲突等：只跳过该行，不覆盖本机数据。
      counts.skipped++;
    }
  }
  return counts;
}
