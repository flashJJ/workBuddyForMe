/**
 * v6.4 M0：主窗 ↔ 私聊窗的轻量消息同步契约。
 *
 * 只广播「哪条会话变了」，不镜像消息体；接收方按当前会话失效重取。
 */
import { z } from 'zod';

export const PET_CHAT_BROADCAST_CHANNEL = 'wbfm-chat';

export const CHAT_BROADCAST_REASONS = ['message', 'title', 'deleted', 'stopped'] as const;
export type ChatBroadcastReason = (typeof CHAT_BROADCAST_REASONS)[number];

export const chatBroadcastMessageSchema = z
  .object({
    type: z.literal('conversation-updated'),
    conversationId: z.string().trim().min(1).max(120),
    kind: z.enum(['work', 'pet']),
    reason: z.enum(CHAT_BROADCAST_REASONS),
    at: z.number().int().nonnegative(),
  })
  .strict();
export type ChatBroadcastMessage = z.infer<typeof chatBroadcastMessageSchema>;
