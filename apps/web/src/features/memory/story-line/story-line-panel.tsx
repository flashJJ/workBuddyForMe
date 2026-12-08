'use client';

import * as React from 'react';
import type { StoryEventView, StoryThread } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, Spinner } from '@/components/common/state';
import { useToast } from '@/components/common/toast';
import { errorText } from '@/lib/i18n/resolve-error';
import { useI18n } from '@/lib/i18n/use-i18n';
import { StoryEventCard } from './story-event-card';
import { StoryThreadList } from './story-thread-list';
import {
  useStoryEvents,
  useStoryMutations,
  useStoryThreads,
  type StoryFilters,
} from './use-story-line';

const EMPTY_FILTERS: StoryFilters = { sourceType: '', threadId: '', keyword: '' };

export function StoryLinePanel() {
  const { t } = useI18n();
  const toast = useToast();
  const [enabled, setEnabled] = React.useState(false);
  const [filters, setFilters] = React.useState(EMPTY_FILTERS);
  const [threadStatus, setThreadStatus] = React.useState<'' | 'open' | 'closed'>('');
  const [cursor, setCursor] = React.useState<string | undefined>();
  const [events, setEvents] = React.useState<StoryEventView[]>([]);
  const [forgetting, setForgetting] = React.useState<StoryEventView | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const eventQuery = useStoryEvents(filters, enabled, cursor);
  const threadQuery = useStoryThreads(enabled, threadStatus);
  const mutations = useStoryMutations();
  const busy = mutations.createThread.isPending || mutations.updateThread.isPending
    || mutations.setEventThread.isPending || mutations.forgetEvent.isPending;

  React.useEffect(() => {
    if (!eventQuery.data) return;
    setEvents((current) => cursor ? [...current, ...eventQuery.data.items] : eventQuery.data.items);
  }, [eventQuery.data, cursor]);

  function changeFilters(patch: Partial<StoryFilters>) {
    setCursor(undefined);
    setEvents([]);
    setFilters((current) => ({ ...current, ...patch }));
  }

  async function run(action: () => Promise<unknown>, success?: string) {
    setError(null);
    try {
      await action();
      if (success) toast.success(success);
    } catch (caught) {
      setError(errorText(caught, t, { fallback: 'storyLine.actionFailed', withDetail: true }));
    }
  }

  function forgetBody(action?: 'archive' | 'delete') {
    if (!forgetting) return;
    const event = forgetting;
    void run(() => mutations.forgetEvent.mutateAsync({
      eventId: event.id, expectedVersion: event.version, memoryAction: action,
    }), t('storyLine.forget.done')).then(() => setForgetting(null));
  }

  const threads = threadQuery.data?.items ?? [];
  return (
    <section className="rounded-lg border" data-testid="story-line-panel">
      <button type="button" className="w-full p-3 text-left text-sm font-medium"
        aria-expanded={enabled} onClick={() => setEnabled((value) => !value)}>
        {t('storyLine.title')}
        <span className="ml-2 text-xs font-normal text-muted-foreground">{t('storyLine.description')}</span>
      </button>
      {enabled ? <div className="space-y-3 border-t p-3">
        <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-3">
          <select className="rounded-md border bg-transparent px-2 py-1 text-xs"
            aria-label={t('storyLine.filter.sourceAll')} value={filters.sourceType}
            onChange={(event) => changeFilters({ sourceType: event.target.value as StoryFilters['sourceType'] })}>
            <option value="">{t('storyLine.filter.sourceAll')}</option>
            <option value="meeting">{t('storyLine.filter.meeting')}</option>
            <option value="performance">{t('storyLine.filter.performance')}</option>
          </select>
          <select className="min-w-0 rounded-md border bg-transparent px-2 py-1 text-xs"
            aria-label={t('storyLine.filter.threadAll')} value={filters.threadId}
            onChange={(event) => changeFilters({ threadId: event.target.value })}>
            <option value="">{t('storyLine.filter.threadAll')}</option>
            {threads.map((thread) => <option key={thread.id} value={thread.id}>{thread.title}</option>)}
          </select>
          <input className="min-w-0 rounded-md border bg-transparent px-2 py-1 text-xs"
            value={filters.keyword} placeholder={t('storyLine.filter.keyword')}
            onChange={(event) => changeFilters({ keyword: event.target.value })} />
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          {(['', 'open', 'closed'] as const).map((status) => (
            <Button key={status || 'all'} size="sm" variant={threadStatus === status ? 'default' : 'outline'}
              onClick={() => setThreadStatus(status)}>
              {status === '' ? t('storyLine.filter.threadAll') : status === 'open'
                ? t('storyLine.filter.open') : t('storyLine.filter.closed')}
            </Button>
          ))}
        </div>
        {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
        <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_240px]">
          <section className="min-w-0 space-y-2">
            {eventQuery.isLoading && <Spinner />}
            {eventQuery.isError && <ErrorState message={t('storyLine.loadError')}
              onRetry={() => void eventQuery.refetch()} />}
            {!eventQuery.isLoading && events.length === 0 ? (
              <EmptyState title={t('storyLine.event.emptyTitle')}
                description={t('storyLine.event.emptyDescription')} />
            ) : null}
            {events.map((event) => (
              <StoryEventCard key={event.id} event={event} threads={threads} busy={busy}
                onLink={(target, threadId) => void run(() => mutations.setEventThread.mutateAsync({
                  eventId: target.id, threadId, expectedVersion: target.version,
                }), t('storyLine.updated'))}
                onForget={setForgetting} />
            ))}
            {eventQuery.data?.nextCursor ? (
              <Button size="sm" variant="outline" disabled={eventQuery.isFetching}
                onClick={() => setCursor(eventQuery.data?.nextCursor ?? undefined)}>
                {eventQuery.isFetching ? t('storyLine.event.loadingMore') : t('storyLine.event.loadMore')}
              </Button>
            ) : null}
          </section>
          <StoryThreadList threads={threads} filter={threadStatus} busy={busy}
            onCreate={(title) => void run(() => mutations.createThread.mutateAsync(title), t('storyLine.created'))}
            onToggle={(thread: StoryThread) => void run(() => mutations.updateThread.mutateAsync({
              id: thread.id, expectedVersion: thread.version,
              status: thread.status === 'open' ? 'closed' : 'open',
            }), t('storyLine.updated'))} />
        </div>
      </div> : null}
      {forgetting ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md space-y-3 rounded-lg border bg-ui-card p-4">
            <h3 className="text-sm font-medium">{t(forgetting.sourceType === 'meeting'
              ? 'storyLine.forget.meetingTitle' : 'storyLine.forget.performanceTitle')}</h3>
            <p className="text-xs text-muted-foreground">{t(forgetting.sourceType === 'meeting'
              ? 'storyLine.forget.meetingDescription' : 'storyLine.forget.performanceDescription')}</p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setForgetting(null)}>{t('storyLine.forget.cancel')}</Button>
              {forgetting.sourceType === 'meeting' ? <>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => forgetBody('archive')}>
                  {t('storyLine.forget.archive')}
                </Button>
                <Button size="sm" variant="destructive" disabled={busy} onClick={() => forgetBody('delete')}>
                  {t('storyLine.forget.delete')}
                </Button>
              </> : <Button size="sm" variant="destructive" disabled={busy} onClick={() => forgetBody()}>
                {t('storyLine.event.forget')}
              </Button>}
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
