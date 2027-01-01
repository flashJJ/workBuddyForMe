/**
 * v7.70 REL-06：恢复 staging 过期残留清扫。
 * 正常成功/失败路径会即时清理；异常崩溃遗留的 run-* 在下次创建 staging 时回收。
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createRestoreStagingDir, removeRestoreStagingDir } from '../../stream/staging';

describe('REL-06 恢复 staging 残留清扫', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'wbfm-restore-staging-'));
    setDataRootForTest(root);
  });

  afterEach(() => {
    resetDataRootForTest();
    rmSync(root, { recursive: true, force: true });
  });

  it('创建新 staging 时只回收超过 24 小时的 run-* 残留，保留近期目录与非 run 目录', () => {
    const base = join(root, '.restore-staging');
    const stale = join(base, 'run-stale');
    const recent = join(base, 'run-recent');
    const foreign = join(base, 'keep-me');
    mkdirSync(join(stale, 'attachments'), { recursive: true });
    mkdirSync(recent, { recursive: true });
    mkdirSync(foreign, { recursive: true });
    const old = new Date(Date.now() - 25 * 60 * 60 * 1000);
    utimesSync(stale, old, old);
    utimesSync(foreign, old, old);

    const created = createRestoreStagingDir();
    try {
      expect(existsSync(stale)).toBe(false);
      expect(existsSync(recent)).toBe(true);
      expect(existsSync(foreign)).toBe(true);
      expect(existsSync(created)).toBe(true);
      expect(created.startsWith(base)).toBe(true);
    } finally {
      removeRestoreStagingDir(created);
    }
  });
});
