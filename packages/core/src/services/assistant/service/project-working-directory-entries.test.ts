import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiError } from '@wbfm/shared/errors';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher, type SecretCipher } from '../../../secrets/cipher';
import {
  createProjectService,
  MAX_WORKING_DIRECTORY_ENTRIES,
} from './project-service';

describe('项目工作目录顶层条目只读预览（v7.46）', () => {
  let db: DatabaseInstance;
  let cipher: SecretCipher;
  const roots: string[] = [];

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-v746-data-')));
    db = createDatabase(':memory:');
    cipher = createWebCipher();
  });

  afterEach(() => {
    db.close();
    resetDataRootForTest();
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  it('仅返回顶层条目：目录优先排序、文件大小正确、不递归、符号链接不跟随', () => {
    const projects = createProjectService({ db, cipher });
    const root = mkdtempSync(join(tmpdir(), 'wbfm-v746-dir-'));
    roots.push(root);
    const dir = join(root, 'work');
    const outside = join(root, 'outside');
    mkdirSync(join(dir, 'docs', 'nested'), { recursive: true });
    mkdirSync(join(dir, 'assets'), { recursive: true });
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(dir, 'docs', 'nested', 'deep.txt'), 'deep');
    writeFileSync(join(dir, 'zeta.txt'), 'hello');
    writeFileSync(join(dir, 'alpha.md'), 'ab');
    writeFileSync(join(outside, 'secret.txt'), 'secret');
    symlinkSync(outside, join(dir, 'link-out'), 'junction');

    const project = projects.create({ name: '目录条目', workingDirectory: dir });
    const result = projects.workingDirectoryEntries(project.id);

    expect(result).toMatchObject({
      workingDirectory: realpathSync(dir),
      available: true,
      reason: null,
      truncated: false,
    });
    expect(result.entries).toEqual([
      { name: 'assets', type: 'directory', size: null },
      { name: 'docs', type: 'directory', size: null },
      { name: 'alpha.md', type: 'file', size: 2 },
      { name: 'zeta.txt', type: 'file', size: 5 },
      { name: 'link-out', type: 'symlink', size: null },
    ]);
    expect(result.entries.map((entry) => entry.name)).not.toContain('nested');
    expect(result.entries.map((entry) => entry.name)).not.toContain('secret.txt');
  });

  it('未绑定 / 目录缺失 / 项目不存在', () => {
    const projects = createProjectService({ db, cipher });
    const root = mkdtempSync(join(tmpdir(), 'wbfm-v746-missing-'));
    roots.push(root);
    const dir = join(root, 'gone');
    mkdirSync(dir);
    const project = projects.create({ name: '会被删', workingDirectory: dir });
    const real = realpathSync(dir);
    rmSync(dir, { recursive: true, force: true });

    expect(projects.workingDirectoryEntries(project.id)).toEqual({
      workingDirectory: real,
      available: false,
      reason: 'missing',
      entries: [],
      truncated: false,
    });

    const unbound = projects.create({ name: '未绑定' });
    expect(projects.workingDirectoryEntries(unbound.id)).toEqual({
      workingDirectory: null,
      available: false,
      reason: 'unbound',
      entries: [],
      truncated: false,
    });
    expect(() => projects.workingDirectoryEntries('ghost')).toThrow(ApiError);
  });

  it('超过上限时排序后截断并标记 truncated', () => {
    const projects = createProjectService({ db, cipher });
    const root = mkdtempSync(join(tmpdir(), 'wbfm-v746-limit-'));
    roots.push(root);
    const dir = join(root, 'many');
    mkdirSync(dir);
    mkdirSync(join(dir, 'zzz-dir'));
    for (let index = 0; index < MAX_WORKING_DIRECTORY_ENTRIES; index += 1) {
      const name = `file-${String(index).padStart(3, '0')}.txt`;
      writeFileSync(join(dir, name), '');
    }

    const project = projects.create({ name: '很多文件', workingDirectory: dir });
    const result = projects.workingDirectoryEntries(project.id);

    expect(result.truncated).toBe(true);
    expect(result.entries).toHaveLength(MAX_WORKING_DIRECTORY_ENTRIES);
    expect(result.entries[0]).toEqual({ name: 'zzz-dir', type: 'directory', size: null });
    expect(result.entries[1]?.name).toBe('file-000.txt');
  });
});
