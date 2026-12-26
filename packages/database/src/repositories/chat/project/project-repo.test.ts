import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  createAssistantRepository,
  createConversationRepository,
  createDatabase,
  createMessageRepository,
  createProjectRepository,
  type DatabaseInstance,
} from '../../../index';
import { applyMigrations } from '../../../migrations/runner';

function makeAssistant(db: DatabaseInstance) {
  return createAssistantRepository(db).create({
    name: 'A',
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
    isBuiltin: true,
    sortOrder: 0,
  });
}

describe('project 仓储与 v7.40 会话查询', () => {
  let db: DatabaseInstance;

  beforeEach(() => {
    db = createDatabase(':memory:');
  });

  it('项目 CRUD、摘要排序、删除只解绑不删会话', () => {
    const assistant = makeAssistant(db);
    const projects = createProjectRepository(db);
    const convos = createConversationRepository(db);
    const p1 = projects.create({ name: '项目一', emoji: '📁', knowledgeBaseIds: ['kb-1'] });
    const p2 = projects.create({ name: '项目二', pinned: true });
    const p3 = projects.create({ name: '已归档', archivedAt: '2026-12-01T00:00:00.000Z' });
    expect(p1.knowledgeBaseIds).toEqual(['kb-1']);
    expect(p1.pinned).toBe(false);

    const c1 = convos.create({ assistantId: assistant.id, projectId: p1.id });
    convos.create({ assistantId: assistant.id, projectId: p1.id, archivedAt: '2026-12-02T00:00:00.000Z' });
    convos.touch(c1.id, '2026-12-03T00:00:00.000Z');
    convos.create({ assistantId: assistant.id, kind: 'pet', projectId: null });

    const list = projects.listWithStats();
    expect(list.map((p) => p.id)).toEqual([p2.id, p1.id]);
    expect(list[1]).toMatchObject({ conversationCount: 1, lastMessageAt: '2026-12-03T00:00:00.000Z' });
    expect(projects.listWithStats({ includeArchived: true }).map((p) => p.id)).toContain(p3.id);

    const updated = projects.update(p1.id, {
      name: '改名',
      pinned: true,
      archivedAt: '2026-12-04T00:00:00.000Z',
      knowledgeBaseIds: [],
    })!;
    expect(updated).toMatchObject({ name: '改名', pinned: true, knowledgeBaseIds: [] });

    // v7.42：工作目录创建 / 更新 / 持久化 / 解绑与摘要透出
    const withDir = projects.update(p1.id, { workingDirectory: '/work/demo' })!;
    expect(withDir.workingDirectory).toBe('/work/demo');
    expect(projects.findById(p1.id)?.workingDirectory).toBe('/work/demo');
    expect(projects
      .listWithStats({ includeArchived: true })
      .find((p) => p.id === p1.id)?.workingDirectory).toBe('/work/demo');
    expect(projects.update(p1.id, { name: '再改名' })?.workingDirectory).toBe('/work/demo');
    expect(projects.update(p1.id, { workingDirectory: null })?.workingDirectory).toBeNull();
    expect(projects.create({ name: '带目录', workingDirectory: '/work/new' }).workingDirectory).toBe(
      '/work/new',
    );
    expect(projects.create({ name: '无目录' }).workingDirectory).toBeNull();

    const result = projects.remove(p1.id);
    expect(result).toEqual({ deleted: true, unbound: 2 });
    expect(projects.findById(p1.id)).toBeNull();
    expect(convos.findById(c1.id)).toMatchObject({ projectId: null, title: '新会话' });
  });

  it('会话按项目 / 未分组 / 标题搜索 / 归档 / 置顶排序 / 分页查询', () => {
    const assistant = makeAssistant(db);
    const projects = createProjectRepository(db);
    const convos = createConversationRepository(db);
    const project = projects.create({ name: 'P' });

    const c1 = convos.create({ assistantId: assistant.id, title: '100%_报告', projectId: project.id });
    const c2 = convos.create({ assistantId: assistant.id, title: '置顶会话', projectId: project.id, pinned: true });
    const c3 = convos.create({ assistantId: assistant.id, title: '未分组 abc' });
    const c4 = convos.create({
      assistantId: assistant.id,
      title: '归档会话',
      projectId: project.id,
      archivedAt: '2026-12-01T00:00:00.000Z',
    });
    convos.touch(c1.id, '2026-12-01T00:00:00.000Z');
    convos.touch(c2.id, '2026-12-02T00:00:00.000Z');

    expect(convos.query({ projectId: project.id }).map((c) => c.id)).toEqual([c2.id, c1.id]);
    expect(convos.query({ projectId: project.id, includeArchived: true }).map((c) => c.id)).toEqual([
      c2.id,
      c1.id,
      c4.id,
    ]);
    expect(convos.query({ projectId: null }).map((c) => c.id)).toEqual([c3.id]);
    expect(convos.query({ projectId: project.id, q: '100%' }).map((c) => c.id)).toEqual([c1.id]);
    expect(convos.query({ q: '%' }).map((c) => c.id)).toEqual([c1.id]);
    expect(convos.query({ projectId: project.id, limit: 1 }).map((c) => c.id)).toEqual([c2.id]);
    expect(convos.query({ projectId: project.id, limit: 1, offset: 1 }).map((c) => c.id)).toEqual([c1.id]);

    expect(convos.setProject(c1.id, null)!.projectId).toBeNull();
    expect(convos.setPinned(c1.id, true)!.pinned).toBe(true);
    expect(convos.setArchivedAt(c1.id, '2026-12-05T00:00:00.000Z')!.archivedAt).toBe(
      '2026-12-05T00:00:00.000Z',
    );
  });

  it('删除项目解绑会话但保留消息；直接删项目行由外键置空', () => {
    const assistant = makeAssistant(db);
    const projects = createProjectRepository(db);
    const convos = createConversationRepository(db);
    const msgs = createMessageRepository(db);
    const p1 = projects.create({ name: 'P1' });
    const p2 = projects.create({ name: 'P2' });
    const c1 = convos.create({ assistantId: assistant.id, projectId: p1.id });
    const c2 = convos.create({ assistantId: assistant.id, projectId: p2.id });
    msgs.add({ conversationId: c1.id, role: 'user', content: '保留消息', status: 'completed' });

    expect(projects.remove(p1.id)).toEqual({ deleted: true, unbound: 1 });
    expect(msgs.listByConversation(c1.id)).toHaveLength(1);
    expect(convos.findById(c1.id)?.projectId).toBeNull();

    db.prepare('DELETE FROM projects WHERE id = ?').run(p2.id);
    expect(convos.findById(c2.id)?.projectId).toBeNull();
  });

  it('旧库 74→75 升级后旧会话经仓储读取为未分组 / 未置顶 / 未归档', () => {
    const raw = new Database(':memory:');
    applyMigrations(raw, 74);
    raw.pragma('foreign_keys = OFF');
    raw
      .prepare(
        `INSERT INTO conversations (id, assistant_id, title, kind, created_at, updated_at)
         VALUES ('old-c', 'a-1', '旧会话', 'work', '2026-01-01 00:00:00', '2026-01-01 00:00:00')`,
      )
      .run();
    raw.pragma('foreign_keys = ON');
    expect(applyMigrations(raw, 75).applied).toEqual([75]);
    expect(createConversationRepository(raw).findById('old-c')).toMatchObject({
      title: '旧会话',
      projectId: null,
      pinned: false,
      archivedAt: null,
    });
    raw.close();
  });

  it('批量归入历史会话：仅未分组未归档工作会话，可按助手过滤，不覆盖已归属/私聊', () => {
    const a1 = makeAssistant(db);
    const a2 = makeAssistant(db);
    const projects = createProjectRepository(db);
    const convos = createConversationRepository(db);
    const target = projects.create({ name: '目标' });
    const other = projects.create({ name: '其他' });

    const u1 = convos.create({ assistantId: a1.id, title: '未分组 A1' });
    const u2 = convos.create({ assistantId: a2.id, title: '未分组 A2' });
    const archived = convos.create({
      assistantId: a1.id,
      title: '已归档',
      archivedAt: '2026-12-01T00:00:00.000Z',
    });
    const pet = convos.create({ assistantId: a1.id, title: '私聊', kind: 'pet' });
    const assigned = convos.create({ assistantId: a1.id, title: '已归属', projectId: other.id });

    const counts = convos.countUngroupedWorkByAssistant();
    expect(counts).toEqual(
      expect.arrayContaining([
        { assistantId: a1.id, count: 1 },
        { assistantId: a2.id, count: 1 },
      ]),
    );
    expect(counts.some((row) => row.assistantId === a1.id && row.count !== 1)).toBe(false);

    expect(convos.assignUngroupedToProject(target.id, a1.id)).toBe(1);
    expect(convos.findById(u1.id)?.projectId).toBe(target.id);
    expect(convos.findById(u2.id)?.projectId).toBeNull();
    expect(convos.findById(archived.id)?.projectId).toBeNull();
    expect(convos.findById(pet.id)?.projectId).toBeNull();
    expect(convos.findById(assigned.id)?.projectId).toBe(other.id);

    expect(convos.assignUngroupedToProject(target.id)).toBe(1);
    expect(convos.findById(u2.id)?.projectId).toBe(target.id);
    expect(convos.findById(archived.id)?.projectId).toBeNull();
    expect(convos.findById(pet.id)?.projectId).toBeNull();
    expect(convos.findById(assigned.id)?.projectId).toBe(other.id);
    expect(convos.countUngroupedWorkByAssistant()).toEqual([]);
  });
});
