'use client';

import * as React from 'react';
import Link from 'next/link';
import { ArrowDown, Heart, Sparkles } from 'lucide-react';
import type { Message } from '@wbfm/shared/types';
import { Skeleton } from '@/components/common/state';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import type { AgentCardEntry } from '@/features/agent-collab';
import type { StreamTiming } from '../types/chat-session.types';
import { CHAT_CONTENT_MAX_WIDTH } from '../chat-layout';
import { MessageRows } from './long-session/message-rows';
import { MessageItem } from './message-item';

/** v4.18：错误态「保留输入」取最近一条用户消息（纯函数） */
function previousUserContent(messages: Message[], index: number): string | null {
  for (let i = index - 1; i >= 0; i -= 1) {
    const message = messages[i]!;
    if (message.role === 'user' && message.content.trim()) return message.content;
  }
  return null;
}

interface Props {
  messages: Message[];
  /** v2.21：消息底部「从此分支」入口需要父会话 id */
  conversationId?: string | null;
  assistantName: string;
  streaming: boolean;
  /** v1.4 任务模式：助手消息 id → 协作泳道卡 */
  agentCards?: Record<string, AgentCardEntry>;
  /** 重新生成最后一条助手回复（无模型时由调用方省略） */
  onRetry?: () => void;
  /** v4.18：换备用模型重试最后一条助手回复 */
  onRetryWithFallback?: () => void;
  /** v4.18：把本轮用户输入恢复到输入框 */
  onRestoreInput?: (content: string) => void;
  /** 用户消息编辑后重新发送（无模型时由调用方省略） */
  onResend?: (content: string) => void;
  /** v0.5 P1-2：消息反馈同步本地视图 */
  onFeedback?: (messageId: string, feedback: Message['feedback'], feedbackAt: string | null) => void;
  /** v2.4 M5：当前轮首字/落定计时（仅末条助手消息展示） */
  streamTiming?: StreamTiming | null;
  /** v2.6 M4：从记忆来源深链跳入时定位并高亮的消息 id */
  highlightMessageId?: string | null;
  /** 深链消息已不存在时的可读降级回调 */
  onHighlightMissing?: () => void;
  /** v2.23 空态示例 prompt：点击只填入输入框，不自动发送 */
  onUsePrompt?: (text: string) => void;
  /** v4.20：长会话虚拟化开关（false 时与 v4.19 一致） */
  virtualizationEnabled?: boolean;
  /** v6.5 M4：私聊独立窗专属空态（不谈工作、不提供模板跳转） */
  petMode?: boolean;
}

export function MessageList({ messages,
  conversationId,
  assistantName,
  streaming,
  agentCards,
  onRetry,
  onRetryWithFallback,
  onRestoreInput,
  onResend,
  onFeedback,
  streamTiming,
  highlightMessageId,
  onHighlightMissing,
  onUsePrompt,
  virtualizationEnabled = true,
  petMode = false,
}: Props) {
  const { t } = useI18n();
  const containerRef = React.useRef<HTMLDivElement>(null);
  const bottomRef = React.useRef<HTMLDivElement>(null);
  const warnedRef = React.useRef<string | null>(null);
  const atBottomRef = React.useRef(true);
  // v2.23：滚离底部超过 200px 时浮出「回到底部」
  const [atBottom, setAtBottom] = React.useState(true);

  React.useEffect(() => {
    atBottomRef.current = true;
    setAtBottom(true);
  }, [conversationId]);

  const handleScroll = () => {
    const el = containerRef.current;
    if (!el) return;
    const next = el.scrollHeight - el.scrollTop - el.clientHeight < 200;
    atBottomRef.current = next;
    setAtBottom(next);
  };

  /** 虚拟化会在滚动中增删节点，单次 smooth scrollIntoView 可能被打断；连续对齐底部 */
  const scrollToBottom = React.useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    let attempts = 0;
    const step = () => {
      el.scrollTop = el.scrollHeight;
      attempts += 1;
      if (attempts < 4) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }, []);

  React.useEffect(() => {
    const target = highlightMessageId
      ? containerRef.current?.querySelector(`[data-message-id="${highlightMessageId}"]`)
      : null;
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (
      highlightMessageId &&
      messages.length > 0 &&
      warnedRef.current !== highlightMessageId &&
      !messages.some((message) => message.id === highlightMessageId)
    ) {
      warnedRef.current = highlightMessageId;
      onHighlightMissing?.();
    }
    // v4.20：用户离开底部后不强制吸底；新发送的用户消息仍滚到底部
    const last = messages[messages.length - 1];
    if (!atBottomRef.current && last?.role !== 'user') return;
    scrollToBottom();
  }, [messages, highlightMessageId, onHighlightMissing, scrollToBottom]);

  if (messages.length === 0) {
    // v2.23：首轮生成中给骨架屏，避免空态先闪一下；平时是品牌区 + 示例 prompt 卡
    if (streaming) {
      return (
        <div className="flex flex-1 items-center justify-center p-6">
          <div className={`w-full ${CHAT_CONTENT_MAX_WIDTH} space-y-3`} data-testid="message-skeleton">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-11/12" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        </div>
      );
    }
    const prompts = petMode
      ? [
          t('chatMessages.list.petPromptDay'),
          t('chatMessages.list.petPromptStay'),
          t('chatMessages.list.petPromptJoke'),
        ]
      : [
          t('chatMessages.list.promptPlan'),
          t('chatMessages.list.promptSummary'),
          t('chatMessages.list.promptSources'),
        ];
    return (
      <div className="flex flex-1 items-center justify-center overflow-y-auto p-6">
        <div
          className={`w-full ${CHAT_CONTENT_MAX_WIDTH} text-center`}
          data-testid={petMode ? 'pet-chat-empty-state' : 'chat-empty-state'}
        >
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            {petMode ? (
              <Heart className="h-6 w-6" aria-hidden="true" />
            ) : (
              <Sparkles className="h-6 w-6" aria-hidden="true" />
            )}
          </div>
          <p className="mt-3 text-base font-semibold">
            {t(petMode ? 'chatMessages.list.petEmptyTitle' : 'chatMessages.list.emptyTitle')}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {t(
              petMode
                ? 'chatMessages.list.petEmptyDescription'
                : 'chatMessages.list.emptyDescription',
            )}
          </p>
          <p className="mt-6 text-[11px] font-medium tracking-wide text-muted-foreground">
            {t(petMode ? 'chatMessages.list.petPromptsLabel' : 'chatMessages.list.promptsLabel')}
          </p>
          <div className="mt-2 grid gap-2 sm:grid-cols-3">
            {prompts.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => onUsePrompt?.(prompt)}
                className="rounded-xl border bg-ui-row px-3 py-3 text-left text-xs leading-relaxed text-muted-foreground shadow-1 transition-[color,background-color,border-color,box-shadow,transform] duration-fast ease-out-quint hover:-translate-y-0.5 hover:border-primary/40 hover:text-foreground hover:shadow-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              >
                {prompt}
              </button>
            ))}
          </div>
          {!petMode && (
            <Button asChild variant="outline" size="sm" className="mt-4" data-testid="chat-empty-templates">
              <Link href="/assistants">{t('chatMessages.list.firstRunTemplates')}</Link>
            </Button>
          )}
        </div>
      </div>
    );
  }

  // 仅最后一条助手消息允许重新生成，避免对历史轮次误操作
  let lastAssistantIndex = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]!.role === 'assistant') {
      lastAssistantIndex = i;
      break;
    }
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {/* v2.23：正文列限宽居中（最大 768px），超宽窗口不再贴边拉伸；上下边缘渐隐 */}
      <div
        ref={containerRef}
        onScroll={handleScroll}
        className="scroll-fade-y flex-1 overflow-y-auto"
        data-testid="message-list"
      >
        <div className={`mx-auto w-full ${CHAT_CONTENT_MAX_WIDTH} py-2`}>
          <MessageRows
            count={messages.length}
            enabled={virtualizationEnabled}
            forceAll={Boolean(
              highlightMessageId && messages.some((message) => message.id === highlightMessageId),
            )}
            containerRef={containerRef}
            resetKey={conversationId ?? null}
            itemKey={(index) => messages[index]?.id || `pending-${index}`}
            renderItem={(index) => {
              const message = messages[index]!;
              const restore = previousUserContent(messages, index);
              return (
                <MessageItem
                  key={message.id || `pending-${index}`}
                  message={message}
                  conversationId={conversationId}
                  highlighted={Boolean(highlightMessageId && message.id === highlightMessageId)}
                  assistantName={assistantName}
                  disabled={streaming}
                  agentCard={agentCards?.[message.id]}
                  onRetry={index === lastAssistantIndex && !streaming ? onRetry : undefined}
                  onRetryWithFallback={
                    index === lastAssistantIndex && !streaming ? onRetryWithFallback : undefined
                  }
                  onRestoreInput={
                    message.status === 'error' && restore && onRestoreInput
                      ? () => onRestoreInput(restore)
                      : undefined
                  }
                  onResend={message.role === 'user' && !streaming ? onResend : undefined}
                  onFeedback={onFeedback}
                  streamTiming={index === lastAssistantIndex ? streamTiming : undefined}
                />
              );
            }}
          />
        </div>
        <div ref={bottomRef} />
      </div>
      {!atBottom && (
        <button
          type="button"
          onClick={scrollToBottom}
          className="absolute bottom-4 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1 rounded-full border bg-ui-overlay px-3 py-1.5 text-xs text-muted-foreground shadow-2 transition-colors duration-fast ease-out-quint hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          data-testid="scroll-to-bottom"
        >
          <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
          {t('chatMessages.backToBottom')}
        </button>
      )}
    </div>
  );
}
