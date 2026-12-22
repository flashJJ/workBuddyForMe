'use client';

import Link from 'next/link';
import { Heart, Sparkles } from 'lucide-react';
import { Skeleton } from '@/components/common/state';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import { CHAT_CONTENT_MAX_WIDTH } from '../../chat-layout';

interface MessageEmptyStateProps {
  streaming: boolean;
  /** v6.5 M4：私聊独立窗专属空态（不谈工作、不提供模板跳转） */
  petMode: boolean;
  onUsePrompt?: (text: string) => void;
}

/** v2.23：空态（首轮生成中骨架屏 / 品牌区 + 示例 prompt 卡） */
export function MessageEmptyState({ streaming, petMode, onUsePrompt }: MessageEmptyStateProps) {
  const { t } = useI18n();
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
