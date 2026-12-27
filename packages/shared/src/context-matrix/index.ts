/**
 * v7.54：会话类型 × 语境/能力契约矩阵唯一权威定义（shared：运行时展示与测试共用）。
 *
 * 五类会话各自的口径写死在这里，不再靠分散注释推断：
 * - work（项目/未分组）、pet（桌宠私聊）、task（桌面任务）、meeting（会议）、collab（协作/工作流节点）；
 * - knowledge：union = 全局默认 ∪ 助手 ∪ 项目（v7.52 单一解析）；meeting-grant 仅会议授权；
 *   node-override-or-union = 节点显式覆盖优先，否则继承工作并集，子任务再收敛单库；
 * - tools：effective-capability 消费 v7.53 有效能力视图；task 启动时冻结（frozen-effective-capability）；
 *   collab 为父快照子集（parent-subset）；pet 仅宠物工具；meeting 仅会议会话工具；
 * - model：conversation-override = 会话覆盖 → 助手 → 系统默认 → 首个可用对话模型；
 *   role-override = 节点角色覆盖 → 助手角色覆盖 → 助手通用 → 系统默认；meeting-override = 会议覆盖 → 系统默认；
 * - workspace：reference-only 仅路径参考不授权；explicit-only 仅任务表单显式 workspacePath 走 resolveWorkspacePath。
 */
export const SESSION_CONTEXT_KINDS = ['work', 'pet', 'task', 'meeting', 'collab'] as const;
export type SessionContextKind = (typeof SESSION_CONTEXT_KINDS)[number];

export const SESSION_KNOWLEDGE_CONTRACTS = [
  'union',
  'none',
  'meeting-grant',
  'node-override-or-union',
] as const;
export type SessionKnowledgeContract = (typeof SESSION_KNOWLEDGE_CONTRACTS)[number];

export const SESSION_PROJECT_CONTEXT_CONTRACTS = ['inject-background', 'none'] as const;
export type SessionProjectContextContract = (typeof SESSION_PROJECT_CONTEXT_CONTRACTS)[number];

export const SESSION_MEMORY_CONTRACTS = ['assistant-flag', 'none'] as const;
export type SessionMemoryContract = (typeof SESSION_MEMORY_CONTRACTS)[number];

export const SESSION_SKILL_CONTRACTS = ['effective-scope', 'effective-tools-only', 'none'] as const;
export type SessionSkillContract = (typeof SESSION_SKILL_CONTRACTS)[number];

export const SESSION_TOOL_CONTRACTS = [
  'effective-capability',
  'pet-only',
  'frozen-effective-capability',
  'parent-subset',
  'meeting-session',
] as const;
export type SessionToolContract = (typeof SESSION_TOOL_CONTRACTS)[number];

export const SESSION_MODEL_CONTRACTS = [
  'conversation-override',
  'role-override',
  'meeting-override',
] as const;
export type SessionModelContract = (typeof SESSION_MODEL_CONTRACTS)[number];

export const SESSION_WORKSPACE_CONTRACTS = ['reference-only', 'explicit-only', 'none'] as const;
export type SessionWorkspaceContract = (typeof SESSION_WORKSPACE_CONTRACTS)[number];

export interface SessionContextMatrixEntry {
  knowledge: SessionKnowledgeContract;
  projectContext: SessionProjectContextContract;
  memory: SessionMemoryContract;
  skills: SessionSkillContract;
  tools: SessionToolContract;
  model: SessionModelContract;
  workspace: SessionWorkspaceContract;
}

/** 五类会话的语境/能力契约（冻结；变更需同步 spec、测试与迁移说明） */
export const SESSION_CONTEXT_MATRIX: Readonly<
  Record<SessionContextKind, Readonly<SessionContextMatrixEntry>>
> = Object.freeze({
  work: Object.freeze({
    knowledge: 'union',
    projectContext: 'inject-background',
    memory: 'assistant-flag',
    skills: 'effective-scope',
    tools: 'effective-capability',
    model: 'conversation-override',
    workspace: 'reference-only',
  }),
  pet: Object.freeze({
    knowledge: 'none',
    projectContext: 'none',
    memory: 'none',
    skills: 'none',
    tools: 'pet-only',
    model: 'conversation-override',
    workspace: 'none',
  }),
  task: Object.freeze({
    knowledge: 'union',
    projectContext: 'inject-background',
    memory: 'assistant-flag',
    skills: 'effective-scope',
    tools: 'frozen-effective-capability',
    model: 'conversation-override',
    workspace: 'explicit-only',
  }),
  meeting: Object.freeze({
    knowledge: 'meeting-grant',
    projectContext: 'none',
    memory: 'none',
    skills: 'none',
    tools: 'meeting-session',
    model: 'meeting-override',
    workspace: 'none',
  }),
  collab: Object.freeze({
    knowledge: 'node-override-or-union',
    projectContext: 'inject-background',
    memory: 'assistant-flag',
    skills: 'effective-tools-only',
    tools: 'parent-subset',
    model: 'role-override',
    workspace: 'none',
  }),
});
