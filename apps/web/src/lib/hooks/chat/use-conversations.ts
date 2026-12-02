'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useVisibleQuery } from '@/lib/ui/panel-visibility';
import type { Conversation, Message } from '@wbfm/shared/types';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api/client';
import { API, QUERY_KEYS } from '@/lib/api/endpoints';

export function useConversations(assistantId?: string, kind?: 'work' | 'pet') {
  const params = new URLSearchParams();
  if (assistantId) params.set('assistantId', assistantId);
  if (kind) params.set('kind', kind);
  const query = params.toString();
  const path = query ? `${API.conversations}?${query}` : API.conversations;
  return useVisibleQuery({
    queryKey: [...QUERY_KEYS.conversations, assistantId ?? 'all', kind ?? 'all'],
    queryFn: () => apiGet<Conversation[]>(path),
  });
}

export function useMessages(conversationId: string | null) {
  return useVisibleQuery({
    queryKey: QUERY_KEYS.messages(conversationId ?? '_'),
    queryFn: () => apiGet<Message[]>(API.messages(conversationId!)),
    enabled: Boolean(conversationId),
  });
}

export function useConversationMutations() {
  const qc = useQueryClient();
  return {
    create: useMutation({
      mutationFn: (body: { assistantId: string; title?: string; kind?: 'work' | 'pet' }) =>
        apiPost<Conversation>(API.conversations, body),
      onSuccess: () => qc.invalidateQueries({ queryKey: QUERY_KEYS.conversations }),
    }),
    rename: useMutation({
      mutationFn: ({ id, title }: { id: string; title: string }) =>
        apiPatch<Conversation>(API.conversation(id), { title }),
      onSuccess: () => qc.invalidateQueries({ queryKey: QUERY_KEYS.conversations }),
    }),
    /** v4.18：会话 token 预算；v4.19：会话级备用模型覆盖（null=清除） */
    updateConversation: useMutation({
      mutationFn: ({
        id,
        ...patch
      }: {
        id: string;
        tokenBudget?: number | null;
        fallbackModelId?: string | null;
      }) => apiPatch<Conversation>(API.conversation(id), patch),
      onSuccess: () => qc.invalidateQueries({ queryKey: QUERY_KEYS.conversations }),
    }),
    remove: useMutation({
      mutationFn: (id: string) => apiDelete<{ id: string }>(API.conversation(id)),
      onSuccess: () => qc.invalidateQueries({ queryKey: QUERY_KEYS.conversations }),
    }),
  };
}
