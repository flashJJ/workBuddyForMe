'use client';

import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { PET_CHAT_BROADCAST_CHANNEL, type ChatBroadcastReason } from '@wbfm/shared/pet';
import { QUERY_KEYS } from '@/lib/api/endpoints';
import { parseChatBroadcast, postChatBroadcast, shouldRefreshMessages } from './chat-broadcast';

export interface UseChatBroadcastSyncArgs {
  conversationId: string | null;
  kind: 'work' | 'pet';
  streaming: boolean;
  /** 原 session.stop；返回的 stop 会先广播 stopped */
  stop(): void;
}

export interface ChatBroadcastSync {
  /** 停止生成（先广播 stopped 再停） */
  stop(): void;
  /** 手动广播（标题/删除等后续入口复用） */
  broadcast(reason: ChatBroadcastReason): void;
}

/**
 * v6.4 M3：主窗 ↔ 私聊窗轻量同步。
 *
 * 消息落定或停止时广播一次；接收方只失效当前会话消息与会话列表，
 * 不自动切换会话、不自动发起请求；窗口聚焦时兜底刷新一次。
 */
export function useChatBroadcastSync({
  conversationId,
  kind,
  streaming,
  stop,
}: UseChatBroadcastSyncArgs): ChatBroadcastSync {
  const qc = useQueryClient();
  const channelRef = React.useRef<BroadcastChannel | null>(null);
  const latest = React.useRef({ conversationId, kind });
  latest.current = { conversationId, kind };

  React.useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(PET_CHAT_BROADCAST_CHANNEL);
    channelRef.current = channel;
    channel.onmessage = (event) => {
      const message = parseChatBroadcast(event.data);
      if (!message) return;
      if (shouldRefreshMessages(message, latest.current.conversationId)) {
        void qc.invalidateQueries({ queryKey: QUERY_KEYS.messages(message.conversationId) });
      }
      void qc.invalidateQueries({ queryKey: QUERY_KEYS.conversations });
    };
    return () => {
      if (channelRef.current === channel) channelRef.current = null;
      channel.close();
    };
  }, [qc]);

  // 聚焦兜底：广播丢失时，切回窗口仍能拿到另一端刚落库的消息
  React.useEffect(() => {
    const onFocus = () => {
      const id = latest.current.conversationId;
      if (id) void qc.invalidateQueries({ queryKey: QUERY_KEYS.messages(id) });
      void qc.invalidateQueries({ queryKey: QUERY_KEYS.conversations });
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [qc]);

  const wasStreaming = React.useRef(false);
  React.useEffect(() => {
    if (wasStreaming.current && !streaming) {
      const { conversationId: id, kind: currentKind } = latest.current;
      if (id) {
        postChatBroadcast(channelRef.current, { conversationId: id, kind: currentKind, reason: 'message' });
      }
    }
    wasStreaming.current = streaming;
  }, [streaming]);

  const broadcast = React.useCallback((reason: ChatBroadcastReason) => {
    const { conversationId: id, kind: currentKind } = latest.current;
    if (!id) return;
    postChatBroadcast(channelRef.current, { conversationId: id, kind: currentKind, reason });
  }, []);

  const stopWithBroadcast = React.useCallback(() => {
    broadcast('stopped');
    stop();
  }, [broadcast, stop]);

  return { stop: stopWithBroadcast, broadcast };
}
