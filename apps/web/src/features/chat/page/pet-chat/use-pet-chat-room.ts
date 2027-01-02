'use client';

import * as React from 'react';
import type { Conversation } from '@wbfm/shared/types';
import { apiPost } from '@/lib/api/client';
import { useI18n } from '@/lib/i18n/use-i18n';

export interface PetChatRoomState {
  conversation: Conversation | null;
  loading: boolean;
  error: string | null;
}

/**
 * v6.3 M4：私聊会话幂等创建。
 *
 * 服务端同助手已有私聊时直接返回；这里只在切助手/首次进入时请求一次，
 * 避免每次重渲染重复 POST。
 */
export function usePetChatRoom(input: {
  assistantId: string;
  enabled: boolean;
}): PetChatRoomState {
  const { t } = useI18n();
  const [conversation, setConversation] = React.useState<Conversation | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const requestedFor = React.useRef('');

  React.useEffect(() => {
    if (!input.enabled || !input.assistantId) return;
    if (requestedFor.current === input.assistantId) return;
    requestedFor.current = input.assistantId;
    let cancelled = false;
    setLoading(true);
    setError(null);
    apiPost<Conversation>('/api/conversations', {
      assistantId: input.assistantId,
      kind: 'pet',
    })
      .then((room) => {
        if (!cancelled) setConversation(room);
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        requestedFor.current = '';
        setError(reason instanceof Error ? reason.message : t('chat.petMode.createFailed'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [input.enabled, input.assistantId, t]);

  return { conversation, loading, error };
}

/** 私聊房间就绪后切到该会话（只在 roomId 变化时触发，避免重复清空） */
export function usePetChatSessionSwitch(input: {
  enabled: boolean;
  roomId: string | null;
  activeId: string | null;
  onSwitch(id: string): void;
}): void {
  const { enabled, roomId, activeId, onSwitch } = input;
  React.useEffect(() => {
    if (!enabled || !roomId || roomId === activeId) return;
    onSwitch(roomId);
  }, [enabled, roomId, activeId, onSwitch]);
}
