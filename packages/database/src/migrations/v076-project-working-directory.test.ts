import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applyMigrations, getSchemaVersion, LATEST_SCHEMA_VERSION } from './runner';
import { migrateV076 } from './v076-project-working-directory';

describe('v076 项目工作目录绑定（projects.working_directory）', () => {
  it('75→76 添加可空列，旧项目默认 NULL，重复执行幂等', () => {
    const db = new Database(':memory:');
    applyMigrations(db, 75);
    db.prepare(
      `INSERT INTO projects (id, name, created_at, updated_at)
       VALUES ('p-old', '旧项目', '2026-01-01 00:00:00', '2026-01-01 00:00:00')`,
    ).run();

    expect(applyMigrations(db, 76).applied).toEqual([76]);
    const row = db
      .prepare('SELECT id, name, working_directory FROM projects WHERE id = ?')
      .get('p-old');
    expect(row).toEqual({ id: 'p-old', name: '旧项目', working_directory: null });
    const cols = (
      db.prepare('PRAGMA table_info(projects)').all() as Array<{ name: string }>
    ).map((col) => col.name);
    expect(cols).toContain('working_directory');

    expect(() => migrateV076(db)).not.toThrow();
    expect(getSchemaVersion(db)).toBe(76);
    expect(LATEST_SCHEMA_VERSION).toBeGreaterThanOrEqual(76);
    db.close();
  });
});
