import { describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import {
  readMotionAssetsPayload,
  restoreMotionAssets,
} from '../../tracks/restore-motion-assets';
import { getMotionRow, insertMotionRow, motionEntry } from './fixtures';

function dbPrepareDropIndex(db: DatabaseInstance): void {
  db.exec('DROP INDEX IF EXISTS idx_motion_assets_canonical_id');
}

describe('motionAssets 逐行恢复', () => {
  it('旧行缺省值与 v074 字段可写；非法标量、坏 performance 与坏行跳过', () => {
    const db = createDatabase(':memory:');
    try {
      const counts = restoreMotionAssets(db, [
        {
          id: 'legacy', name: '旧动作', fileRef: 'legacy.vrma', byteLength: 10,
          createdAt: '2024-01-01 00:00:00',
        },
        motionEntry({ id: 'invalid-scalar', fileRef: { bad: true } }),
        motionEntry({ id: 'invalid-level', minRelationshipLevel: [2] }),
        motionEntry({ id: 'bad-performance', performanceValid: false }),
        motionEntry({ id: 'array-performance', performance: [] }),
        null,
      ]);
      expect(counts).toEqual({ imported: 1, skipped: 5 });
      expect(getMotionRow(db, 'legacy')).toMatchObject({
        segment: 'single', mood: 'normal', canonical_id: null, checksum: null,
        performance_json: '{}', updated_at: null, source: null, entry_key: null,
      });
      expect(db.prepare('SELECT COUNT(*) AS n FROM motion_assets').get()).toEqual({ n: 1 });
    } finally {
      db.close();
    }
  });

  it('id/fileRef/canonicalId 冲突均不覆盖；重复恢复幂等', () => {
    const db = createDatabase(':memory:');
    try {
      insertMotionRow(db, { id: 'local-id', fileRef: 'local.vrma', name: '本机名称' });
      const entries = [
        motionEntry({ id: 'local-id', fileRef: 'other.vrma', name: '备份改名' }),
        motionEntry({ id: 'other-id', fileRef: 'local.vrma', canonicalId: 'vrma:other' }),
        motionEntry({ id: 'third-id', fileRef: 'third.vrma', canonicalId: 'vrma:local-id' }),
        motionEntry({ id: 'fresh', fileRef: 'fresh.vrma', canonicalId: 'vrma:fresh' }),
      ];
      expect(restoreMotionAssets(db, entries)).toEqual({ imported: 1, skipped: 3 });
      expect(getMotionRow(db, 'local-id')?.name).toBe('本机名称');
      expect(restoreMotionAssets(db, entries)).toEqual({ imported: 0, skipped: 4 });
      expect(db.prepare('SELECT COUNT(*) AS n FROM motion_assets').get()).toEqual({ n: 2 });
    } finally {
      db.close();
    }
  });

  it('无 canonical 唯一索引时仍显式查重；超长/非法 checksum/source/level 跳过', () => {
    const db = createDatabase(':memory:');
    try {
      dbPrepareDropIndex(db);
      insertMotionRow(db, { id: 'dup-a', fileRef: 'dup-a.vrma', canonicalId: 'vrma:dup' });
      const entries = [
        motionEntry({ id: 'dup-b', fileRef: 'dup-b.vrma', canonicalId: 'vrma:dup' }),
        motionEntry({ id: 'too-long', fileRef: 'long.vrma', canonicalId: `vrma:${'x'.repeat(130)}` }),
        motionEntry({ id: 'bad-sha', fileRef: 'sha.vrma', checksum: 'xyz' }),
        motionEntry({ id: 'bad-source', fileRef: 'source.vrma', source: 'x'.repeat(201) }),
        motionEntry({ id: 'bad-level', fileRef: 'level.vrma', minRelationshipLevel: 9 }),
      ];
      expect(restoreMotionAssets(db, entries)).toEqual({ imported: 0, skipped: 5 });
      expect(db.prepare('SELECT COUNT(*) AS n FROM motion_assets').get()).toEqual({ n: 1 });
    } finally {
      db.close();
    }
  });

  it('JSON 语法错误抛归档级 VALIDATION_ERROR；顶层非数组按空负载', () => {
    expect(() => readMotionAssetsPayload(Buffer.from('{bad'))).toThrowError(ApiError);
    expect(() => readMotionAssetsPayload(Buffer.from('{bad'))).toThrow(/motionAssets\.json/);
    expect(readMotionAssetsPayload(Buffer.from('{}'))).toEqual([]);
  });
});
