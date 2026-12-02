import { ApiError } from '@wbfm/shared/errors';
import {
  type Citation,
  type ContentPart,
  type Conversation,
  type ConversationFact,
  type Message,
} from '@wbfm/shared/types';
import { type MessageFeedback, type MessageRole, type MessageStatus } from '@wbfm/shared/constants';
import { CONVERSATION_FACT_MAX_ITEMS } from '@wbfm/shared/constants';
import { PET_CHAT_TITLE, type SummaryPayload } from '@wbfm/shared/schemas';
import type { ConversationUpdateInput } from '@wbfm/shared/schemas';
import {
  createAssistantRepository,
  createCharacterCardRepository,
  createConversationFactRepository,
  createConversationRepository,
  createMessageRepository,
  createModelRepository,
  createSettingsRepository,
  createStagePlanRepository,
  createTaskCheckpointRepository,
} from '@wbfm/database';
import type { MessageUsage } from '@wbfm/database';
import type { ServiceDeps } from '../base/deps';
import type { ToolTraceEntry as SharedToolTraceEntry } from '@wbfm/shared';
import { createConversationOverrides } from './overrides/conversation-overrides';

const DEFAULT_TITLE = '新会话';
const TITLE_MAX_LENGTH = 30;

/** 取首条用户消息首行前 30 字符作为会话标题；纯图片消息用图片标题兜底 */
export function deriveTitle(content: string, contentParts?: ContentPart[]): string {
  const firstLine = content.trim().split(/\r?\n/)[0] ?? '';
  if (firstLine) {
    return firstLine.length > TITLE_MAX_LENGTH
      ? `${firstLine.slice(0, TITLE_MAX_LENGTH)}…`
      : firstLine;
  }
  return contentParts?.some((part) => part.type === 'image') ? '图片对话' : DEFAULT_TITLE;
}

export function createConversationService(deps: ServiceDeps) {
  const { db, events } = deps;
  const assistants = createAssistantRepository(db);
  const cards = createCharacterCardRepository(db);
  const conversations = createConversationRepository(db);
  const messages = createMessageRepository(db);
  const stagePlans = createStagePlanRepository(db);
  const conversationFacts = createConversationFactRepository(db);
  const checkpoints = createTaskCheckpointRepository(db);
  const settings = createSettingsRepository(db);
  const models = createModelRepository(db);
  const overridesStore = createConversationOverrides(settings, models);
  const { withOverrides, writeFallbackOverride, validateFallbackOverride, readBudgets } =
    overridesStore;

  /** v2.9：按消息反查会话后写事件；日志失败不影响对话主链路 */
  const recordForMessage = (id: string, type: string, payload: Record<string, unknown>): void => {
    const message = messages.findById(id);
    if (!message) return;
    events?.recordChat(message.conversationId, type, { messageId: id, ...payload });
  };

  const requireConversation = (id: string): Conversation => {
    const conversation = conversations.findById(id);
    if (!conversation) throw ApiError.notFound('会话', id);
    return conversation;
  };

  return {
    create(
      assistantId: string,
      title?: string,
      kind: 'work' | 'pet' = 'work',
    ): Conversation {
      const assistant = assistants.findById(assistantId);
      if (!assistant) throw ApiError.validation(`助手不存在：${assistantId}`);
      // v6.3 M4：私聊同助手幂等复用；不复制工作台阶段计划/模型覆盖
      if (kind === 'pet') {
        const existing = conversations.findPet(assistantId);
        if (existing) return withOverrides(existing);
        return withOverrides(
          conversations.create({ assistantId, title: PET_CHAT_TITLE, kind }),
        );
      }
      // v2.20：助手显式阶段优先；否则取当前角色卡默认阶段；只按空缺复制
      const plan =
        assistant.stagePlan ??
        (assistant.cardId ? cards.findById(assistant.cardId)?.stagePlan ?? null : null);
      return db.transaction(() => {
        const conversation = conversations.create({ assistantId, title, kind });
        if (!plan) return conversation;
        stagePlans.upsert(conversation.id, plan);
        const active =
          plan.activeStep === null ? null : plan.steps[plan.activeStep] ?? null;
        return active?.modelId
          ? conversations.setModelId(conversation.id, active.modelId) ?? conversation
          : conversation;
      })();
    },

    list(assistantId?: string, limit?: number, kind?: 'work' | 'pet'): Conversation[] {
      const fallbacks = overridesStore.readFallbackOverrides();
      return conversations
        .list(assistantId, limit, kind)
        .map((conversation) => withOverrides(conversation, readBudgets(), fallbacks));
    },

    get(id: string): Conversation {
      return withOverrides(requireConversation(id));
    },

    /** v4.18：标题与 token 预算合并更新；v4.19：会话级备用模型覆盖（null=清除） */
    update(id: string, input: ConversationUpdateInput): Conversation {
      requireConversation(id);
      if (input.title !== undefined) conversations.rename(id, input.title);
      if (input.tokenBudget !== undefined) {
        overridesStore.setBudget(id, input.tokenBudget);
      }
      if (input.fallbackModelId !== undefined) {
        validateFallbackOverride(input.fallbackModelId);
        writeFallbackOverride(id, input.fallbackModelId);
      }
      return withOverrides(conversations.findById(id)!);
    },

    tokenBudget(id: string): number | null {
      requireConversation(id);
      return readBudgets()[id] ?? null;
    },

    usedTokens(id: string): number {
      requireConversation(id);
      return messages.sumTokensForConversations([id]);
    },

    rename(id: string, title: string): Conversation {
      requireConversation(id);
      return conversations.rename(id, title)!;
    },

    delete(id: string): void {
      requireConversation(id);
      conversations.delete(id);
      // v2.26 P1：会话删除时清理结构化事实与工作记忆，避免孤儿数据
      conversationFacts.deleteByConversation(id);
      checkpoints.deleteByConversation(id);
      // v4.19：清理会话级备用模型覆盖
      writeFallbackOverride(id, null);
    },

    listMessages(conversationId: string, limit?: number): Message[] {
      requireConversation(conversationId);
      return messages.listByConversation(conversationId, limit);
    },

    /** v0.5 P1-2：消息反馈（仅助手消息）；校验会话归属，不存在返回 404 */
    setMessageFeedback(
      conversationId: string,
      messageId: string,
      feedback: MessageFeedback | null,
    ): Message {
      requireConversation(conversationId);
      const message = messages.findById(messageId);
      if (!message || message.conversationId !== conversationId) {
        throw ApiError.notFound('消息', messageId);
      }
      if (message.role !== 'assistant') {
        throw ApiError.validation('只能对助手回答进行反馈');
      }
      return messages.setFeedback(messageId, feedback)!;
    },

    /** 追加消息；首条用户消息自动生成标题并刷新会话排序时间 */
    appendMessage(input: {
      conversationId: string;
      role: MessageRole;
      content: string;
      status?: MessageStatus;
      citations?: Citation[];
      /** v0.3：多模态片段（仅用户图片消息非空） */
      contentParts?: ContentPart[];
    }): Message {
      const conversation = requireConversation(input.conversationId);
      const saved = messages.add({
        conversationId: input.conversationId,
        role: input.role,
        content: input.content,
        status: input.status ?? 'completed',
        citations: input.citations,
        contentParts: input.contentParts,
      });
      if (input.role === 'user' && conversation.title === DEFAULT_TITLE) {
        conversations.rename(conversation.id, deriveTitle(input.content, input.contentParts));
      }
      conversations.touch(conversation.id, saved.createdAt);
      events?.recordChat(input.conversationId, 'message_started', {
        messageId: saved.id,
        role: saved.role,
        content: saved.content,
        status: saved.status,
        ...(saved.citations.length > 0 ? { citations: saved.citations } : {}),
      }, saved.createdAt);
      return saved;
    },

    completeMessage(
      id: string,
      content: string,
      usage: MessageUsage | null,
      citations?: Citation[],
    ): void {
      messages.complete(id, content, usage, citations);
      recordForMessage(id, 'message_completed', {
        content,
        ...(usage ? { usage } : {}),
        ...(citations?.length ? { citations } : {}),
      });
    },

    markMessageError(id: string, code: string, message: string, modelId?: string | null): void {
      messages.markError(id, code, message);
      // v4.19：补充目标模型 id，供供应商健康度归属；不含正文
      recordForMessage(id, 'message_error', { code, message, ...(modelId ? { modelId } : {}) });
    },

    stopMessage(id: string, content: string): void {
      messages.markStopped(id, content);
      recordForMessage(id, 'message_stopped', { content });
    },

    /** 写回工具调用轨迹 */
    saveMessageToolTrace(id: string, trace: SharedToolTraceEntry[]): void {
      messages.saveToolTrace(id, trace);
      recordForMessage(id, 'tool_trace', { trace });
    },

    /**
     * 重新生成前置处理：删除最后一条用户消息之后的助手消息，
     * 返回该用户消息的文本与多模态片段；没有用户消息时抛校验错误。
     */
    prepareRegenerate(conversationId: string): { content: string; contentParts: ContentPart[] } {
      requireConversation(conversationId);
      messages.deleteAssistantMessagesAfterLastUser(conversationId);
      const last = messages.findLastUserMessage(conversationId);
      if (!last) throw ApiError.validation('没有可重新生成的用户消息');
      return { content: last.content, contentParts: last.contentParts };
    },

    /** 取最近 n 条历史（供对话编排拼上下文） */
    recentMessages(conversationId: string, n: number): Message[] {
      return messages.lastN(conversationId, n);
    },

    /** v0.5：跳过已折叠进摘要的最早 skip 条，取最近 n 条历史（时间正序） */
    recentMessagesAfter(conversationId: string, skip: number, n: number): Message[] {
      return messages.lastNAfter(conversationId, skip, n);
    },

    /** v0.5：写回递归摘要与累计折叠条数 */
    updateSummary(conversationId: string, summary: string, summaryTurns: number): Conversation {
      requireConversation(conversationId);
      const updated = conversations.updateSummary(conversationId, summary, summaryTurns);
      if (!updated) throw ApiError.notFound('会话', conversationId);
      return updated;
    },

    /** 最近一条助手响应的真实 completion tokens（v0.5 token 预算校准；无则 null） */
    lastAssistantUsage(conversationId: string): { completionTokens: number } | null {
      return messages.lastAssistantUsage(conversationId);
    },

    /** v2.26 P1：会话结构化事实（按更新时间倒序，最多 30 条） */
    listFacts(conversationId: string): ConversationFact[] {
      return conversationFacts.listByConversation(conversationId, CONVERSATION_FACT_MAX_ITEMS);
    },

    /** v2.26 P1：摘要器结构化载荷落库（facts/decisions/open_loops 幂等写入） */
    saveSummaryFacts(
      conversationId: string,
      payload: SummaryPayload,
      sourceMessageIds: readonly string[],
    ): void {
      requireConversation(conversationId);
      conversationFacts.upsertPayload(conversationId, payload, sourceMessageIds);
    },
  };
}

export type ConversationService = ReturnType<typeof createConversationService>;
