import { mkdirSync, mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiError } from '@wbfm/shared/errors';
import { MAX_WORKING_DIRECTORY_IMPORT_BYTES } from '@wbfm/shared/constants';
import {
  createDatabase,
  createDocumentRepository,
  createKnowledgeRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher, type SecretCipher } from '../../../secrets/cipher';
import { createProjectService } from './project-service';

describe('项目工作目录显式导入知识库（v7.49）', () => {
  let db: DatabaseInstance;
  let cipher: SecretCipher;
  const roots: string[] = [];

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-v749-data-')));
    db = createDatabase(':memory:');
    cipher = createWebCipher();
  });

  afterEach(() => {
    db.close();
    resetDataRootForTest();
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  const createKb = () =>
    createKnowledgeRepository(db).create({ name: '项目库', chunkSize: 200, chunkOverlap: 10 });

  it('仅导入显式列出的顶层普通文件；逐项返回失败码且不中断整批', () => {
    const projects = createProjectService({ db, cipher });
    const kb = createKb();
    const root = mkdtempSync(join(tmpdir(), 'wbfm-v749-dir-'));
    roots.push(root);
    const dir = join(root, 'work');
    const outside = join(root, 'outside');
    mkdirSync(join(dir, 'subdir'), { recursive: true });
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(dir, 'notes.md'), 'hello notes');
    writeFileSync(join(dir, 'data.txt'), 'data text');
    writeFileSync(join(dir, 'unlisted.md'), 'must not be imported');
    writeFileSync(join(dir, 'empty.txt'), '');
    writeFileSync(join(dir, 'image.png'), 'not supported');
    writeFileSync(join(dir, 'big.txt'), '');
    truncateSync(join(dir, 'big.txt'), MAX_WORKING_DIRECTORY_IMPORT_BYTES + 1);
    writeFileSync(join(outside, 'secret.txt'), 'secret');
    symlinkSync(outside, join(dir, 'linked.md'), 'junction');

    const project = projects.create({
      name: '显式导入',
      knowledgeBaseIds: [kb.id],
      workingDirectory: dir,
    });
    const result = projects.importWorkingDirectoryEntries(project.id, {
      knowledgeBaseId: kb.id,
      names: [
        'notes.md',
        'data.txt',
        'missing.md',
        'subdir',
        'image.png',
        'empty.txt',
        'big.txt',
        'linked.md',
        'notes.md',
      ],
    });

    expect(result.knowledgeBaseId).toBe(kb.id);
    expect(result.imported).toBe(2);
    expect(result.failed).toBe(6);
    expect(result.items.map((item) => item.name)).toEqual([
      'notes.md',
      'data.txt',
      'missing.md',
      'subdir',
      'image.png',
      'empty.txt',
      'big.txt',
      'linked.md',
    ]);
    expect(result.items[0]).toMatchObject({
      name: 'notes.md',
      status: 'queued',
      code: null,
      reason: null,
    });
    expect(result.items[0]?.documentId).toBeTruthy();
    expect(result.items[1]).toMatchObject({ name: 'data.txt', status: 'queued' });
    expect(result.items[2]).toMatchObject({ name: 'missing.md', status: 'failed', code: 'not_found' });
    expect(result.items[3]).toMatchObject({ name: 'subdir', status: 'failed', code: 'not_file' });
    expect(result.items[4]).toMatchObject({
      name: 'image.png',
      status: 'failed',
      code: 'unsupported_type',
    });
    expect(result.items[5]).toMatchObject({ name: 'empty.txt', status: 'failed', code: 'empty' });
    expect(result.items[6]).toMatchObject({ name: 'big.txt', status: 'failed', code: 'too_large' });
    expect(result.items[7]).toMatchObject({ name: 'linked.md', status: 'failed', code: 'symlink' });

    const stored = createDocumentRepository(db).listByKnowledgeBase(kb.id);
    expect(stored.map((doc) => doc.filename).sort()).toEqual(['data.txt', 'notes.md']);
    expect(stored.map((doc) => doc.id)).toContain(result.items[0]?.documentId);
  });

  it('同批重复内容返回 duplicate；不重复登记文档', () => {
    const projects = createProjectService({ db, cipher });
    const kb = createKb();
    const root = mkdtempSync(join(tmpdir(), 'wbfm-v749-dup-'));
    roots.push(root);
    const dir = join(root, 'work');
    mkdirSync(dir);
    writeFileSync(join(dir, 'a.txt'), 'same body');
    writeFileSync(join(dir, 'b.txt'), 'same body');
    const project = projects.create({
      name: '重复内容',
      knowledgeBaseIds: [kb.id],
      workingDirectory: dir,
    });

    const result = projects.importWorkingDirectoryEntries(project.id, {
      knowledgeBaseId: kb.id,
      names: ['a.txt', 'b.txt'],
    });

    expect(result.imported).toBe(1);
    expect(result.failed).toBe(1);
    expect(result.items[0]).toMatchObject({ name: 'a.txt', status: 'queued' });
    expect(result.items[1]).toMatchObject({
      name: 'b.txt',
      status: 'failed',
      code: 'duplicate',
    });
    expect(createDocumentRepository(db).listByKnowledgeBase(kb.id)).toHaveLength(1);
  });

  it('拒绝路径穿越 / 超量 / 未绑定知识库 / 工作目录不可用 / 项目不存在', () => {
    const projects = createProjectService({ db, cipher });
    const kb = createKb();
    const root = mkdtempSync(join(tmpdir(), 'wbfm-v749-invalid-'));
    roots.push(root);
    const dir = join(root, 'work');
    mkdirSync(dir);
    writeFileSync(join(dir, 'note.md'), 'note');
    const project = projects.create({
      name: '校验',
      knowledgeBaseIds: [kb.id],
      workingDirectory: dir,
    });

    for (const name of ['../evil.md', 'sub/note.md', 'sub\\note.md', '..', '.']) {
      expect(() =>
        projects.importWorkingDirectoryEntries(project.id, {
          knowledgeBaseId: kb.id,
          names: [name],
        }),
      ).toThrow(/顶层.*普通文件名/);
    }
    expect(() =>
      projects.importWorkingDirectoryEntries(project.id, {
        knowledgeBaseId: kb.id,
        names: Array.from({ length: 11 }, (_, index) => `file-${index}.md`),
      }),
    ).toThrow(/最多导入 10 个文件/);

    const unboundKb = projects.create({ name: '未绑定知识库', workingDirectory: dir });
    expect(() =>
      projects.importWorkingDirectoryEntries(unboundKb.id, {
        knowledgeBaseId: kb.id,
        names: ['note.md'],
      }),
    ).toThrow(/已绑定的知识库/);

    const unboundDir = projects.create({ name: '未绑定目录', knowledgeBaseIds: [kb.id] });
    expect(() =>
      projects.importWorkingDirectoryEntries(unboundDir.id, {
        knowledgeBaseId: kb.id,
        names: ['note.md'],
      }),
    ).toThrow(/工作目录不可用/);

    const missingDir = join(root, 'gone');
    mkdirSync(missingDir);
    const missing = projects.create({
      name: '目录缺失',
      knowledgeBaseIds: [kb.id],
      workingDirectory: missingDir,
    });
    rmSync(missingDir, { recursive: true, force: true });
    expect(() =>
      projects.importWorkingDirectoryEntries(missing.id, {
        knowledgeBaseId: kb.id,
        names: ['note.md'],
      }),
    ).toThrow(/工作目录不可用/);

    expect(() =>
      projects.importWorkingDirectoryEntries('ghost', {
        knowledgeBaseId: kb.id,
        names: ['note.md'],
      }),
    ).toThrow(ApiError);
  });
});
