'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useVisibleQuery } from '@/lib/ui/panel-visibility';
import type { Conversation, Message } from '@wbfm/shared/types';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api/client';
import { API, QUERY_KEYS } from '@/lib/api/endpoints';

/** v7.40：会话列表扩展筛选（不传时保持 v7.39 旧请求与旧排序） */
export interface ConversationListQuery {
  projectId?: string | null;
  q?: string;
  includeArchived?: boolean;
  limit?: number;
  offset?: number;
  enabled?: boolean;
}

export function buildConversationsQuery(
  assistantId?: string,
  kind?: 'work' | 'pet' | 'ops',
  options?: ConversationListQuery,
): string {
  const params = new URLSearchParams();
  if (assistantId) params.set('assistantId', assistantId);
  if (kind) params.set('kind', kind);
  if (options?.projectId !== undefined) {
    params.set('projectId', options.projectId === null ? 'none' : options.projectId);
  }
  if (options?.q?.trim()) params.set('q', options.q.trim());
  if (options?.includeArchived) params.set('includeArchived', '1');
  if (options?.limit !== undefined) params.set('limit', String(options.limit));
  if (options?.offset !== undefined) params.set('offset', String(options.offset));
  return params.toString();
}

export function useConversations(
  assistantId?: string,
  kind?: 'work' | 'pet' | 'ops',
  options?: ConversationListQuery,
) {
  const query = buildConversationsQuery(assistantId, kind, options);
  const path = query ? `${API.conversations}?${query}` : API.conversations;
  return useVisibleQuery({
    queryKey: [...QUERY_KEYS.conversations, assistantId ?? 'all', kind ?? 'all', query],
    queryFn: () => apiGet<Conversation[]>(path),
    enabled: options?.enabled ?? true,
  });
}

/** v7.40：按 id 读取当前会话（侧栏搜索 / 分页时仍能稳定拿到当前会话的项目归属） */
export function useConversationDetail(conversationId: string | null, enabled = true) {
  return useVisibleQuery({
    queryKey: [...QUERY_KEYS.conversations, 'detail', conversationId ?? '_'],
    queryFn: async () => {
      const data = await apiGet<Conversation>(API.conversation(conversationId!));
      // 防御异常响应（非对象/数组）时不污染当前会话视图
      return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
    },
    enabled: Boolean(conversationId) && enabled,
  });
}

export function useMessages(conversationId: string | null) {
  return useVisibleQuery({
    queryKey: QUERY_KEYS.messages(conversationId ?? '_'),
    queryFn: () => apiGet<Message[]>(API.messages(conversationId!)),
    enabled: Boolean(conversationId),
  });
}

/** v7.40：会话局部更新字段（项目归属 / 置顶 / 归档 / 标题 / 预算 / 备用模型） */
export interface ConversationPatch {
  title?: string;
  projectId?: string | null;
  pinned?: boolean;
  archivedAt?: string | null;
  tokenBudget?: number | null;
  fallbackModelId?: string | null;
}

export function useConversationMutations() {
  const qc = useQueryClient();
  // 会话归属 / 归档变化会影响项目会话统计，统一同时失效两类查询
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: QUERY_KEYS.conversations });
    void qc.invalidateQueries({ queryKey: QUERY_KEYS.projects });
  };
  return {
    create: useMutation({
      mutationFn: (body: {
        assistantId: string;
        title?: string;
        kind?: 'work' | 'pet';
        projectId?: string | null;
      }) => apiPost<Conversation>(API.conversations, body),
      onSuccess: invalidate,
    }),
    rename: useMutation({
      mutationFn: ({ id, title }: { id: string; title: string }) =>
        apiPatch<Conversation>(API.conversation(id), { title }),
      onSuccess: invalidate,
    }),
    /** v4.18：会话 token 预算；v4.19：备用模型覆盖；v7.40：项目 / 置顶 / 归档 */
    updateConversation: useMutation({
      mutationFn: ({ id, ...patch }: { id: string } & ConversationPatch) =>
        apiPatch<Conversation>(API.conversation(id), patch),
      onSuccess: invalidate,
    }),
    remove: useMutation({
      mutationFn: (id: string) => apiDelete<{ id: string }>(API.conversation(id)),
      onSuccess: invalidate,
    }),
  };
}
