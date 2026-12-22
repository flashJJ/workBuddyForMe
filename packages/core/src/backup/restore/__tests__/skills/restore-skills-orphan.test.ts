import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseInstance, createSkillStateRepository } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { exportBackup } from '../../../export/export';
import { restoreBackup, precheckBackup } from '../../restore';
import { createWebCipher } from '../../../../secrets/cipher';
import { ensureSeedData } from '../../../../services/base/seed';
import { seedSkillFixture } from '../../restore.helpers';

describe('备份恢复（M1）', () => {
  let srcDb: DatabaseInstance;
  let dstDb: DatabaseInstance;
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-restore-'));
    setDataRootForTest(tempRoot);
    srcDb = createDatabase(':memory:');
    dstDb = createDatabase(':memory:');
  });

  afterEach(() => {
    srcDb.close();
    dstDb.close();
    resetDataRootForTest();
    if (existsSync(tempRoot)) rmSync(tempRoot, { recursive: true, force: true });
  });

  it('skills 轨 roundtrip：文件夹落盘 + 启停偏好按 name upsert（v0.6 M3）', async () => {
    const { skillsDir, manifestContent } = seedSkillFixture(srcDb, tempRoot);

    const { archive } = await exportBackup({ db: srcDb, cipher: createWebCipher() }, { tracks: ['skills'] });
    const pre = await precheckBackup(archive);
    expect(pre.compatible).toBe(true);
    expect(pre.tracks.skills).toBe(1);

    // 模拟目标机：源文件夹不存在；目标库已有同名状态行（reconcile 预登记，新 id、enabled=true）
    rmSync(skillsDir, { recursive: true, force: true });
    const dstState = createSkillStateRepository(dstDb);
    dstState.create({ name: 'weekly-report', enabled: true, sourcePath: '/other/path' });

    const result = await restoreBackup({ db: dstDb, cipher: createWebCipher() }, archive);
    expect(result.imported.skills).toBe(1);
    expect(result.skipped.skills).toBe(0);

    // 文件夹重建且 skill.json 逐字节一致；启停偏好按 name 覆盖且目标库仍一行
    const restored = join(skillsDir, 'weekly-report', 'skill.json');
    expect(readFileSync(restored, 'utf-8')).toBe(manifestContent);
    expect(dstState.getByName('weekly-report')!.enabled).toBe(false);
    expect(dstState.list()).toHaveLength(1);

    // 幂等：重复恢复 → 文件夹已存在走 skipped，状态重复 upsert 不报错
    const r2 = await restoreBackup({ db: dstDb, cipher: createWebCipher() }, archive);
    expect(r2.imported.skills).toBe(0);
    expect(r2.skipped.skills).toBe(1);
    expect(dstState.list()).toHaveLength(1);
  });

  it('conversations 的 assistant 不存在：外键约束静默跳过', async () => {
    ensureSeedData(srcDb);
    // 临时关闭 FK，在源库用不存在的 assistantId 创建孤儿 conversation
    srcDb.pragma('foreign_keys = OFF');
    srcDb.prepare(
      `INSERT INTO conversations(id, assistant_id, title, last_message_at, created_at, updated_at)
       VALUES (?, ?, ?, NULL, ?, ?)`,
    ).run('orphan-conv', 'nonexistent-assistant', '孤儿对话', new Date().toISOString(), new Date().toISOString());
    srcDb.pragma('foreign_keys = ON');

    const { archive } = await exportBackup({ db: srcDb, cipher: createWebCipher() }, { tracks: ['conversations'] });

    // 目标库只有 seed 的 builtin-general——orphan-conv 的 assistant 不存在 → 跳过
    const result = await restoreBackup({ db: dstDb, cipher: createWebCipher() }, archive);
    expect(result.imported.conversations).toBe(0);
    expect(result.skipped.conversations).toBe(1);
  });
});
