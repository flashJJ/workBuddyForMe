import { describe, expect, it } from 'vitest';
import {
  SESSION_CONTEXT_KINDS,
  SESSION_CONTEXT_MATRIX,
  SESSION_KNOWLEDGE_CONTRACTS,
  SESSION_MEMORY_CONTRACTS,
  SESSION_MODEL_CONTRACTS,
  SESSION_PROJECT_CONTEXT_CONTRACTS,
  SESSION_SKILL_CONTRACTS,
  SESSION_TOOL_CONTRACTS,
  SESSION_WORKSPACE_CONTRACTS,
} from './index';

describe('v7.54 会话语境矩阵（冻结契约）', () => {
  it('覆盖五类会话且矩阵键与取值域稳定', () => {
    expect([...SESSION_CONTEXT_KINDS]).toEqual(['work', 'pet', 'task', 'meeting', 'collab']);
    expect(Object.keys(SESSION_CONTEXT_MATRIX).sort()).toEqual([...SESSION_CONTEXT_KINDS].sort());
    for (const kind of SESSION_CONTEXT_KINDS) {
      const entry = SESSION_CONTEXT_MATRIX[kind];
      expect(SESSION_KNOWLEDGE_CONTRACTS).toContain(entry.knowledge);
      expect(SESSION_PROJECT_CONTEXT_CONTRACTS).toContain(entry.projectContext);
      expect(SESSION_MEMORY_CONTRACTS).toContain(entry.memory);
      expect(SESSION_SKILL_CONTRACTS).toContain(entry.skills);
      expect(SESSION_TOOL_CONTRACTS).toContain(entry.tools);
      expect(SESSION_MODEL_CONTRACTS).toContain(entry.model);
      expect(SESSION_WORKSPACE_CONTRACTS).toContain(entry.workspace);
    }
  });

  it('work：工作并集 + 项目约定背景 + 有效能力/技能 + 会话模型覆盖 + 仅路径参考', () => {
    expect(SESSION_CONTEXT_MATRIX.work).toEqual({
      knowledge: 'union',
      projectContext: 'inject-background',
      memory: 'assistant-flag',
      skills: 'effective-scope',
      tools: 'effective-capability',
      model: 'conversation-override',
      workspace: 'reference-only',
    });
  });

  it('pet：窄语境无知识库/记忆/项目/技能，仅宠物工具', () => {
    expect(SESSION_CONTEXT_MATRIX.pet).toEqual({
      knowledge: 'none',
      projectContext: 'none',
      memory: 'none',
      skills: 'none',
      tools: 'pet-only',
      model: 'conversation-override',
      workspace: 'none',
    });
  });

  it('task：继承工作并集与项目约定，能力冻结，工作目录仅显式提供', () => {
    expect(SESSION_CONTEXT_MATRIX.task).toEqual({
      knowledge: 'union',
      projectContext: 'inject-background',
      memory: 'assistant-flag',
      skills: 'effective-scope',
      tools: 'frozen-effective-capability',
      model: 'conversation-override',
      workspace: 'explicit-only',
    });
  });

  it('meeting：仅会议授权单库与会话工具，忽略助手/项目约定与会话覆盖', () => {
    expect(SESSION_CONTEXT_MATRIX.meeting).toEqual({
      knowledge: 'meeting-grant',
      projectContext: 'none',
      memory: 'none',
      skills: 'none',
      tools: 'meeting-session',
      model: 'meeting-override',
      workspace: 'none',
    });
  });

  it('collab：节点覆盖否则并集、父快照子集、技能仅工具并入、角色模型覆盖', () => {
    expect(SESSION_CONTEXT_MATRIX.collab).toEqual({
      knowledge: 'node-override-or-union',
      projectContext: 'inject-background',
      memory: 'assistant-flag',
      skills: 'effective-tools-only',
      tools: 'parent-subset',
      model: 'role-override',
      workspace: 'none',
    });
  });

  it('矩阵冻结只读（运行时不可改写）', () => {
    expect(Object.isFrozen(SESSION_CONTEXT_MATRIX)).toBe(true);
    expect(Object.isFrozen(SESSION_CONTEXT_MATRIX.task)).toBe(true);
  });
});
