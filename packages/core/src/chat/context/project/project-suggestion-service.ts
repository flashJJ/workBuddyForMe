import type { ChatMessage } from '@wbfm/ai';
import { ApiError } from '@wbfm/shared/errors';
import type { ProjectBatchSuggestionResult, ProjectSuggestion } from '@wbfm/shared/types';
import {
  createAssistantRepository,
  createConversationRepository,
  createMessageRepository,
  createProjectRepository,
} from '@wbfm/database';
import type { ServiceDeps } from '../../../services/base/deps';
import { resolveChatTarget } from '../model-resolver';
import {
  buildProjectSuggestionPrompt,
  collectProjectSuggestionInput,
  parseProjectSuggestion,
} from './project-suggestion';
import {
  buildProjectBatchSuggestionPrompt,
  collectProjectBatchSuggestionInput,
  parseProjectBatchSuggestion,
  PROJECT_BATCH_SUGGESTION_MAX_CONVERSATIONS,
} from './project-batch-suggestion';

const MODEL_TIMEOUT_MS = 10_000;
const MAX_OUTPUT_TOKENS = 256;
const BATCH_MODEL_TIMEOUT_MS = 15_000;
const BATCH_MAX_OUTPUT_TOKENS = 1024;
const RECENT_MESSAGE_SCAN = 20;

function unavailable(): ApiError {
  return new ApiError(
    'SERVICE_UNAVAILABLE',
    'AI 归类建议暂不可用，请检查模型配置后重试',
    { code: 'PROJECT_SUGGESTION_UNAVAILABLE' },
  );
}

function notEligible(): ApiError {
  return ApiError.validation('仅未归档的未分组工作会话可获取 AI 归类建议', {
    code: 'PROJECT_SUGGESTION_NOT_ELIGIBLE',
  });
}

async function collectModelText(
  target: ReturnType<typeof resolveChatTarget>,
  messages: ChatMessage[],
  signal?: AbortSignal,
  options: { timeoutMs?: number; maxTokens?: number } = {},
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? MODEL_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    let raw = '';
    const stream = target.provider.chatStream({
      model: target.model.modelId,
      messages,
      temperature: 0,
      maxTokens: options.maxTokens ?? MAX_OUTPUT_TOKENS,
      signal: controller.signal,
    });
    for await (const chunk of stream) raw += chunk.delta;
    return raw;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/**
 * v7.43：项目智能归类只读建议服务。
 * 仅未归档、未分组工作会话可调用；只读消息 / 项目并调用当前会话模型，不写库、不建项目、不改归属。
 */
export function createProjectSuggestionService(deps: ServiceDeps) {
  return {
    async suggestForConversation(
      conversationId: string,
      options: { signal?: AbortSignal } = {},
    ): Promise<ProjectSuggestion> {
      const conversation = createConversationRepository(deps.db).findById(conversationId);
      if (!conversation) throw ApiError.notFound('会话', conversationId);
      const kind = conversation.kind ?? 'work';
      if (kind !== 'work' || conversation.archivedAt || conversation.projectId) {
        throw notEligible();
      }
      const messages = createMessageRepository(deps.db).lastN(
        conversationId,
        RECENT_MESSAGE_SCAN,
      );
      const projects = createProjectRepository(deps.db)
        .listWithStats({ includeArchived: false })
        .map((project) => ({
          id: project.id,
          name: project.name,
          description: project.description,
          archivedAt: project.archivedAt,
        }));
      const { input, insufficient } = collectProjectSuggestionInput({
        conversation,
        messages,
        projects,
      });
      if (insufficient) {
        return { decision: 'none', confidence: 0, reason: '会话内容不足，无法给出可靠建议' };
      }
      let target: ReturnType<typeof resolveChatTarget>;
      try {
        const assistant = createAssistantRepository(deps.db).findById(conversation.assistantId);
        if (!assistant) throw new Error('assistant missing');
        target = resolveChatTarget(deps, assistant, conversation.modelId ?? null);
      } catch {
        throw unavailable();
      }
      let raw: string;
      try {
        raw = await collectModelText(
          target,
          buildProjectSuggestionPrompt(input),
          options.signal,
        );
      } catch {
        throw unavailable();
      }
      const suggestion = parseProjectSuggestion(raw, input.projects);
      if (!suggestion) throw unavailable();
      return suggestion;
    },

    /**
     * v7.47：未分组工作会话批量只读建议。最多取 8 条最近未归档未分组工作会话，
     * 单次调用模型；不写库、不建项目、不改归属、无批量写入。
     */
    async suggestForUngroupedConversations(
      options: { signal?: AbortSignal } = {},
    ): Promise<ProjectBatchSuggestionResult> {
      const conversations = createConversationRepository(deps.db).query({
        kind: 'work',
        projectId: null,
        limit: PROJECT_BATCH_SUGGESTION_MAX_CONVERSATIONS,
      });
      if (conversations.length === 0) return { items: [] };
      const messageRepo = createMessageRepository(deps.db);
      const projects = createProjectRepository(deps.db)
        .listWithStats({ includeArchived: false })
        .map((project) => ({
          id: project.id,
          name: project.name,
          description: project.description,
          archivedAt: project.archivedAt,
        }));
      const entries = conversations.map((conversation) => ({
        conversation,
        messages: messageRepo.lastN(conversation.id, RECENT_MESSAGE_SCAN),
      }));
      const { input, eligibleIds, insufficientIds } = collectProjectBatchSuggestionInput({
        conversations: entries,
        projects,
      });
      const byId = new Map<string, ProjectSuggestion>();
      for (const id of insufficientIds) {
        byId.set(id, { decision: 'none', confidence: 0, reason: '会话内容不足，无法给出可靠建议' });
      }
      if (eligibleIds.length > 0) {
        const anchor = conversations.find((conversation) => eligibleIds.includes(conversation.id))!;
        let target: ReturnType<typeof resolveChatTarget>;
        try {
          const assistant = createAssistantRepository(deps.db).findById(anchor.assistantId);
          if (!assistant) throw new Error('assistant missing');
          target = resolveChatTarget(deps, assistant, anchor.modelId ?? null);
        } catch {
          throw unavailable();
        }
        let raw: string;
        try {
          raw = await collectModelText(
            target,
            buildProjectBatchSuggestionPrompt(input),
            options.signal,
            { timeoutMs: BATCH_MODEL_TIMEOUT_MS, maxTokens: BATCH_MAX_OUTPUT_TOKENS },
          );
        } catch {
          throw unavailable();
        }
        const parsed = parseProjectBatchSuggestion(raw, input.projects, eligibleIds);
        if (!parsed) throw unavailable();
        for (const id of eligibleIds) {
          byId.set(
            id,
            parsed.get(id) ?? { decision: 'none', confidence: 0, reason: '模型未返回有效建议' },
          );
        }
      }
      return {
        items: conversations.map((conversation) => ({
          conversationId: conversation.id,
          title: conversation.title ?? '',
          suggestion:
            byId.get(conversation.id) ?? {
              decision: 'none',
              confidence: 0,
              reason: '模型未返回有效建议',
            },
        })),
      };
    },
  };
}

export type ProjectSuggestionService = ReturnType<typeof createProjectSuggestionService>;
