import { describe, expect, it } from 'vitest';
import type { Conversation, ProjectSummary } from '@wbfm/shared/types';
import { buildProjectContextSummary, groupConversationsByProject } from '../grouping';

const project = (id: string, over: Partial<ProjectSummary> = {}): ProjectSummary => ({
  id,
  name: id,
  emoji: null,
  color: null,
  description: '',
  instructions: '',
  defaultAssistantId: null,
  knowledgeBaseIds: [],
  workingDirectory: null,
  pinned: false,
  archivedAt: null,
  conversationCount: 0,
  lastMessageAt: null,
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-01T00:00:00.000Z',
  ...over,
});

const conv = (id: string, projectId?: string | null): Conversation => ({
  id,
  assistantId: 'a1',
  title: id,
  lastMessageAt: null,
  summary: null,
  summaryTurns: 0,
  modelId: null,
  projectId,
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-01T00:00:00.000Z',
});

describe('groupConversationsByProject', () => {
  it('按项目顺序归组并保留项目内顺序，未分组只含 projectId 为空', () => {
    const projects = [project('p1'), project('p2')];
    const conversations = [conv('c1', 'p2'), conv('c2', null), conv('c3', 'p1'), conv('c4')];
    const groups = groupConversationsByProject(projects, conversations);
    expect(groups.projectGroups.map((g) => g.project.id)).toEqual(['p1', 'p2']);
    expect(groups.projectGroups[0]!.conversations.map((c) => c.id)).toEqual(['c3']);
    expect(groups.projectGroups[1]!.conversations.map((c) => c.id)).toEqual(['c1']);
    expect(groups.ungrouped.map((c) => c.id)).toEqual(['c2', 'c4']);
  });

  it('保留暂无会话的项目；不可见项目的会话不混入未分组', () => {
    const groups = groupConversationsByProject([project('p1')], [conv('c1', 'p1'), conv('c2', 'hidden')]);
    expect(groups.projectGroups[0]!.conversations.map((c) => c.id)).toEqual(['c1']);
    expect(groups.ungrouped).toEqual([]);
  });
});

describe('buildProjectContextSummary', () => {
  it('有效知识库 = 项目 ∪ 助手（去重、项目在前、过滤悬空）并标记来源', () => {
    const summary = buildProjectContextSummary({
      project: {
        ...project('p1'),
        knowledgeBaseIds: ['kb1', 'kb-gone', 'kb2'],
        defaultAssistantId: 'a2',
        instructions: '  只用项目内资料  ',
        workingDirectory: '  /work/demo  ',
      },
      assistant: { knowledgeBaseIds: ['kb2', 'kb3'] },
      assistants: [{ id: 'a1', name: '通用助手' }, { id: 'a2', name: '写作助手' }],
      knowledgeBases: [{ id: 'kb1', name: '产品库' }, { id: 'kb2', name: '合同库' }, { id: 'kb3', name: '助手库' }],
    });
    expect(summary).toEqual({
      knowledgeBaseNames: ['产品库', '合同库', '助手库'],
      knowledgeBases: [
        { id: 'kb1', name: '产品库', source: 'project' },
        { id: 'kb2', name: '合同库', source: 'project' },
        { id: 'kb3', name: '助手库', source: 'assistant' },
      ],
      projectKnowledgeBaseIds: ['kb1', 'kb2'],
      defaultAssistantName: '写作助手',
      hasInstructions: true,
      workingDirectory: '/work/demo',
    });
  });

  it('未分组（无项目）只展示助手知识库且无默认助手/指令/工作目录标记', () => {
    const summary = buildProjectContextSummary({
      project: null,
      assistant: { knowledgeBaseIds: ['kb3'] },
      assistants: [{ id: 'a1', name: '通用助手' }],
      knowledgeBases: [{ id: 'kb3', name: '助手库' }],
    });
    expect(summary).toEqual({
      knowledgeBaseNames: ['助手库'],
      knowledgeBases: [{ id: 'kb3', name: '助手库', source: 'assistant' }],
      projectKnowledgeBaseIds: [],
      defaultAssistantName: null,
      hasInstructions: false,
      workingDirectory: null,
    });
  });

  it('v7.52 全局默认：助手空数组默认继承全局默认，项目仍优先，缺失库过滤，来源区分', () => {
    const summary = buildProjectContextSummary({
      project: { ...project('p1'), knowledgeBaseIds: ['kb1', 'kb-gone'] },
      assistant: { knowledgeBaseIds: [] },
      assistants: [{ id: 'a1', name: '通用助手' }],
      knowledgeBases: [
        { id: 'kb1', name: '产品库' },
        { id: 'kb-g', name: '全局库' },
      ],
      globalDefaultKnowledgeBaseIds: ['kb-g', 'kb-gone2'],
    });
    expect(summary.knowledgeBaseNames).toEqual(['产品库', '全局库']);
    expect(summary.knowledgeBases).toEqual([
      { id: 'kb1', name: '产品库', source: 'project' },
      { id: 'kb-g', name: '全局库', source: 'global' },
    ]);
    expect(summary.projectKnowledgeBaseIds).toEqual(['kb1']);
  });

  it('默认助手已删除时回退为空且空指令/空目录不算已设', () => {
    const summary = buildProjectContextSummary({
      project: {
        ...project('p1'),
        defaultAssistantId: 'ghost',
        instructions: '   ',
        workingDirectory: '   ',
      },
      assistant: null,
      assistants: [{ id: 'a1', name: '通用助手' }],
      knowledgeBases: [],
    });
    expect(summary.defaultAssistantName).toBeNull();
    expect(summary.hasInstructions).toBe(false);
    expect(summary.workingDirectory).toBeNull();
  });
});
