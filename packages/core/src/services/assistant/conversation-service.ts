import { createConversationMessageActions } from './service/conversation-message-actions';

import { ApiError } from '@wbfm/shared/errors';
import {
  type Citation,
  type ContentPart,
  type Conversation,
  type Message,
} from '@wbfm/shared/types';
import type { MessageRole, MessageStatus } from '@wbfm/shared/constants';
import { PET_CHAT_TITLE } from '@wbfm/shared/schemas';
import type { ConversationUpdateInput } from '@wbfm/shared/schemas';
import {
  createAssistantRepository,
  createCharacterCardRepository,
  createConversationFactRepository,
  createConversationRepository,
  createMessageRepository,
  createModelRepository,
  createProjectRepository,
  createSettingsRepository,
  createStagePlanRepository,
  createTaskCheckpointRepository,
  type ConversationListOptions,
} from '@wbfm/database';
import type { ServiceDeps } from '../base/deps';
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
  const projects = createProjectRepository(db);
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

  const messageActions = createConversationMessageActions({
    messages, conversations, conversationFacts, requireConversation, recordForMessage,
  });

  return {
    create(
      assistantId: string,
      title?: string,
      kind: 'work' | 'pet' | 'ops' = 'work',
      projectId?: string | null,
    ): Conversation {
      const assistant = assistants.findById(assistantId);
      if (!assistant) throw ApiError.validation(`助手不存在：${assistantId}`);
      if (projectId) {
        if (kind === 'pet') throw ApiError.validation('私聊会话不能归属项目');
        if (kind === 'ops') throw ApiError.validation('指挥模式会话不能归属项目');
        if (!projects.findById(projectId)) throw ApiError.validation(`项目不存在：${projectId}`);
      }
      // v7.56：桌宠指挥模式为独立窄语境会话（不复制阶段计划/模型覆盖/项目归属）
      if (kind === 'ops') {
        return withOverrides(
          conversations.create({ assistantId, title: title ?? '指挥模式', kind }),
        );
      }
      // v6.3 M4：私聊同助手幂等复用；不复制工作台阶段计划/模型覆盖
      if (kind === 'pet') {
        const existing = conversations.findPet(assistantId);
        if (existing) return withOverrides(existing);
        return withOverrides(
          conversations.create({ assistantId, title: PET_CHAT_TITLE, kind }),
        );
      }
      // v2.20：助手显式阶段优先；否则取当前角色卡默认阶段；只按空缺复制
      const rawPlan =
        assistant.stagePlan ??
        (assistant.cardId ? cards.findById(assistant.cardId)?.stagePlan ?? null : null);
      // 防御：阶段内模型可能已被删除，创建会话前把悬空 modelId 降级为 null，避免写外键失败
      const modelExists = (modelId: string | null | undefined): boolean =>
        Boolean(modelId && db.prepare('SELECT 1 FROM models WHERE id = ?').get(modelId));
      const plan = rawPlan
        ? {
            ...rawPlan,
            steps: rawPlan.steps.map((step) =>
              step.modelId && !modelExists(step.modelId) ? { ...step, modelId: null } : step,
            ),
          }
        : null;
      return db.transaction(() => {
        const conversation = conversations.create({
          assistantId,
          title,
          kind,
          projectId: projectId ?? null,
        });
        if (!plan) return conversation;
        stagePlans.upsert(conversation.id, plan);
        const active =
          plan.activeStep === null ? null : plan.steps[plan.activeStep] ?? null;
        return active?.modelId
          ? conversations.setModelId(conversation.id, active.modelId) ?? conversation
          : conversation;
      })();
    },

    list(assistantId?: string, limit?: number, kind?: 'work' | 'pet' | 'ops'): Conversation[] {
      const fallbacks = overridesStore.readFallbackOverrides();
      return conversations
        .list(assistantId, limit, kind)
        .map((conversation) => withOverrides(conversation, readBudgets(), fallbacks));
    },

    /** v7.40：会话列按项目 / 未分组 / 标题搜索 / 归档 / 分页查询 */
    listQuery(options: ConversationListOptions): Conversation[] {
      const fallbacks = overridesStore.readFallbackOverrides();
      return conversations
        .query(options)
        .map((conversation) => withOverrides(conversation, readBudgets(), fallbacks));
    },

    /** v7.41：全量会话（含归档 / 私聊），供全局检索按项目筛选与项目标注 */
    listAll(): Conversation[] {
      const fallbacks = overridesStore.readFallbackOverrides();
      return conversations
        .listAll()
        .map((conversation) => withOverrides(conversation, readBudgets(), fallbacks));
    },

    get(id: string): Conversation {
      return withOverrides(requireConversation(id));
    },

    /** v4.18：标题与 token 预算合并更新；v4.19：备用模型；v7.40：项目 / 置顶 / 归档 */
    update(id: string, input: ConversationUpdateInput): Conversation {
      const current = requireConversation(id);
      if (input.projectId !== undefined) {
        if (input.projectId !== null) {
          if (current.kind === 'pet') throw ApiError.validation('私聊会话不能归属项目');
          if (!projects.findById(input.projectId)) {
            throw ApiError.validation(`项目不存在：${input.projectId}`);
          }
        }
        conversations.setProject(id, input.projectId);
      }
      if (input.pinned !== undefined) conversations.setPinned(id, input.pinned);
      if (input.archivedAt !== undefined) conversations.setArchivedAt(id, input.archivedAt);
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
      // v7.70：同时清理会话级 token 预算覆盖，避免残留孤儿设置
      overridesStore.setBudget(id, null);
    },

    listMessages(conversationId: string, limit?: number): Message[] {
      requireConversation(conversationId);
      return messages.listByConversation(conversationId, limit);
    },

    ...messageActions,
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

  };
}

export type ConversationService = ReturnType<typeof createConversationService>;
