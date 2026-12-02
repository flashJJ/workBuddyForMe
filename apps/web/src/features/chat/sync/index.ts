/** @子域 barrel chat/sync：跨窗会话广播（M3） */
export {
  buildChatBroadcast,
  parseChatBroadcast,
  postChatBroadcast,
  shouldRefreshMessages,
} from './chat-broadcast';
export type { ChatBroadcastInput } from './chat-broadcast';
export { useChatBroadcastSync } from './use-chat-broadcast-sync';
export type { ChatBroadcastSync } from './use-chat-broadcast-sync';
