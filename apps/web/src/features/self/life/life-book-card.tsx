'use client';

import * as React from 'react';
import type { MessageKey } from '@wbfm/shared/i18n';
import type { LifeBookAction, LifeChapter, LifeDecisionRecord, LifeThread } from '@wbfm/shared/pet-life';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/common/toast';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useDecisionLog, useLifeBook, useLifeMutations } from './use-life';

const DECISION_ACTION_KEYS: Record<LifeDecisionRecord['actionId'], MessageKey> = {
  'scene-play': 'self.life.decisionActions.scenePlay',
  'scene-improvise': 'self.life.decisionActions.sceneImprovise',
  'roam-walk': 'self.life.decisionActions.roamWalk',
  'theater-open': 'self.life.decisionActions.theaterOpen',
  'memory-share': 'self.life.decisionActions.memoryShare',
  'desire-share': 'self.life.decisionActions.desireShare',
  'chat-invite': 'self.life.decisionActions.chatInvite',
  'builtin-eat': 'self.life.decisionActions.builtinEat',
  'builtin-fat': 'self.life.decisionActions.builtinFat',
};

const DECISION_OUTCOME_KEYS: Record<LifeDecisionRecord['outcome'], MessageKey> = {
  accepted: 'self.life.decisionOutcomes.accepted',
  completed: 'self.life.decisionOutcomes.completed',
  declined: 'self.life.decisionOutcomes.declined',
  interrupted: 'self.life.decisionOutcomes.interrupted',
};

/** v7.12 人生之书：持续连载章节、伏笔与共同事件（可开启/收束章节、埋线/推进/回收/放弃）。 */
export function LifeBookCard() {
  const { t } = useI18n();
  const toast = useToast();
  const { data } = useLifeBook();
  const { data: decisionData } = useDecisionLog();
  const { bookAction } = useLifeMutations();
  const [chapterTitle, setChapterTitle] = React.useState('');
  const [threadTitle, setThreadTitle] = React.useState('');
  const book = data?.book;
  if (!book) return null;
  const recentDecisions = decisionData?.log?.entries?.slice(-8).reverse() ?? [];

  const run = async (action: LifeBookAction, success?: string) => {
    try {
      await bookAction.mutateAsync(action);
      if (success) toast.success(success);
    } catch {
      toast.error(t('self.life.actionFailed'));
    }
  };
  const activeChapter = book.chapters.find((chapter) => chapter.status === 'active');
  const openChapter = () => {
    const title = chapterTitle.trim();
    if (!title) return;
    void run({ type: 'open-chapter', title }).then(() => setChapterTitle(''));
  };
  const addThread = () => {
    const title = threadTitle.trim();
    if (!title) return;
    void run({ type: 'add-thread', title }).then(() => setThreadTitle(''));
  };
  const statusLabel = (status: LifeThread['status']) => status;

  return (
    <section className="space-y-4 rounded-lg border bg-ui-card p-4" data-testid="self-life-book">
      <div>
        <h3 className="text-base font-semibold">{book.title}</h3>
        <p className="text-xs text-muted-foreground">{book.premise}</p>
        <p className="mt-1 text-xs text-muted-foreground">{t('self.life.bookHint')}</p>
      </div>

      <div className="space-y-2">
        {book.chapters.map((chapter: LifeChapter) => (
          <div key={chapter.id} className="rounded-md border p-2 text-xs" data-testid={`self-life-chapter-${chapter.id}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">
                {chapter.title} · {chapter.status === 'active' ? t('self.life.active') : t('self.life.closed')}
              </span>
              {chapter.status === 'active' && (
                <Button
                  type="button" variant="outline" size="sm"
                  data-testid="self-life-close-chapter"
                  disabled={bookAction.isPending}
                  onClick={() => void run({ type: 'close-chapter', chapterId: chapter.id }, t('self.life.chapterClosed'))}
                >
                  {t('self.life.closeChapter')}
                </Button>
              )}
            </div>
            {chapter.theme && <p className="mt-1 text-muted-foreground">{chapter.theme}</p>}
            {chapter.goals.length > 0 && <p className="mt-1 text-muted-foreground">{chapter.goals.join(' · ')}</p>}
          </div>
        ))}
        <div className="flex gap-2">
          <input
            data-testid="self-life-chapter-input"
            className="h-8 flex-1 rounded-md border px-2 text-xs"
            placeholder={t('self.life.newChapterPlaceholder')}
            value={chapterTitle}
            onChange={(event) => setChapterTitle(event.target.value)}
          />
          <Button type="button" size="sm" data-testid="self-life-open-chapter" disabled={!chapterTitle.trim() || bookAction.isPending} onClick={openChapter}>
            {t('self.life.openChapter')}
          </Button>
        </div>
        {activeChapter && activeChapter.summary && (
          <p className="text-xs text-muted-foreground">{activeChapter.summary}</p>
        )}
      </div>

      <div className="space-y-2 border-t pt-3">
        <p className="text-sm font-medium">{t('self.life.threadsTitle')}</p>
        {book.threads.length === 0 && <p className="text-xs text-muted-foreground">{t('self.life.threadsEmpty')}</p>}
        {book.threads.map((thread: LifeThread) => (
          <div key={thread.id} className="rounded-md border p-2 text-xs" data-testid={`self-life-thread-${thread.id}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">{thread.title} · {statusLabel(thread.status)}</span>
              <span className="flex flex-wrap gap-1">
                {thread.status === 'setup' && (
                  <Button type="button" variant="outline" size="sm" data-testid="self-life-advance-thread" onClick={() => void run({ type: 'advance-thread', threadId: thread.id })}>
                    {t('self.life.advanceThread')}
                  </Button>
                )}
                {(thread.status === 'setup' || thread.status === 'developing') && (
                  <>
                    <Button type="button" variant="outline" size="sm" data-testid="self-life-payoff-thread" onClick={() => void run({ type: 'resolve-thread', threadId: thread.id })}>
                      {t('self.life.payoffThread')}
                    </Button>
                    <Button type="button" variant="outline" size="sm" data-testid="self-life-drop-thread" onClick={() => void run({ type: 'resolve-thread', threadId: thread.id, payoff: false })}>
                      {t('self.life.dropThread')}
                    </Button>
                  </>
                )}
              </span>
            </div>
            {thread.promise && <p className="mt-1 text-muted-foreground">{thread.promise}</p>}
          </div>
        ))}
        <div className="flex gap-2">
          <input
            data-testid="self-life-thread-input"
            className="h-8 flex-1 rounded-md border px-2 text-xs"
            placeholder={t('self.life.newThreadPlaceholder')}
            value={threadTitle}
            onChange={(event) => setThreadTitle(event.target.value)}
          />
          <Button type="button" size="sm" data-testid="self-life-add-thread" disabled={!threadTitle.trim() || bookAction.isPending} onClick={addThread}>
            {t('self.life.addThread')}
          </Button>
        </div>
      </div>

      <div className="space-y-2 border-t pt-3">
        <p className="text-sm font-medium">{t('self.life.eventsTitle')}</p>
        {book.events.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t('self.life.eventsEmpty')}</p>
        ) : (
          <ul className="space-y-1 text-xs text-muted-foreground">
            {book.events.slice(-10).reverse().map((event) => (
              <li key={event.id}>{event.summary}</li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-2 border-t pt-3" data-testid="self-life-decisions">
        <p className="text-sm font-medium">{t('self.life.decisionsTitle')}</p>
        {recentDecisions.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t('self.life.decisionsEmpty')}</p>
        ) : (
          <ul className="space-y-1 text-xs text-muted-foreground">
            {recentDecisions.map((entry) => (
              <li key={entry.id}>
                {t(DECISION_ACTION_KEYS[entry.actionId])} · {t(DECISION_OUTCOME_KEYS[entry.outcome])}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
