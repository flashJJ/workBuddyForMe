'use client';

import Link from 'next/link';
import { Bot, Heart, Sparkles } from 'lucide-react';
import type { MessageKey } from '@wbfm/shared/i18n';
import { Skeleton } from '@/components/common/state';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import { CHAT_CONTENT_MAX_WIDTH } from '../../chat-layout';

interface MessageEmptyStateProps {
  streaming: boolean;
  /** v6.5 M4：私聊独立窗专属空态（不谈工作、不提供模板跳转） */
  petMode: boolean;
  /** v7.59：桌宠指挥模式专属空态与写入确认引导 */
  opsMode?: boolean;
  onUsePrompt?: (text: string) => void;
}

type EmptyMode = 'work' | 'pet' | 'ops';

const COPY_KEYS: Record<
  EmptyMode,
  { title: MessageKey; description: MessageKey; promptsLabel: MessageKey; prompts: [MessageKey, MessageKey, MessageKey] }
> = {
  work: {
    title: 'chatMessages.list.emptyTitle',
    description: 'chatMessages.list.emptyDescription',
    promptsLabel: 'chatMessages.list.promptsLabel',
    prompts: [
      'chatMessages.list.promptPlan',
      'chatMessages.list.promptSummary',
      'chatMessages.list.promptSources',
    ],
  },
  pet: {
    title: 'chatMessages.list.petEmptyTitle',
    description: 'chatMessages.list.petEmptyDescription',
    promptsLabel: 'chatMessages.list.petPromptsLabel',
    prompts: [
      'chatMessages.list.petPromptDay',
      'chatMessages.list.petPromptStay',
      'chatMessages.list.petPromptJoke',
    ],
  },
  ops: {
    title: 'opsMode.emptyTitle',
    description: 'opsMode.emptyDescription',
    promptsLabel: 'opsMode.promptsLabel',
    prompts: ['opsMode.promptExplain', 'opsMode.promptList', 'opsMode.promptSetup'],
  },
};

const MODE_ICON: Record<EmptyMode, typeof Sparkles> = { work: Sparkles, pet: Heart, ops: Bot };

/** v2.23：空态（首轮生成中骨架屏 / 品牌区 + 示例 prompt 卡）；v7.59 增指挥模式引导 */
export function MessageEmptyState({ streaming, petMode, opsMode = false, onUsePrompt }: MessageEmptyStateProps) {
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
  const mode: EmptyMode = opsMode ? 'ops' : petMode ? 'pet' : 'work';
  const copy = COPY_KEYS[mode];
  const Icon = MODE_ICON[mode];
  const testId = mode === 'ops' ? 'ops-chat-empty-state' : mode === 'pet' ? 'pet-chat-empty-state' : 'chat-empty-state';
  return (
    <div className="flex flex-1 items-center justify-center overflow-y-auto p-6">
      <div className={`w-full ${CHAT_CONTENT_MAX_WIDTH} text-center`} data-testid={testId}>
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          <Icon className="h-6 w-6" aria-hidden="true" />
        </div>
        <p className="mt-3 text-base font-semibold">{t(copy.title)}</p>
        <p className="mt-1 text-xs text-muted-foreground">{t(copy.description)}</p>
        {opsMode && (
          <p
            className="mx-auto mt-3 max-w-md rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-[11px] text-muted-foreground"
            data-testid="ops-mode-write-note"
          >
            {t('opsMode.writeNote')}
          </p>
        )}
        <p className="mt-6 text-[11px] font-medium tracking-wide text-muted-foreground">
          {t(copy.promptsLabel)}
        </p>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          {copy.prompts.map((key) => {
            const prompt = t(key);
            return (
              <button
                key={key}
                type="button"
                onClick={() => onUsePrompt?.(prompt)}
                className="rounded-xl border bg-ui-row px-3 py-3 text-left text-xs leading-relaxed text-muted-foreground shadow-1 transition-[color,background-color,border-color,box-shadow,transform] duration-fast ease-out-quint hover:-translate-y-0.5 hover:border-primary/40 hover:text-foreground hover:shadow-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              >
                {prompt}
              </button>
            );
          })}
        </div>
        {mode === 'work' && (
          <Button asChild variant="outline" size="sm" className="mt-4" data-testid="chat-empty-templates">
            <Link href="/assistants">{t('chatMessages.list.firstRunTemplates')}</Link>
          </Button>
        )}
      </div>
    </div>
  );
}
