import type { Assistant, Conversation, KnowledgeBase, Project, ProjectSummary } from '@wbfm/shared/types';

/** v7.40：侧栏项目分组（项目顺序沿用摘要排序：置顶优先 + 最近活动优先） */
export interface ProjectConversationGroup {
  project: ProjectSummary;
  conversations: Conversation[];
}

export interface ConversationGroups {
  projectGroups: ProjectConversationGroup[];
  ungrouped: Conversation[];
}

/**
 * 按项目归组会话；项目按传入顺序展示（含暂无会话的项目，便于「在该项目下新建对话」）。
 * 归属到「当前不可见项目」（如已归档项目在默认视图被隐藏）的会话不混入未分组。
 */
export function groupConversationsByProject(
  projects: ProjectSummary[],
  conversations: Conversation[],
): ConversationGroups {
  const byProject = new Map<string, Conversation[]>();
  for (const project of projects) byProject.set(project.id, []);
  const ungrouped: Conversation[] = [];
  for (const conversation of conversations) {
    const projectId = conversation.projectId ?? null;
    if (!projectId) {
      ungrouped.push(conversation);
      continue;
    }
    const bucket = byProject.get(projectId);
    if (bucket) bucket.push(conversation);
  }
  return {
    projectGroups: projects.map((project) => ({
      project,
      conversations: byProject.get(project.id) ?? [],
    })),
    ungrouped,
  };
}

/** v7.40：聊天头部上下文条摘要（有效知识库 = 项目 ∪ 当前助手，去重并过滤悬空 ID） */
export interface ProjectContextSummary {
  knowledgeBaseNames: string[];
  defaultAssistantName: string | null;
  hasInstructions: boolean;
  /** v7.42：项目工作目录（仅路径参考；未绑定为 null） */
  workingDirectory: string | null;
}

export function buildProjectContextSummary(input: {
  project: Project | null;
  assistant: Pick<Assistant, 'knowledgeBaseIds'> | null;
  assistants: Array<Pick<Assistant, 'id' | 'name'>>;
  knowledgeBases: Array<Pick<KnowledgeBase, 'id' | 'name'>>;
}): ProjectContextSummary {
  const { project, assistant, assistants, knowledgeBases } = input;
  const ids = [
    ...new Set([...(project?.knowledgeBaseIds ?? []), ...(assistant?.knowledgeBaseIds ?? [])]),
  ];
  const names = ids
    .map((id) => knowledgeBases.find((kb) => kb.id === id)?.name)
    .filter((name): name is string => Boolean(name));
  const defaultAssistant = project?.defaultAssistantId
    ? assistants.find((item) => item.id === project.defaultAssistantId)
    : undefined;
  return {
    knowledgeBaseNames: names,
    defaultAssistantName: defaultAssistant?.name ?? null,
    hasInstructions: Boolean(project?.instructions.trim()),
    workingDirectory: project?.workingDirectory?.trim() || null,
  };
}
