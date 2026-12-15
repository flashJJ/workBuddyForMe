import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applyMigrations, getSchemaVersion, LATEST_SCHEMA_VERSION } from './runner';
import { migrateV074 } from './v074-motion-performance';

describe('v074 motion_assets 表现元数据', () => {
  it('73→74 为旧行补稳定 canonicalId/updatedAt 与空 performance，重复执行幂等', () => {
    const db = new Database(':memory:');
    applyMigrations(db, 73);
    db.prepare(`INSERT INTO motion_assets
      (id, name, file_ref, byte_length, created_at)
      VALUES ('m-old', '旧动作', 'motion-old.vrma', 1024, '2026-01-01 00:00:00')`).run();

    expect(applyMigrations(db, 74).applied).toEqual([74]);
    const row = db.prepare(`SELECT canonical_id, checksum, performance_json, updated_at
      FROM motion_assets WHERE id='m-old'`).get() as {
      canonical_id: string; checksum: string | null; performance_json: string; updated_at: string;
    };
    expect(row).toEqual({
      canonical_id: 'vrma:m-old',
      checksum: null,
      performance_json: '{}',
      updated_at: '2026-01-01 00:00:00',
    });
    expect(() => migrateV074(db)).not.toThrow();
    expect(getSchemaVersion(db)).toBe(74);
    expect(LATEST_SCHEMA_VERSION).toBeGreaterThanOrEqual(74);
    db.close();
  });

  it('人工预建列的空白 ID 会回填；重复 canonicalId 不阻断启动且不建唯一索引', () => {
    const db = new Database(':memory:');
    applyMigrations(db, 73);
    db.exec('ALTER TABLE motion_assets ADD COLUMN canonical_id TEXT');
    const insert = db.prepare(`INSERT INTO motion_assets
      (id, name, file_ref, byte_length, created_at, canonical_id)
      VALUES (?, ?, ?, ?, '2026-01-01 00:00:00', ?)`);
    insert.run('m-a', 'A', 'motion-a.vrma', 1, 'vrma:dup');
    insert.run('m-b', 'B', 'motion-b.vrma', 1, 'vrma:dup');
    insert.run('m-c', 'C', 'motion-c.vrma', 1, '   ');

    expect(() => migrateV074(db)).not.toThrow();
    const ids = db.prepare('SELECT id, canonical_id FROM motion_assets ORDER BY id').all() as
      Array<{ id: string; canonical_id: string }>;
    expect(ids).toEqual([
      { id: 'm-a', canonical_id: 'vrma:dup' },
      { id: 'm-b', canonical_id: 'vrma:dup' },
      { id: 'm-c', canonical_id: 'vrma:m-c' },
    ]);
    const index = db.prepare(`SELECT name FROM sqlite_master
      WHERE type='index' AND name='idx_motion_assets_canonical_id'`).get();
    expect(index).toBeUndefined();
    db.close();
  });

  it('保留已有 canonicalId/updatedAt，不覆盖评审 JSON，也不强制补 checksum', () => {
    const db = new Database(':memory:');
    applyMigrations(db, 73);
    db.prepare(`INSERT INTO motion_assets
      (id, name, file_ref, byte_length, created_at)
      VALUES ('m-new', '新动作', 'motion-new.vrma', 2048, '2026-01-01 00:00:00')`).run();
    applyMigrations(db, 74);
    db.prepare(`UPDATE motion_assets SET
      canonical_id='vrma:stable', updated_at='2026-02-02T00:00:00.000Z',
      performance_json='{"reviewStatus":"approved"}' WHERE id='m-new'`).run();

    expect(() => migrateV074(db)).not.toThrow();
    const row = db.prepare(`SELECT canonical_id, checksum, performance_json, updated_at
      FROM motion_assets WHERE id='m-new'`).get() as Record<string, unknown>;
    expect(row).toMatchObject({
      canonical_id: 'vrma:stable',
      checksum: null,
      performance_json: '{"reviewStatus":"approved"}',
      updated_at: '2026-02-02T00:00:00.000Z',
    });
    db.close();
  });
});
