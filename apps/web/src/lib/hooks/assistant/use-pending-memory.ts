'use client';

import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import type { PendingMemoryConfirmations } from '@wbfm/shared/types';
import { apiGet } from '@/lib/api/client';
import { API, QUERY_KEYS } from '@/lib/api/endpoints';

/**
 * v5.5：对话级待确认候选。
 * 记忆抽取是 done 之后的旁路任务，因此不走 SSE：打开会话、窗口聚焦、
 * 回合结束后延迟刷新（2s / 8s）三种时机拉取。
 */
export function usePendingMemory(conversationId: string | null, streaming: boolean) {
  const query = useQuery({
    queryKey: QUERY_KEYS.memoryPending(conversationId ?? ''),
    queryFn: () =>
      apiGet<PendingMemoryConfirmations>(
        `${API.memoryPending}?conversationId=${encodeURIComponent(conversationId!)}`,
      ),
    enabled: Boolean(conversationId),
  });
  const { refetch } = query;

  React.useEffect(() => {
    if (!conversationId) return;
    const onFocus = () => void refetch();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [conversationId, refetch]);

  React.useEffect(() => {
    if (!conversationId || streaming) return;
    const timers = [
      window.setTimeout(() => void refetch(), 2_000),
      window.setTimeout(() => void refetch(), 8_000),
    ];
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [conversationId, streaming, refetch]);

  return query;
}
