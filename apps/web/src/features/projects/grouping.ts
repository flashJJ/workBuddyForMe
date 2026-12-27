import {
  resolveEffectiveChatContext,
  type KnowledgeBaseSource,
} from '@wbfm/shared/chat-context';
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

/** v7.52：有效知识库条目（含来源：全局默认 / 助手 / 项目） */
export interface ProjectContextKnowledgeBase {
  id: string;
  name: string;
  source: KnowledgeBaseSource;
}

/** v7.40：聊天头部上下文条摘要（v7.52 起有效知识库委托 shared 唯一解析） */
export interface ProjectContextSummary {
  knowledgeBaseNames: string[];
  /** v7.52：有效知识库（含来源标记，已过滤缺失库） */
  knowledgeBases: ProjectContextKnowledgeBase[];
  /** v7.52：项目自身显式绑定（原始，去重并过滤缺失） */
  projectKnowledgeBaseIds: string[];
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
  /** v7.52：全局默认知识库（settings KV） */
  globalDefaultKnowledgeBaseIds?: readonly string[];
}): ProjectContextSummary {
  const { project, assistant, assistants, knowledgeBases } = input;
  const existing = new Set(knowledgeBases.map((kb) => kb.id));
  const resolved = resolveEffectiveChatContext({
    conversationKind: 'work',
    assistant: assistant ?? { knowledgeBaseIds: [] },
    project,
    globalDefaultKnowledgeBaseIds: input.globalDefaultKnowledgeBaseIds ?? [],
    existingKnowledgeBaseIds: existing,
  });
  const namesById = new Map(knowledgeBases.map((kb) => [kb.id, kb.name]));
  const effective = resolved.knowledgeBaseIds
    .map((id) => ({ id, name: namesById.get(id), source: resolved.knowledgeBaseSources[id] }))
    .filter((item): item is ProjectContextKnowledgeBase => Boolean(item.name && item.source));
  const projectKnowledgeBaseIds = project
    ? [...new Set(project.knowledgeBaseIds)].filter((id) => existing.has(id))
    : [];
  const defaultAssistant = project?.defaultAssistantId
    ? assistants.find((item) => item.id === project.defaultAssistantId)
    : undefined;
  return {
    knowledgeBaseNames: effective.map((item) => item.name),
    knowledgeBases: effective,
    projectKnowledgeBaseIds,
    defaultAssistantName: defaultAssistant?.name ?? null,
    hasInstructions: Boolean(project?.instructions.trim()),
    workingDirectory: project?.workingDirectory?.trim() || null,
  };
}
