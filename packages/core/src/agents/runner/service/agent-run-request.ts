import { createAgentRunRepository, type DatabaseInstance } from '@wbfm/database';
import type { z } from 'zod';
import { ApiError } from '@wbfm/shared/errors';
import type { agentRunCreateSchema, AgentRunView } from '@wbfm/shared/schemas';
import { createAssistantsService } from '../../../services/assistant/assistant-service';
import { createConversationService } from '../../../services/assistant/conversation-service';
import type { ServiceDeps } from '../../../services/base/deps';

/** POST /api/agent/runs 请求体（由 shared schema 推断，路由先 parseBody 再传入） */
export type AgentRunRequestInput = z.infer<typeof agentRunCreateSchema>;

export interface AgentRunRequestContext {
  deps: ServiceDeps;
  /** 容器已装配的实例；缺省按 deps 懒建（供内部复用/测试） */
  conversations?: ReturnType<typeof createConversationService>;
  assistants?: ReturnType<typeof createAssistantsService>;
}

/**
 * v7.70 ARC-04：协作发起（会话/助手校验 + 用户消息落库去重 + 建行）从路由下沉到 core。
 * 行为与 POST /api/agent/runs 原路由内实现一致。
 */
export function createAgentRunRequest(
  context: AgentRunRequestContext,
  input: AgentRunRequestInput,
): AgentRunView {
  const conversations = context.conversations ?? createConversationService(context.deps);
  const assistants = context.assistants ?? createAssistantsService(context.deps);
  let assistantId = input.assistantId;
  if (input.conversationId) {
    const conversation = conversations.get(input.conversationId);
    if (conversation.assistantId !== input.assistantId) {
      throw ApiError.validation('助手与所选会话不匹配');
    }
    assistantId = conversation.assistantId;
  }
  assistants.get(assistantId);
  // v4.7：任务模式的用户消息落 messages 表（此前只在 live + agent_runs.goal），
  // 保证任务结束后会话历史完整；同一内容紧邻重发（重新生成）不重复落库。
  if (input.conversationId) {
    const last = conversations.recentMessages(input.conversationId, 1)[0];
    const duplicated = last?.role === 'user' && last.content.trim() === input.goal.trim();
    if (!duplicated) {
      conversations.appendMessage({
        conversationId: input.conversationId,
        role: 'user',
        content: input.goal,
      });
    }
  }
  return createAgentRunRepository(context.deps.db).create({
    assistantId,
    goal: input.goal,
    conversationId: input.conversationId ?? null,
    budget: input.budget,
  });
}

/** 协作运行列表（任务中心「协作任务」）；conversationId 为空返回全部 */
export function listAgentRuns(
  db: DatabaseInstance,
  filter: { conversationId?: string | null } = {},
): AgentRunView[] {
  return createAgentRunRepository(db).list({ conversationId: filter.conversationId ?? null });
}

/** 协作运行详情 + handoffs（角色泳道渲染数据源） */
export function getAgentRunDetail(db: DatabaseInstance, runId: string) {
  const repo = createAgentRunRepository(db);
  const run = repo.getById(runId);
  if (!run) throw ApiError.notFound('协作运行', runId);
  return { run, handoffs: repo.listHandoffs(runId) };
}

/** SSE 路由用：缺失返回 null，由路由决定错误形态 */
export function getAgentRunOrNull(db: DatabaseInstance, runId: string) {
  return createAgentRunRepository(db).getById(runId);
}

export function listAgentRunHandoffs(db: DatabaseInstance, runId: string) {
  return createAgentRunRepository(db).listHandoffs(runId);
}
