import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiError } from '@wbfm/shared/errors';
import {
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

  it('创建 / 更新 / 知识库去重过滤 / 默认助手校验 / 删除解绑', () => {
    const assistant = createAssistantsService({ db, cipher }).list()[0]!;
    const kb = createKnowledgeRepository(db).create({ name: '产品库', chunkSize: 500, chunkOverlap: 80 });
    const projects = createProjectService({ db, cipher });
    const conversations = createConversationService({ db, cipher });

    const project = projects.create({
      name: '  项目 A  ',
      knowledgeBaseIds: [kb.id, 'missing-kb', kb.id],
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
    expect(() => projects.create({ name: 'x', defaultAssistantId: 'nope' })).toThrow(
      /默认助手不存在/,
    );

    const conversation = conversations.create(assistant.id, '项目会话', 'work', project.id);
    expect(projects.list()[0]).toMatchObject({ id: project.id, conversationCount: 1 });

    const updated = projects.update(project.id, {
      name: '项目 B',
      instructions: '使用中文回答',
      defaultAssistantId: assistant.id,
      knowledgeBaseIds: ['gone-kb'],
      pinned: true,
    });
    expect(updated).toMatchObject({
      name: '项目 B',
      instructions: '使用中文回答',
      defaultAssistantId: assistant.id,
      knowledgeBaseIds: [],
      pinned: true,
    });

    const removed = projects.remove(project.id);
    expect(removed).toEqual({ id: project.id, unbound: 1 });
    expect(conversations.get(conversation.id).projectId).toBeNull();
    expect(() => projects.get(project.id)).toThrow(ApiError);
    expect(createProjectRepository(db).findById(project.id)).toBeNull();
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
});
