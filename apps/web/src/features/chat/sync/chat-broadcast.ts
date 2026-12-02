/**
 * v6.4 M3：跨窗会话广播的纯函数与发送封装。
 *
 * 只广播「哪条会话变了」，接收方按当前会话失效查询，不镜像消息体。
 */
import {
  chatBroadcastMessageSchema,
  type ChatBroadcastMessage,
  type ChatBroadcastReason,
} from '@wbfm/shared/pet';

export interface ChatBroadcastInput {
  conversationId: string;
  kind: 'work' | 'pet';
  reason: ChatBroadcastReason;
}

/** 不可信消息（别的标签页/旧版本）校验失败即忽略 */
export function parseChatBroadcast(raw: unknown): ChatBroadcastMessage | null {
  const parsed = chatBroadcastMessageSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** 只有同会话才需要失效消息查询；会话列表始终失效（标题/时间可能变） */
export function shouldRefreshMessages(
  message: ChatBroadcastMessage,
  conversationId: string | null,
): boolean {
  return Boolean(conversationId && message.conversationId === conversationId);
}

export function buildChatBroadcast(input: ChatBroadcastInput): ChatBroadcastMessage {
  return {
    type: 'conversation-updated',
    conversationId: input.conversationId,
    kind: input.kind,
    reason: input.reason,
    at: Date.now(),
  };
}

/** 频道未创建（SSR / 不支持）时静默跳过 */
export function postChatBroadcast(
  channel: BroadcastChannel | null,
  input: ChatBroadcastInput,
): void {
  if (!channel) return;
  channel.postMessage(buildChatBroadcast(input));
}
