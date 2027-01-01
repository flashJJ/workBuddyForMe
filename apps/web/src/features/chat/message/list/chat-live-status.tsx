'use client';

import * as React from 'react';
import type { Message } from '@wbfm/shared/types';
import type { MessageKey } from '@wbfm/shared/i18n';
import { useI18n } from '@/lib/i18n/use-i18n';
import type { StreamTiming } from '../../types/chat-session.types';

interface LiveState {
  key: string;
  text: MessageKey;
}

/**
 * v7.70 UX-05：把流式回复的关键时点收敛为离散播报状态（读屏用）。
 * 不按 token 逐个更新，仅 已发送/等待/首字/完成/失败/停止 六类；历史消息与切换会话不播报。
 */
function deriveLiveState(
  messages: Message[],
  streaming: boolean,
  streamTiming?: StreamTiming | null,
): LiveState | null {
  const last = messages[messages.length - 1];
  if (!last) return null;
  if (last.role === 'user') {
    return streaming ? { key: `sent:${last.id}`, text: 'chatMessages.live.sent' } : null;
  }
  if (last.status === 'streaming') {
    const hasContent = last.content.trim().length > 0 || streamTiming?.firstTokenAt != null;
    return hasContent
      ? { key: `first:${last.id}`, text: 'chatMessages.live.firstToken' }
      : { key: `waiting:${last.id}`, text: 'chatMessages.live.waiting' };
  }
  if (last.status === 'completed') {
    return { key: `completed:${last.id}`, text: 'chatMessages.live.completed' };
  }
  if (last.status === 'error') {
    return { key: `error:${last.id}`, text: 'chatMessages.live.failed' };
  }
  if (last.status === 'stopped') {
    return { key: `stopped:${last.id}`, text: 'chatMessages.live.stopped' };
  }
  return null;
}

interface Props {
  messages: Message[];
  streaming: boolean;
  streamTiming?: StreamTiming | null;
  conversationId?: string | null;
}

/**
 * 单一 role="status" 隐藏区：发送/首字/完成/失败/停止各播报一次。
 * - 首屏或切换会话时以当前状态为基线，不重播历史；
 * - 「已发送」后紧接的等待占位不重复播报（合并为同一阶段）。
 */
export function ChatLiveStatus({ messages, streaming, streamTiming, conversationId }: Props) {
  const { t } = useI18n();
  const [announcement, setAnnouncement] = React.useState('');
  const state = deriveLiveState(messages, streaming, streamTiming);
  const stateKey = state?.key ?? null;
  const prevKeyRef = React.useRef<string | null>(stateKey);
  const conversationRef = React.useRef<string | null>(conversationId ?? null);

  React.useEffect(() => {
    const nextConversation = conversationId ?? null;
    if (conversationRef.current !== nextConversation) {
      conversationRef.current = nextConversation;
      prevKeyRef.current = stateKey;
      setAnnouncement('');
      return;
    }
    if (stateKey === prevKeyRef.current) return;
    const prevKey = prevKeyRef.current;
    prevKeyRef.current = stateKey;
    if (stateKey === null) {
      setAnnouncement('');
      return;
    }
    // 已发送 → 助手占位：同一等待阶段，不重复播报
    if (stateKey.startsWith('waiting:') && prevKey?.startsWith('sent:')) return;
    setAnnouncement(state ? t(state.text) : '');
  }, [stateKey, state, conversationId, t]);

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className="sr-only"
      data-testid="chat-live-status"
    >
      {announcement}
    </div>
  );
}
