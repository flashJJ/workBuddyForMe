import type { ServiceDeps } from '../../services/base/deps';
import { createConversationService } from '../../services/assistant/conversation-service';
import type { TaskControlRouter } from '../../task-control';

/**
 * v7.37 任务控制意图确定性短路回合（对齐 reminder-turn，不调用 LLM）：
 * 命中时由路由层执行暂停/继续/取消/改要求/进度查询并给出固定话术，
 * 写入助手消息后 yield delta/done；未命中返回 null 继续正常回合。
 */

export type TaskControlTurnEvent =
  | { event: 'delta'; data: { content: string } }
  | { event: 'done'; data: { content: string; usage: null } };

export interface TaskControlTurnDeps {
  deps: ServiceDeps;
  /** 由编排器持有单例（保持 requestId 去重与取消待确认跨轮状态）；缺省不拦截 */
  router: TaskControlRouter | null;
  assistantId: string;
  conversationId: string;
  assistantMessageId: string;
  userText: string;
  channel?: 'chat' | 'voice' | 'api';
}

export function tryTaskControlTurn(params: TaskControlTurnDeps): TaskControlTurnEvent[] | null {
  if (!params.router) return null;
  const outcome = params.router.handle({
    conversationId: params.conversationId,
    assistantId: params.assistantId,
    text: params.userText,
    ...(params.channel ? { channel: params.channel } : {}),
  });
  if (!outcome.handled || !outcome.reply) return null;
  const reply = outcome.reply;
  createConversationService(params.deps).completeMessage(params.assistantMessageId, reply, null, []);
  return [
    { event: 'delta', data: { content: reply } },
    { event: 'done', data: { content: reply, usage: null } },
  ];
}
