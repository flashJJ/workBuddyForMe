import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createConversationRepository,
  createDatabase,
  createKnowledgeRepository,
  createMessageRepository,
  createProjectRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { CURRENT_BACKUP_SCHEMA_VERSION } from '@wbfm/shared/backup';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '../../secrets/cipher';
import { ensureSeedData } from '../../services/base/seed';
import { exportBackup } from '../export/export';
import { packTarGz } from '../export/export-archive';
import { collectTarEntries } from '../export/__tests__/export-test-helpers';
import { precheckBackup, restoreBackup } from '../restore/restore';
import { extractArchiveFull } from '../restore/restore-archive';
import { packGzipArchive } from '../restore/restore.helpers';
import { restoreProjects } from '../restore/restore-projects';

const at = '2026-12-10T00:00:00.000Z';

describe('v7.40 备份：projects 与会话新字段', () => {
  let root: string;
  let src: DatabaseInstance;
  let dst: DatabaseInstance | null;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'wbfm-v740-backup-'));
    setDataRootForTest(root);
    src = createDatabase(':memory:');
    dst = null;
  });

  afterEach(() => {
    dst?.close();
    src.close();
    resetDataRootForTest();
    rmSync(root, { recursive: true, force: true });
  });

  it('导出 projects.json 与会话新字段；roundtrip 还原项目、归属与置顶/归档', async () => {
    ensureSeedData(src);
    const project = createProjectRepository(src).create({
      name: '发布项目',
      emoji: '🚀',
      color: '#ff0000',
      description: '项目说明',
      instructions: '先给结论',
      defaultAssistantId: 'builtin-general',
      knowledgeBaseIds: ['kb-a'],
      pinned: true,
      archivedAt: at,
    });
    const convRepo = createConversationRepository(src);
    const msgRepo = createMessageRepository(src);
    const conv = convRepo.create({
      assistantId: 'builtin-general',
      title: '项目会话',
      projectId: project.id,
      pinned: true,
      archivedAt: '2026-12-11T00:00:00.000Z',
    });
    msgRepo.add({ conversationId: conv.id, role: 'user', content: '你好', status: 'completed' });
    const loose = convRepo.create({ assistantId: 'builtin-general', title: '未分组' });

    const cipher = createWebCipher();
    const { archive, manifest } = await exportBackup({ db: src, cipher }, { tracks: ['conversations'] });
    expect(manifest.backupSchemaVersion).toBe(CURRENT_BACKUP_SCHEMA_VERSION);
    expect(CURRENT_BACKUP_SCHEMA_VERSION).toBe(16);
    expect(manifest.tracks.conversations.projectCount).toBe(1);

    const files = await collectTarEntries(archive);
    expect(JSON.parse(files['projects.json']!)).toHaveLength(1);
    const entries = JSON.parse(files['conversations.json']!) as Array<{
      conversation: Record<string, unknown>;
    }>;
    expect(entries.find((e) => e.conversation.id === conv.id)?.conversation).toMatchObject({
      projectId: project.id,
      pinned: true,
      archivedAt: '2026-12-11T00:00:00.000Z',
    });
    expect((await precheckBackup(archive)).tracks.projects).toBe(1);

    dst = createDatabase(':memory:');
    ensureSeedData(dst);
    createKnowledgeRepository(dst).create({ id: 'kb-a', name: '知识库A', chunkSize: 500, chunkOverlap: 80 });
    const result = await restoreBackup({ db: dst, cipher }, archive);
    expect(result.imported.conversations).toBe(2);
    expect(createProjectRepository(dst).findById(project.id)).toMatchObject({
      name: '发布项目',
      emoji: '🚀',
      color: '#ff0000',
      description: '项目说明',
      instructions: '先给结论',
      defaultAssistantId: 'builtin-general',
      knowledgeBaseIds: ['kb-a'],
      pinned: true,
      archivedAt: at,
    });
    expect(createConversationRepository(dst).findById(conv.id)).toMatchObject({
      projectId: project.id,
      pinned: true,
      archivedAt: '2026-12-11T00:00:00.000Z',
    });
    expect(createConversationRepository(dst).findById(loose.id)).toMatchObject({
      projectId: null,
      pinned: false,
      archivedAt: null,
    });
    expect(createMessageRepository(dst).listByConversation(conv.id)).toHaveLength(1);

    await restoreBackup({ db: dst, cipher }, archive);
    expect(createProjectRepository(dst).listAll()).toHaveLength(1);
  });

  it('v7.55 恢复归一：项目缺库/缺默认助手被过滤，工作目录仍不恢复', () => {
    const target = createDatabase(':memory:');
    try {
      ensureSeedData(target);
      createKnowledgeRepository(target).create({ id: 'kb-ok', name: '现存库', chunkSize: 500, chunkOverlap: 80 });
      const buf = Buffer.from(JSON.stringify([
        { id: 'p-ghost', name: '归一项目', knowledgeBaseIds: ['kb-missing', 'kb-ok', 'kb-ok'], defaultAssistantId: 'ghost-assistant', workingDirectory: '/tmp/should-not-restore' },
      ]));
      expect(restoreProjects(target, buf)).toEqual({ imported: 1, skipped: 0 });
      expect(createProjectRepository(target).findById('p-ghost')).toMatchObject({
        knowledgeBaseIds: ['kb-ok'],
        defaultAssistantId: null,
        workingDirectory: null,
      });
    } finally {
      target.close();
    }
  });

  it('项目缺失按未分组恢复：不因外键失败，私聊会话不归属项目', async () => {
    ensureSeedData(src);
    const project = createProjectRepository(src).create({ name: '将被移除' });
    const convRepo = createConversationRepository(src);
    const msgRepo = createMessageRepository(src);
    const conv = convRepo.create({ assistantId: 'builtin-general', title: '归属会话', projectId: project.id });
    msgRepo.add({ conversationId: conv.id, role: 'user', content: '保留', status: 'completed' });
    const pet = convRepo.create({
      assistantId: 'builtin-general',
      title: '私聊',
      kind: 'pet',
      projectId: project.id,
    });

    const cipher = createWebCipher();
    const exported = await exportBackup({ db: src, cipher }, { tracks: ['conversations'] });
    const extracted = await extractArchiveFull(exported.archive);
    extracted.files.delete('projects.json');
    const files: Record<string, string> = {};
    for (const [name, content] of extracted.files) files[name] = content.toString('utf8');
    const tampered = await packTarGz(files, extracted.binaries, extracted.manifest);

    dst = createDatabase(':memory:');
    ensureSeedData(dst);
    const result = await restoreBackup({ db: dst, cipher }, tampered);
    expect(result.imported.conversations).toBe(2);
    expect(createProjectRepository(dst).listAll()).toEqual([]);
    expect(createConversationRepository(dst).findById(conv.id)?.projectId).toBeNull();
    expect(createConversationRepository(dst).findById(pet.id)?.projectId).toBeNull();
    expect(createMessageRepository(dst).listByConversation(conv.id)).toHaveLength(1);
  });

  it('v7.42 工作目录不进备份：导出路径置空，恢复后项目未绑定且 schema 仍为 16', async () => {
    ensureSeedData(src);
    const localOnly = join(tmpdir(), 'wbfm-local-only-workspace');
    const project = createProjectRepository(src).create({
      name: '本地项目',
      workingDirectory: localOnly,
    });
    const cipher = createWebCipher();
    const { archive, manifest } = await exportBackup({ db: src, cipher }, { tracks: ['conversations'] });
    expect(manifest.backupSchemaVersion).toBe(CURRENT_BACKUP_SCHEMA_VERSION);
    expect(CURRENT_BACKUP_SCHEMA_VERSION).toBe(16);

    const files = await collectTarEntries(archive);
    const rawProjects = files['projects.json']!;
    expect(rawProjects).not.toContain('wbfm-local-only-workspace');
    expect(JSON.parse(rawProjects)[0].workingDirectory).toBeNull();

    dst = createDatabase(':memory:');
    ensureSeedData(dst);
    await restoreBackup({ db: dst, cipher }, archive, { tracks: ['conversations'] });
    expect(createProjectRepository(dst).findById(project.id)).toMatchObject({
      name: '本地项目',
      workingDirectory: null,
    });
  });

  it('旧备份（schema 15，无 projects.json 与会话新字段）按未分组 / 未置顶 / 未归档恢复', async () => {
    const legacy = await packGzipArchive([
      {
        name: 'manifest.json',
        data: JSON.stringify({
          backupSchemaVersion: 15,
          appVersion: '7.39.0',
          createdAt: at,
          tracks: {
            conversations: { files: 'conversations.json', entryCount: 1 },
            knowledge: { files: 'knowledge.json', knowledgeBaseCount: 0, documentCount: 0 },
            settings: { files: 'settings.json' },
            attachments: { files: 'attachments/', entryCount: 0, totalBytes: 0 },
          },
        }),
      },
      {
        name: 'conversations.json',
        data: JSON.stringify([
          {
            conversation: {
              id: 'legacy-conv',
              assistantId: 'builtin-general',
              title: '旧会话',
              createdAt: at,
              updatedAt: at,
            },
            messages: [
              { id: 'legacy-msg', role: 'user', content: '旧消息', status: 'completed', createdAt: at },
            ],
          },
        ]),
      },
    ]);

    dst = createDatabase(':memory:');
    ensureSeedData(dst);
    const pre = await precheckBackup(legacy);
    expect(pre.compatible).toBe(true);
    expect(pre.tracks.projects).toBe(0);
    const result = await restoreBackup({ db: dst, cipher: createWebCipher() }, legacy);
    expect(result.imported.conversations).toBe(1);
    expect(result.imported.messages).toBe(1);
    expect(createProjectRepository(dst).listAll()).toEqual([]);
    expect(createConversationRepository(dst).findById('legacy-conv')).toMatchObject({
      title: '旧会话',
      projectId: null,
      pinned: false,
      archivedAt: null,
    });
    expect(restoreProjects(dst, Buffer.from('not-json'))).toEqual({ imported: 0, skipped: 0 });
  });
});
