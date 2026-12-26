import { ApiError } from '@wbfm/shared/errors';
import type { Project, ProjectSummary } from '@wbfm/shared/types';
import type { ProjectCreateInput, ProjectUpdateInput } from '@wbfm/shared/schemas';
import {
  createAssistantRepository,
  createConversationRepository,
  createKnowledgeRepository,
  createProjectRepository,
} from '@wbfm/database';
import type { ServiceDeps } from '../../base/deps';

export function createProjectService({ db }: ServiceDeps) {
  const projects = createProjectRepository(db);
  const assistants = createAssistantRepository(db);
  const knowledgeBases = createKnowledgeRepository(db);
  const conversations = createConversationRepository(db);

  const requireProject = (id: string): Project => {
    const project = projects.findById(id);
    if (!project) throw ApiError.notFound('项目', id);
    return project;
  };

  const validateDefaultAssistant = (assistantId: string | null | undefined): void => {
    if (assistantId && !assistants.findById(assistantId)) {
      throw ApiError.validation(`默认助手不存在：${assistantId}`);
    }
  };

  /** v7.40：绑定已有知识库——去重并过滤已删除库，不因知识库被删阻塞项目读写 */
  const filterKnowledgeIds = (ids: readonly string[]): string[] =>
    [...new Set(ids)].filter((id) => Boolean(knowledgeBases.findById(id)));

  return {
    list(options: { includeArchived?: boolean } = {}): ProjectSummary[] {
      return projects.listWithStats(options);
    },

    get(id: string): Project {
      return requireProject(id);
    },

    create(input: ProjectCreateInput): Project {
      validateDefaultAssistant(input.defaultAssistantId);
      return projects.create({
        name: input.name.trim(),
        emoji: input.emoji ?? null,
        color: input.color ?? null,
        description: input.description ?? '',
        instructions: input.instructions ?? '',
        defaultAssistantId: input.defaultAssistantId ?? null,
        knowledgeBaseIds: filterKnowledgeIds(input.knowledgeBaseIds ?? []),
        pinned: input.pinned ?? false,
        archivedAt: input.archivedAt ?? null,
      });
    },

    update(id: string, input: ProjectUpdateInput): Project {
      requireProject(id);
      if (input.defaultAssistantId !== undefined) validateDefaultAssistant(input.defaultAssistantId);
      const updated = projects.update(id, {
        ...input,
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.knowledgeBaseIds !== undefined
          ? { knowledgeBaseIds: filterKnowledgeIds(input.knowledgeBaseIds) }
          : {}),
      });
      if (!updated) throw ApiError.notFound('项目', id);
      return updated;
    },

    /** 删除项目：只解绑会话到未分组，不删除会话 / 消息 */
    remove(id: string): { id: string; unbound: number } {
      requireProject(id);
      const result = projects.remove(id);
      if (!result.deleted) throw ApiError.notFound('项目', id);
      return { id, unbound: result.unbound };
    },

    /** v7.41：未分组工作会话候选统计（显式批量归入项目前的确认信息） */
    historyCandidates(
      id: string,
    ): { total: number; byAssistant: Array<{ assistantId: string; count: number }> } {
      requireProject(id);
      const byAssistant = conversations.countUngroupedWorkByAssistant();
      return { total: byAssistant.reduce((sum, row) => sum + row.count, 0), byAssistant };
    },

    /** v7.41：批量归入历史会话（仅未分组、未归档工作会话；不覆盖已归属；不触碰私聊） */
    assignHistory(
      id: string,
      input: { assistantId?: string | null },
    ): { projectId: string; moved: number } {
      requireProject(id);
      if (input.assistantId && !assistants.findById(input.assistantId)) {
        throw ApiError.validation(`助手不存在：${input.assistantId}`);
      }
      const moved = conversations.assignUngroupedToProject(id, input.assistantId ?? null);
      return { projectId: id, moved };
    },
  };
}

export type ProjectService = ReturnType<typeof createProjectService>;
