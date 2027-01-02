'use client';

import * as React from 'react';
import { Archive, Clapperboard, MoreHorizontal, Search, Share2, Wallet } from 'lucide-react';
import type { Conversation } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import { PlanChip } from '@/features/plans/chip';
import { RunGraphLauncher } from '@/features/run-graph';
import { ContextInsightsLauncher } from '../../context-insights';
import { BranchLauncher } from '@/features/branch';
import { openGlobalSearch } from '@/features/global-search';

export { CapabilitySummary } from './capability-summary';

/**
 * 顶栏动作区：高频动作（计划摘要 / 压缩徽章 / 分享）留在外面，
 * 低频入口（过程图 / 分支 / 隐私说明）收进「更多」弹层，避免一行挤 7 个控件。
 */
export function HeaderActions({
  conversation,
  onShowSummary,
  onShare,
  onShowBudget,
  onOpenDirector,
}: {
  conversation: Conversation | null;
  onShowSummary: () => void;
  onShare: () => void;
  onShowBudget: () => void;
  onOpenDirector: () => void;
}) {
  const { t } = useI18n();
  const [moreOpen, setMoreOpen] = React.useState(false);
  const moreRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (!moreOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      // 弹层里的入口会打开 fixed 抽屉（role=dialog），点抽屉内部不能算「点外面」，
      // 否则弹层被收起时会把刚打开的子抽屉一起卸载掉。
      if (target?.closest('[role="dialog"][aria-modal="true"]')) return;
      if (!moreRef.current?.contains(target)) setMoreOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMoreOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [moreOpen]);

  const conversationId = conversation?.id ?? null;

  return (
    <div className="flex shrink-0 items-center gap-1">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-8 w-8"
        aria-label={t('chatMessages.search.title')}
        title={t('chatMessages.search.title')}
        data-testid="chat-message-search"
        onClick={openGlobalSearch}
      >
        <Search className="h-4 w-4" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-8 w-8"
        aria-label={t('chat.directorAria')}
        title={t('chat.directorAria')}
        data-testid="chat-director-open"
        onClick={onOpenDirector}
      >
        <Clapperboard className="h-4 w-4" />
      </Button>
      <PlanChip conversationId={conversationId} />
      {conversation?.summaryTurns ? (
        <button
          type="button"
          data-testid="compaction-badge"
          onClick={onShowSummary}
          title={t('chat.viewSummaryTitle')}
          className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-muted"
        >
          <Archive className="h-3 w-3" />
          {t('chat.compactedBadge', { count: conversation.summaryTurns })}
        </button>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-8 w-8"
        data-testid="share-conversation-button"
        aria-label={t('common.actions.share')}
        title={t('common.actions.share')}
        disabled={!conversation}
        onClick={onShare}
      >
        <Share2 className="h-4 w-4" />
      </Button>
      {conversationId ? (
        <div className="relative" ref={moreRef}>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            aria-label={t('common.actions.more')}
            title={t('common.actions.more')}
            onClick={() => setMoreOpen((value) => !value)}
            data-testid="chat-header-more"
          >
            <MoreHorizontal className="h-4 w-4" />
          </Button>
          {moreOpen ? (
            <div
              role="menu"
              aria-label={t('common.actions.more')}
              data-testid="chat-header-more-panel"
              className="absolute right-0 top-full z-40 mt-1 w-52 rounded-md border bg-ui-overlay p-1 text-popover-foreground shadow-md"
            >
              <RunGraphLauncher kind="conversation" id={conversationId} menuItem />
              <ContextInsightsLauncher conversationId={conversationId} menuItem />
              <BranchLauncher conversationId={conversationId} menuItem />
              <button
                type="button"
                role="menuitem"
                data-testid="chat-header-budget"
                onClick={() => {
                  setMoreOpen(false);
                  onShowBudget();
                }}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted"
              >
                <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
                {t('chat.budget.action')}
              </button>
              <p className="mt-1 border-t px-2 pb-1 pt-2 text-[10px] leading-snug text-muted-foreground">
                {t('chat.localPrivateStreaming')}
              </p>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
