/** 会话消息读写动作（从 conversation-service.ts 外提，守 260 行预警） */
import { ApiError } from '@wbfm/shared/errors';
import type { Citation, ContentPart, Conversation, ConversationFact, Message } from '@wbfm/shared/types';
import { CONVERSATION_FACT_MAX_ITEMS, type MessageFeedback } from '@wbfm/shared/constants';
import type { SummaryPayload } from '@wbfm/shared/schemas';
import type {
  createConversationFactRepository,
  createConversationRepository,
  createMessageRepository,
  MessageUsage,
} from '@wbfm/database';
import type { ToolTraceEntry as SharedToolTraceEntry } from '@wbfm/shared';

export function createConversationMessageActions(params: {
  messages: ReturnType<typeof createMessageRepository>;
  conversations: ReturnType<typeof createConversationRepository>;
  conversationFacts: ReturnType<typeof createConversationFactRepository>;
  requireConversation: (id: string) => Conversation;
  recordForMessage: (id: string, type: string, payload: Record<string, unknown>) => void;
}) {
  const { messages, conversations, conversationFacts, requireConversation, recordForMessage } = params;
  return {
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

    stopMessage(id: string, content: string, usage?: MessageUsage | null): void {
      messages.markStopped(id, content, usage);
      recordForMessage(id, 'message_stopped', { content, ...(usage ? { usage } : {}) });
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
