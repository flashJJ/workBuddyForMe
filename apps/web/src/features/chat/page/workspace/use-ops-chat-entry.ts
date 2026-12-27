'use client';

import * as React from 'react';
import type { Assistant, Conversation } from '@wbfm/shared/types';
import { useToast } from '@/components/common/toast';
import { useI18n } from '@/lib/i18n/use-i18n';
import { apiGet, apiPost } from '@/lib/api/client';
import { API } from '@/lib/api/endpoints';
import { buildConversationsQuery } from '@/lib/hooks/chat';

export interface UseOpsChatEntryArgs {
  assistantId: string;
  assistants: Assistant[];
  setAssistantId: (id: string) => void;
  setConversationId: (id: string | null) => void;
  setPendingProjectId: React.Dispatch<React.SetStateAction<string | null>>;
  /** 切换前清空当前流式与草稿 */
  flushSession: () => void;
}

/** v7.59：复用最近一条 kind=ops 指挥会话；不存在时按当前助手创建一条（避免重复堆积） */
export async function resolveOpsConversation(assistantId: string): Promise<Conversation> {
  const query = buildConversationsQuery(undefined, 'ops', { limit: 1 });
  const existing = await apiGet<Conversation[]>(`${API.conversations}?${query}`);
  const reusable = Array.isArray(existing)
    ? existing.find((item) => item && item.kind === 'ops' && !item.archivedAt)
    : undefined;
  if (reusable) return reusable;
  return apiPost<Conversation>(API.conversations, { assistantId, kind: 'ops' });
}

/** v7.59：页面版桌宠指挥模式入口动作（创建/复用 ops 会话并切换过去） */
export function useOpsChatEntry(args: UseOpsChatEntryArgs) {
  const { assistantId, assistants, setAssistantId, setConversationId, setPendingProjectId, flushSession } = args;
  const toast = useToast();
  const { t } = useI18n();
  const [opening, setOpening] = React.useState(false);
  const openOpsChat = React.useCallback(async () => {
    if (!assistantId || opening) return;
    setOpening(true);
    try {
      const conversation = await resolveOpsConversation(assistantId);
      flushSession();
      setPendingProjectId(null);
      if (assistants.some((item) => item.id === conversation.assistantId)) {
        setAssistantId(conversation.assistantId);
      }
      setConversationId(conversation.id);
    } catch {
      toast.error(t('opsMode.openFailed'));
    } finally {
      setOpening(false);
    }
  }, [
    assistantId,
    assistants,
    flushSession,
    opening,
    setAssistantId,
    setConversationId,
    setPendingProjectId,
    t,
    toast,
  ]);
  return { openOpsChat, opsOpening: opening };
}
