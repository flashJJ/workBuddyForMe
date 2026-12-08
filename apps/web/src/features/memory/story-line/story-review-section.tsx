'use client';

import * as React from 'react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/common/state';
import { useToast } from '@/components/common/toast';
import { errorText } from '@/lib/i18n/resolve-error';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useAssistants } from '@/lib/hooks/assistant';
import { StoryReviewCard } from './story-review-card';
import {
  currentWeekKey,
  useStoryReviewMutations,
  useStoryReviews,
} from './use-story-reviews';

export function StoryReviewSection({ enabled }: { enabled: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const assistants = useAssistants();
  const [assistantId, setAssistantId] = React.useState('');
  const [weekKey, setWeekKey] = React.useState(currentWeekKey);
  const [error, setError] = React.useState<string | null>(null);
  const requestSeq = React.useRef(0);
  const currentContext = React.useRef({ assistantId, weekKey });
  currentContext.current = { assistantId, weekKey };

  React.useEffect(() => {
    if (!assistantId && assistants.data?.[0]?.id) setAssistantId(assistants.data[0].id);
  }, [assistantId, assistants.data]);

  const query = useStoryReviews(assistantId, weekKey, enabled);
  const mutations = useStoryReviewMutations(assistantId, weekKey);
  const busy = mutations.generate.isPending || mutations.update.isPending || mutations.action.isPending;
  const staleAfterFailure = Boolean(query.error || query.failureReason);
  const items = query.data?.items ?? [];
  const current = items.find((review) => ['generating', 'draft', 'confirmed'].includes(review.status))
    ?? items.find((review) => review.status === 'failed')
    ?? items[0];
  const history = items.filter((review) => review.id !== current?.id);
  if (!enabled) return null;

  async function run(action: () => Promise<unknown>): Promise<boolean> {
    const seq = ++requestSeq.current;
    const requestContext = { assistantId, weekKey };
    const isCurrent = () => seq === requestSeq.current
      && requestContext.assistantId === currentContext.current.assistantId
      && requestContext.weekKey === currentContext.current.weekKey;
    setError(null);
    try {
      await action();
      if (isCurrent()) toast.success(t('storyLine.review.done'));
      return true;
    } catch (caught) {
      if (isCurrent()) {
        setError(errorText(caught, t, { fallback: 'storyLine.actionFailed', withDetail: true }));
      }
      return false;
    }
  }

  return (
    <section className="min-w-0 space-y-3 rounded-lg border p-3" data-testid="story-review-section">
      <div>
        <h3 className="text-sm font-medium">{t('storyLine.review.title')}</h3>
        <p className="mt-1 text-xs text-muted-foreground">{t('storyLine.review.description')}</p>
      </div>
      <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="min-w-0 text-xs">
          <span className="mb-1 block text-muted-foreground">{t('storyLine.review.assistant')}</span>
          <select className="w-full min-w-0 rounded-md border bg-transparent px-2 py-1"
            value={assistantId} onChange={(event) => setAssistantId(event.target.value)}>
            {assistants.data?.map((assistant) => (
              <option key={assistant.id} value={assistant.id}>{assistant.name}</option>
            ))}
          </select>
        </label>
        <label className="min-w-0 text-xs">
          <span className="mb-1 block text-muted-foreground">{t('storyLine.review.week')}</span>
          <input type="date" className="w-full min-w-0 rounded-md border bg-transparent px-2 py-1"
            value={weekKey} onChange={(event) => setWeekKey(event.target.value)} />
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy || staleAfterFailure || !assistantId || !weekKey}
          onClick={() => void run(() => mutations.generate.mutateAsync())}>
          {busy ? t('storyLine.review.generating') : current
            ? t('storyLine.review.retry') : t('storyLine.review.generate')}
        </Button>
        <Button size="sm" variant="outline" disabled={query.isFetching}
          onClick={() => void query.refetch()}>{t('storyLine.review.refresh')}</Button>
      </div>
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
      {query.isLoading ? <Spinner /> : null}
      {staleAfterFailure ? <p role="alert" className="text-xs text-destructive">{t('storyLine.loadError')}</p> : null}
      {!query.isLoading && !staleAfterFailure && items.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t('storyLine.review.empty')}</p>
      ) : null}
      {current ? <StoryReviewCard key={current.id} review={current} busy={busy}
        uncertain={staleAfterFailure && current.status !== 'invalidated'}
        onSave={(title, content) => run(() => mutations.update.mutateAsync({
          reviewId: current.id, title, content, expectedVersion: current.version,
        }))}
        onAction={(action) => run(() => mutations.action.mutateAsync({
          reviewId: current.id, action, expectedVersion: current.version,
        }))} /> : null}
      {history.length > 0 ? <details className="min-w-0 text-xs">
        <summary className="cursor-pointer">{t('storyLine.review.history')} ({history.length})</summary>
        <div className="mt-2 space-y-2">
          {history.map((review) => <StoryReviewCard key={review.id} review={review} busy={busy}
            uncertain={staleAfterFailure && review.status !== 'invalidated'}
            onSave={() => Promise.resolve(false)}
            onAction={() => Promise.resolve(false)} />)}
        </div>
      </details> : null}
    </section>
  );
}
