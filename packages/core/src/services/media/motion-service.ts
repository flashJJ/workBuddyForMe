import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { getDataDir } from '@wbfm/config';
import { MOTION_MAX_BYTES } from '@wbfm/shared/constants';
import { ApiError } from '@wbfm/shared/errors';
import {
  DEFAULT_MOTION_MOOD,
  DEFAULT_MOTION_SEGMENT,
  DEFAULT_VOICE_SETTINGS,
  MOTION_ENTRY_KEY_MAX,
  type MotionAsset,
  type MotionMood,
  type MotionSegment,
} from '@wbfm/shared/schemas';
import type { Database } from 'better-sqlite3';
import { createSettingsRepository } from '@wbfm/database';
import { patchVoiceSettings, readVoiceSettings } from '../../voice/voice-settings';
import { sniffVrma } from './motion-sniff';
import { mergeMotionPerformancePatch } from './motion-performance-patch';
import {
  nextUpdatedAt,
  normalizeCreatedAt,
  readPerformanceJson,
  rowToMotion,
  timestampMs,
  type MotionAssetRow,
} from './motion/motion-row';

export function createMotionService(db: Database) {
  const dir = getDataDir('motions');
  mkdirSync(dir, { recursive: true });

  const insertStmt = db.prepare(`
    INSERT INTO motion_assets
      (id, name, file_ref, byte_length, source, note, entry_key, segment, mood,
       min_relationship_level, canonical_id, checksum, performance_json, created_at, updated_at)
    VALUES
      (@id, @name, @file_ref, @byte_length, @source, @note, @entry_key, @segment, @mood,
       @min_relationship_level, @canonical_id, @checksum, @performance_json, @created_at, @updated_at)
  `);
  const listStmt = db.prepare('SELECT * FROM motion_assets ORDER BY created_at DESC');
  const getStmt = db.prepare('SELECT * FROM motion_assets WHERE id = ?');
  const getByRefStmt = db.prepare('SELECT * FROM motion_assets WHERE file_ref = ?');
  const updatePerformanceStmt = db.prepare(`
    UPDATE motion_assets SET performance_json = ?, updated_at = ?
    WHERE id = ? AND (? = 0 OR updated_at IS ?)
  `);
  const deleteStmt = db.prepare('DELETE FROM motion_assets WHERE id = ?');

  return {
    /** 上传导入：双校验 + 落盘 + 落库 */
    importMotion(input: {
      filename: string;
      buffer: Uint8Array;
      name?: string;
      source?: string;
      note?: string;
      /** v2.2：段标记（缺省 single = 整段即循环段） */
      segment?: MotionSegment;
      /** v2.2：情绪档位（缺省 normal = 任何档位都可播） */
      mood?: MotionMood;
      /** v2.2：动作条目键（缺省自成条目） */
      entryKey?: string;
      /** v2.2：最低关系等级门槛 0-3（缺省无门槛） */
      minRelationshipLevel?: number | null;
    }): MotionAsset {
      if (!input.filename.toLowerCase().endsWith('.vrma')) {
        throw ApiError.validation('仅支持 .vrma 文件');
      }
      if (input.buffer.byteLength > MOTION_MAX_BYTES) {
        throw ApiError.validation('文件超过 10MB 上限');
      }
      const sniff = sniffVrma(input.buffer.buffer as ArrayBuffer);
      if (!sniff.ok) {
        const msg =
          sniff.reason === 'not_glb'
            ? '不是合法的 glTF 二进制文件'
            : sniff.reason === 'not_vrma_extension'
              ? '缺少 VRMC_vrm_animation 扩展标记'
              : '不是合法的 VRMA 文件';
        throw ApiError.validation(msg);
      }
      const fileRef = `motion-${randomUUID()}.vrma`;
      writeFileSync(join(dir, fileRef), input.buffer);
      const name = input.name?.trim() || input.filename.replace(/\.vrma$/i, '');
      const source = input.source?.trim() ? input.source.trim().slice(0, 200) : null;
      const note = input.note?.trim() ? input.note.trim().slice(0, 200) : null;
      const id = randomUUID();
      const checksum = createHash('sha256').update(input.buffer).digest('hex');
      const updatedAt = new Date().toISOString();
      const entryKey = input.entryKey?.trim()
        ? input.entryKey.trim().slice(0, MOTION_ENTRY_KEY_MAX)
        : null;
      const segment = input.segment ?? DEFAULT_MOTION_SEGMENT;
      const mood = input.mood ?? DEFAULT_MOTION_MOOD;
      const minLevel =
        typeof input.minRelationshipLevel === 'number' ? input.minRelationshipLevel : null;
      insertStmt.run({
        id,
        name: name.slice(0, 80),
        file_ref: fileRef,
        byte_length: input.buffer.byteLength,
        source,
        note,
        entry_key: entryKey,
        segment,
        mood,
        min_relationship_level: minLevel,
        canonical_id: `vrma:${id}`,
        checksum,
        performance_json: JSON.stringify({
          sourceKind: 'vrma',
          usage: 'unknown',
          distribution: 'user-import',
          reviewStatus: 'acquired',
          access: [],
        }),
        created_at: updatedAt,
        updated_at: updatedAt,
      });
      const row = getStmt.get(id) as MotionAssetRow;
      return rowToMotion(row);
    },

    list(): MotionAsset[] {
      const rows = listStmt.all() as MotionAssetRow[];
      return rows.map(rowToMotion);
    },

    get(id: string): MotionAsset | null {
      const row = getStmt.get(id) as MotionAssetRow | undefined;
      return row ? rowToMotion(row) : null;
    },

    /** 受控更新 performance_json；身份列、旧策略列与 sourceKind 均不可由本方法修改。 */
    updatePerformance(
      id: string,
      patch: unknown,
      expectedUpdatedAt?: string,
    ): MotionAsset {
      const row = getStmt.get(id) as MotionAssetRow | undefined;
      if (!row) throw ApiError.notFound('待机动作', id);
      const currentUpdatedAt = row.updated_at ?? row.created_at;
      if (expectedUpdatedAt !== undefined) {
        if (typeof expectedUpdatedAt !== 'string') {
          throw ApiError.validation('expectedUpdatedAt 必须是字符串');
        }
        const expected = timestampMs(expectedUpdatedAt);
        const actual = timestampMs(currentUpdatedAt);
        const matches = expected !== null && actual !== null
          ? expected === actual
          : normalizeCreatedAt(expectedUpdatedAt) === normalizeCreatedAt(currentUpdatedAt);
        if (!matches) throw ApiError.conflict('动作元数据已被其他操作更新，请刷新后重试');
      }
      const current = readPerformanceJson(row.performance_json);
      if (!current.performanceValid) {
        throw ApiError.conflict('现有 performance JSON 已损坏，拒绝覆盖；请先修复或恢复备份');
      }
      const merged = mergeMotionPerformancePatch(current.performance, patch);
      const updatedAt = nextUpdatedAt(currentUpdatedAt);
      // 显式锁时，在 SQL 中再次比较原始 updated_at；未传锁则按本地管理 API 允许覆盖。
      const result = updatePerformanceStmt.run(
        JSON.stringify(merged), updatedAt, id, expectedUpdatedAt === undefined ? 0 : 1, row.updated_at,
      );
      if (result.changes !== 1) {
        throw ApiError.conflict('动作元数据在更新期间发生变化，请刷新后重试');
      }
      const updatedRow = getStmt.get(id) as MotionAssetRow | undefined;
      if (!updatedRow) throw ApiError.notFound('待机动作', id);
      return rowToMotion(updatedRow);
    },

    getByFileRef(fileRef: string): MotionAsset | null {
      const row = getByRefStmt.get(fileRef) as MotionAssetRow | undefined;
      return row ? rowToMotion(row) : null;
    },

    /** 删除记录并回收文件；若正被待机动作设置使用则回落默认 */
    delete(id: string): void {
      const motion = this.get(id);
      if (!motion) throw ApiError.notFound('待机动作', id);
      deleteStmt.run(id);
      rmSync(join(dir, motion.fileRef), { force: true });
      const settings = createSettingsRepository(db);
      if (readVoiceSettings(settings).idleMotionId === `motion:${motion.fileRef}`) {
        patchVoiceSettings(settings, { idleMotionId: DEFAULT_VOICE_SETTINGS.idleMotionId });
      }
    },

    /** 读取文件字节（供 API 流式返回） */
    readFile(fileRef: string): { buffer: Buffer; byteLength: number } {
      if (!/^motion-[A-Za-z0-9_-]+\.vrma$/.test(fileRef)) {
        throw new ApiError('NOT_FOUND', '待机动作文件不存在');
      }
      const buffer = readFileSync(join(dir, fileRef));
      return { buffer, byteLength: buffer.byteLength };
    },
  };
}

export type MotionService = ReturnType<typeof createMotionService>;
