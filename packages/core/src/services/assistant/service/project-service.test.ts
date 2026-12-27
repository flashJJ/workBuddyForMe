import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiError } from '@wbfm/shared/errors';
import {
  createAssistantRepository,
  createDatabase,
  createKnowledgeRepository,
  createProjectRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher, type SecretCipher } from '../../../secrets/cipher';
import { createAssistantsService } from '../assistant-service';
import { createConversationService } from '../conversation-service';
import { createProjectService } from './project-service';

describe('项目服务（v7.40 项目成册）', () => {
  let db: DatabaseInstance;
  let cipher: SecretCipher;

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-v740-project-')));
    db = createDatabase(':memory:');
    cipher = createWebCipher();
  });

  afterEach(() => {
    db.close();
    resetDataRootForTest();
  });

  it('创建 / 更新 / 知识库硬校验与去重 / 默认助手校验 / 删除解绑', () => {
    const assistant = createAssistantsService({ db, cipher }).list()[0]!;
    const kb = createKnowledgeRepository(db).create({ name: '产品库', chunkSize: 500, chunkOverlap: 80 });
    const projects = createProjectService({ db, cipher });
    const conversations = createConversationService({ db, cipher });

    const project = projects.create({
      name: '  项目 A  ',
      knowledgeBaseIds: [kb.id, kb.id],
    });
    expect(project.name).toBe('项目 A');
    expect(project.knowledgeBaseIds).toEqual([kb.id]);
    expect(project).toMatchObject({
      description: '',
      instructions: '',
      defaultAssistantId: null,
      pinned: false,
      archivedAt: null,
    });
    expect(() => projects.create({ name: 'x', defaultAssistantId: 'nope' })).toThrow(/默认助手不存在/);
    // v7.55：写入硬校验未知知识库 422（与助手一致，不再静默过滤）
    expect(() => projects.create({ name: '坏项目', knowledgeBaseIds: ['missing-kb'] })).toThrow(/绑定的知识库不存在：missing-kb/);

    const conversation = conversations.create(assistant.id, '项目会话', 'work', project.id);
    expect(projects.list()[0]).toMatchObject({ id: project.id, conversationCount: 1 });

    const updated = projects.update(project.id, {
      name: '项目 B',
      instructions: '使用中文回答',
      defaultAssistantId: assistant.id,
      knowledgeBaseIds: [kb.id],
      pinned: true,
    });
    expect(updated).toMatchObject({
      name: '项目 B',
      instructions: '使用中文回答',
      defaultAssistantId: assistant.id,
      knowledgeBaseIds: [kb.id],
      pinned: true,
    });
    expect(() => projects.update(project.id, { knowledgeBaseIds: ['gone-kb'] })).toThrow(/绑定的知识库不存在：gone-kb/);

    const removed = projects.remove(project.id);
    expect(removed).toEqual({ id: project.id, unbound: 1 });
    expect(conversations.get(conversation.id).projectId).toBeNull();
    expect(() => projects.get(project.id)).toThrow(ApiError);
    expect(createProjectRepository(db).findById(project.id)).toBeNull();
  });

  it('工作目录绑定：合法目录归一化 realpath、空白/null 解绑、非法与敏感目录 422', () => {
    const projects = createProjectService({ db, cipher });
    const root = mkdtempSync(join(tmpdir(), 'wbfm-v742-dir-'));
    try {
      const dir = join(root, '项目目录');
      mkdirSync(dir);
      const real = realpathSync(dir);
      const file = join(root, 'note.txt');
      writeFileSync(file, 'x');

      const project = projects.create({ name: '带目录', workingDirectory: `  ${dir}${'/'}  ` });
      expect(project.workingDirectory).toBe(real);
      expect(projects.list()[0]).toMatchObject({ id: project.id, workingDirectory: real });

      // 更新不传 workingDirectory 保持原值；传空白或 null 解绑
      expect(projects.update(project.id, { name: '改名' }).workingDirectory).toBe(real);
      expect(projects.update(project.id, { workingDirectory: '   ' }).workingDirectory).toBeNull();
      expect(projects.update(project.id, { workingDirectory: real }).workingDirectory).toBe(real);
      expect(projects.update(project.id, { workingDirectory: null }).workingDirectory).toBeNull();

      expect(() => projects.create({ name: 'x', workingDirectory: 'relative/path' })).toThrow(
        /工作目录/,
      );
      expect(() => projects.create({ name: 'x', workingDirectory: join(root, 'missing') })).toThrow(
        /工作目录/,
      );
      expect(() => projects.create({ name: 'x', workingDirectory: file })).toThrow(/工作目录/);

      const sensitive = join(root, '.ssh');
      mkdirSync(sensitive);
      expect(() => projects.create({ name: 'x', workingDirectory: sensitive })).toThrow(/敏感目录/);
      expect(projects.create({ name: '未绑定', workingDirectory: null }).workingDirectory).toBeNull();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('工作目录可用性：可用 / 缺失 / 非目录 / 未绑定 / 项目不存在', () => {
    const projects = createProjectService({ db, cipher });
    const root = mkdtempSync(join(tmpdir(), 'wbfm-v742-status-'));
    try {
      const dir = join(root, 'work');
      mkdirSync(dir);
      const real = realpathSync(dir);
      const project = projects.create({ name: '状态', workingDirectory: dir });
      expect(projects.workingDirectoryStatus(project.id)).toEqual({
        workingDirectory: real,
        available: true,
        reason: null,
      });

      rmSync(dir, { recursive: true });
      expect(projects.workingDirectoryStatus(project.id)).toEqual({
        workingDirectory: real,
        available: false,
        reason: 'missing',
      });

      const file = join(root, 'note.txt');
      writeFileSync(file, 'x');
      const fileProject = createProjectRepository(db).create({
        name: '文件路径',
        workingDirectory: file,
      });
      expect(projects.workingDirectoryStatus(fileProject.id)).toEqual({
        workingDirectory: file,
        available: false,
        reason: 'not_directory',
      });

      const unbound = projects.create({ name: '未绑定' });
      expect(projects.workingDirectoryStatus(unbound.id)).toEqual({
        workingDirectory: null,
        available: false,
        reason: 'unbound',
      });
      expect(() => projects.workingDirectoryStatus('ghost')).toThrow(ApiError);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('会话归属校验：私聊拒绝项目、列表按项目/未分组/归档过滤', () => {
    const assistant = createAssistantsService({ db, cipher }).list()[0]!;
    const project = createProjectRepository(db).create({ name: 'P' });
    const projects = createProjectService({ db, cipher });
    const conversations = createConversationService({ db, cipher });

    expect(() => conversations.create(assistant.id, undefined, 'work', 'missing')).toThrow(
      /项目不存在/,
    );
    const pet = conversations.create(assistant.id, undefined, 'pet');
    expect(() => conversations.create(assistant.id, undefined, 'pet', project.id)).toThrow(
      /私聊会话不能归属项目/,
    );
    expect(() => conversations.update(pet.id, { projectId: project.id })).toThrow(
      /私聊会话不能归属项目/,
    );

    const inProject = conversations.create(assistant.id, '项目内', 'work', project.id);
    const ungrouped = conversations.create(assistant.id, '未分组', 'work');
    const archived = conversations.create(assistant.id, '归档', 'work', project.id);
    conversations.update(archived.id, { archivedAt: '2026-12-01T00:00:00.000Z' });
    expect(
      conversations.listQuery({ kind: 'work', projectId: project.id }).map((c) => c.id),
    ).toEqual([inProject.id]);
    expect(
      conversations
        .listQuery({ kind: 'work', projectId: project.id, includeArchived: true })
        .map((c) => c.id)
        .sort(),
    ).toEqual([inProject.id, archived.id].sort());
    expect(conversations.listQuery({ kind: 'work', projectId: null }).map((c) => c.id)).toContain(
      ungrouped.id,
    );
    expect(projects.list()[0]).toMatchObject({ id: project.id, conversationCount: 1 });
  });

  it('历史会话候选统计与批量归入：按助手过滤、校验助手、不覆盖已归属/私聊', () => {
    const assistant = createAssistantsService({ db, cipher }).list()[0]!;
    const second = createAssistantRepository(db).create({
      name: '第二助手',
      emoji: null,
      color: null,
      systemPrompt: '',
      temperature: 1,
      topP: 1,
      maxTokens: null,
      modelId: null,
      knowledgeBaseIds: [],
      enabledTools: [],
      retrieveAlways: false,
      isBuiltin: false,
      sortOrder: 1,
    });
    const projects = createProjectService({ db, cipher });
    const conversations = createConversationService({ db, cipher });
    const project = projects.create({ name: '项目 A' });
    const other = projects.create({ name: '项目 B' });

    const u1 = conversations.create(assistant.id, '未分组 1', 'work');
    const u2 = conversations.create(second.id, '未分组 2', 'work');
    const archived = conversations.create(assistant.id, '归档', 'work');
    conversations.update(archived.id, { archivedAt: '2026-12-01T00:00:00.000Z' });
    const pet = conversations.create(assistant.id, '私聊', 'pet');
    const assigned = conversations.create(assistant.id, '已归属', 'work', other.id);

    const candidates = projects.historyCandidates(project.id);
    expect(candidates.total).toBe(2);
    expect(candidates.byAssistant).toEqual(
      expect.arrayContaining([
        { assistantId: assistant.id, count: 1 },
        { assistantId: second.id, count: 1 },
      ]),
    );
    expect(() => projects.assignHistory(project.id, { assistantId: 'ghost' })).toThrow(/助手不存在/);
    expect(projects.assignHistory(project.id, { assistantId: assistant.id })).toEqual({
      projectId: project.id,
      moved: 1,
    });
    expect(conversations.get(u1.id).projectId).toBe(project.id);
    expect(conversations.get(u2.id).projectId).toBeNull();

    expect(projects.assignHistory(project.id, { assistantId: null })).toEqual({
      projectId: project.id,
      moved: 1,
    });
    expect(conversations.get(u2.id).projectId).toBe(project.id);
    expect(conversations.get(archived.id).projectId).toBeNull();
    expect(conversations.get(pet.id).projectId).toBeNull();
    expect(conversations.get(assigned.id).projectId).toBe(other.id);
    expect(projects.historyCandidates(project.id).total).toBe(0);
  });
});
