import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiError } from '@wbfm/shared/errors';
import { MAX_WORKING_DIRECTORY_PREVIEW_BYTES } from '@wbfm/shared/constants';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher, type SecretCipher } from '../../../secrets/cipher';
import { createProjectService } from './project-service';

describe('项目工作目录顶层文本文件只读预览（v7.50）', () => {
  let db: DatabaseInstance;
  let cipher: SecretCipher;
  const roots: string[] = [];

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-v750-data-')));
    db = createDatabase(':memory:');
    cipher = createWebCipher();
  });

  afterEach(() => {
    db.close();
    resetDataRootForTest();
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  it('只读预览顶层文本文件；逐项返回失败码且不读符号链接目标', () => {
    const projects = createProjectService({ db, cipher });
    const root = mkdtempSync(join(tmpdir(), 'wbfm-v750-dir-'));
    roots.push(root);
    const dir = join(root, 'work');
    const outside = join(root, 'outside');
    mkdirSync(join(dir, 'subdir'), { recursive: true });
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(dir, 'note.md'), 'hello preview');
    writeFileSync(join(dir, 'empty.txt'), '');
    writeFileSync(join(dir, 'binary.txt'), Buffer.from([0, 1, 2, 3]));
    writeFileSync(join(dir, 'invalid.txt'), Buffer.from([0xff, 0xfe, 0xfd]));
    writeFileSync(join(dir, 'image.png'), 'png');
    writeFileSync(join(dir, 'big.txt'), '');
    truncateSync(join(dir, 'big.txt'), MAX_WORKING_DIRECTORY_PREVIEW_BYTES + 1);
    writeFileSync(join(outside, 'secret.txt'), 'secret');
    symlinkSync(outside, join(dir, 'linked.txt'), 'junction');

    const project = projects.create({ name: '预览', workingDirectory: dir });

    expect(projects.previewWorkingDirectoryFile(project.id, 'note.md')).toEqual({
      name: 'note.md',
      available: true,
      code: null,
      reason: null,
      size: 13,
      content: 'hello preview',
    });
    expect(projects.previewWorkingDirectoryFile(project.id, 'empty.txt')).toMatchObject({
      name: 'empty.txt',
      available: true,
      code: null,
      size: 0,
      content: '',
    });
    expect(projects.previewWorkingDirectoryFile(project.id, 'missing.md')).toMatchObject({
      name: 'missing.md',
      available: false,
      code: 'not_found',
      content: null,
    });
    expect(projects.previewWorkingDirectoryFile(project.id, 'subdir')).toMatchObject({
      available: false,
      code: 'not_file',
      content: null,
    });
    expect(projects.previewWorkingDirectoryFile(project.id, 'image.png')).toMatchObject({
      available: false,
      code: 'unsupported_type',
      content: null,
    });
    expect(projects.previewWorkingDirectoryFile(project.id, 'big.txt')).toMatchObject({
      available: false,
      code: 'too_large',
      size: MAX_WORKING_DIRECTORY_PREVIEW_BYTES + 1,
      content: null,
    });
    expect(projects.previewWorkingDirectoryFile(project.id, 'binary.txt')).toMatchObject({
      available: false,
      code: 'not_text',
      content: null,
    });
    expect(projects.previewWorkingDirectoryFile(project.id, 'invalid.txt')).toMatchObject({
      available: false,
      code: 'not_text',
      content: null,
    });
    expect(projects.previewWorkingDirectoryFile(project.id, 'linked.txt')).toMatchObject({
      available: false,
      code: 'symlink',
      content: null,
    });
    expect(readFileSync(join(dir, 'note.md'), 'utf8')).toBe('hello preview');
  });

  it('拒绝路径穿越 / 工作目录不可用 / 项目不存在', () => {
    const projects = createProjectService({ db, cipher });
    const root = mkdtempSync(join(tmpdir(), 'wbfm-v750-invalid-'));
    roots.push(root);
    const dir = join(root, 'work');
    mkdirSync(dir);
    writeFileSync(join(dir, 'note.md'), 'note');
    const project = projects.create({ name: '校验', workingDirectory: dir });

    for (const name of ['../evil.md', 'sub/note.md', 'sub\\note.md', '..', '.']) {
      expect(() => projects.previewWorkingDirectoryFile(project.id, name)).toThrow(
        /顶层.*普通文件名/,
      );
    }

    const unbound = projects.create({ name: '未绑定目录' });
    expect(() => projects.previewWorkingDirectoryFile(unbound.id, 'note.md')).toThrow(
      /工作目录不可用/,
    );

    const missingDir = join(root, 'gone');
    mkdirSync(missingDir);
    const missing = projects.create({ name: '目录缺失', workingDirectory: missingDir });
    rmSync(missingDir, { recursive: true, force: true });
    expect(() => projects.previewWorkingDirectoryFile(missing.id, 'note.md')).toThrow(
      /工作目录不可用/,
    );

    expect(() => projects.previewWorkingDirectoryFile('ghost', 'note.md')).toThrow(ApiError);
  });
});
