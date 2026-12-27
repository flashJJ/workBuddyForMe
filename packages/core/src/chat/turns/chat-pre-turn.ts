import type { Assistant } from '@wbfm/shared/types';
import type { ServiceDeps } from '../../services/base/deps';
import type { createAttachmentService } from '../../services/assistant/attachment-service';
import type { createConversationService } from '../../services/assistant/conversation-service';
import type { createTaskControlRouter } from '../../task-control';
import type { OrchestratorEvent, StreamChatInput } from '../base/types';
import {
  resolveChatTarget,
  resolveForcedFallbackTarget,
  type ResolvedChatTarget,
} from '../context/model-resolver';
import { prepareUserTurn } from '../context/turn-preparation';
import {
  applyProjectKnowledgeBases,
  resolveConversationChatContext,
  type ResolvedProjectContext,
} from '../context/project';
import { toPetChatAssistant } from '../context/pet';
import { normalizeFailure } from '../orchestrator/orchestrator-helpers';
import { checkConversationBudget } from '../orchestrator/budget';
import { tryPreTurnShortcuts } from '../orchestrator/pre-turn-shortcuts';

export interface PrepareChatTurnArgs {
  deps: ServiceDeps;
  input: StreamChatInput;
  assistant: Assistant;
  conversations: ReturnType<typeof createConversationService>;
  attachments: ReturnType<typeof createAttachmentService>;
  taskControl: ReturnType<typeof createTaskControlRouter> | null;
}

export interface PreparedChatTurn {
  target: ResolvedChatTarget;
  conversationId: string;
  userContent: string;
  projectContext: ResolvedProjectContext | null;
  effectiveAssistant: Assistant;
  assistantMessageId: string;
}

/**
 * v7.48：对话开流前准备（从 chat-orchestrator 外迁，行为保持不变）。
 * 依次处理目标/会话解析、用户消息、项目知识库、助手流式消息、预算检查与零模型短路；
 * 遇到错误 / 预算拦截 / 短路时 yield 对应事件并返回 null。
 */
export async function* prepareChatTurn(
  args: PrepareChatTurnArgs,
): AsyncGenerator<OrchestratorEvent, PreparedChatTurn | null> {
  const { deps, input, assistant, conversations, attachments, taskControl } = args;

  // 开流前准备：先确定会话（读取会话级模型覆盖），再解析模型与校验附件
  let target: ResolvedChatTarget;
  let conversationId: string;
  let userContent: string;
  let projectContext: ResolvedProjectContext | null = null;
  let effectiveAssistant = assistant;
  try {
    const existing = input.conversationId ? conversations.get(input.conversationId) : null;
    // 新建会话先按助手/系统默认校验，避免无模型时留下空会话
    target = resolveChatTarget(deps, assistant, existing?.modelId ?? null);
    if (input.forceFallback) {
      target = resolveForcedFallbackTarget(deps, assistant, target.model, existing?.id ?? null);
    }
    conversationId =
      existing?.id ??
      conversations.create(assistant.id, undefined, 'work', input.projectId ?? null).id;
    if (!existing) target = resolveChatTarget(deps, assistant, conversations.get(conversationId).modelId);
    ({ userContent } = prepareUserTurn({ conversationId, input, target, conversations, attachments }));
    // v7.52：会话解析后立即解析有效语境并在意图/检索前投影（私聊窄语境；工作会话纳入全局默认与项目并集）
    const conversation = conversations.get(conversationId);
    projectContext = resolveConversationChatContext(deps, conversation, assistant);
    effectiveAssistant =
      conversation.kind === 'pet' || conversation.kind === 'ops'
        ? toPetChatAssistant(assistant)
        : applyProjectKnowledgeBases(assistant, projectContext);
  } catch (error) {
    yield { event: 'error', data: normalizeFailure(error) };
    return null;
  }

  const assistantMessage = conversations.appendMessage({
    conversationId,
    role: 'assistant',
    content: '',
    status: 'streaming',
  });
  yield { event: 'meta', data: { messageId: assistantMessage.id, conversationId } };

  // v4.18：会话 token 预算（80% 提示，100% 拦截；不计本轮尚未产生的用量）
  const budget = checkConversationBudget(conversations, conversationId);
  if (budget.exceeded) {
    conversations.markMessageError(assistantMessage.id, budget.exceeded.code, budget.exceeded.message);
    yield { event: 'error', data: budget.exceeded };
    return null;
  }
  if (budget.warning) yield { event: 'budget_warning', data: budget.warning };

  // v1.7 M5 + v7.37：零模型调用短路（提醒 → 任务控制意图：暂停/继续/取消/改要求/查进度）
  const shortcutEvents = await tryPreTurnShortcuts({
    deps, db: deps.db, taskControl, assistantId: input.assistantId, conversationId,
    assistantMessageId: assistantMessage.id, userContent,
  });
  if (shortcutEvents) {
    for (const event of shortcutEvents) yield event;
    return null;
  }

  return {
    target,
    conversationId,
    userContent,
    projectContext,
    effectiveAssistant,
    assistantMessageId: assistantMessage.id,
  };
}
