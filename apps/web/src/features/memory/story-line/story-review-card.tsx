'use client';

import * as React from 'react';
import type { StoryReview } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';

export function StoryReviewCard({
  review, busy, uncertain = false, onSave, onAction,
}: {
  review: StoryReview;
  busy: boolean;
  /** 重取失败时不能假定旧正文仍已授权，暂时遮蔽并禁止编辑/确认。 */
  uncertain?: boolean;
  onSave: (title: string, content: string) => Promise<boolean>;
  onAction: (action: 'confirm' | 'discard') => Promise<boolean>;
}) {
  const { t } = useI18n();
  const [editing, setEditing] = React.useState(false);
  const [title, setTitle] = React.useState(review.title);
  const [content, setContent] = React.useState(review.content);
  const [sourcesOpen, setSourcesOpen] = React.useState(false);
  const editable = !uncertain && (review.status === 'draft' || review.status === 'confirmed');
  const showsBody = !uncertain && (review.status === 'draft' || review.status === 'confirmed');

  React.useEffect(() => {
    setTitle(review.title);
    setContent(review.content);
    if (!editable) setEditing(false);
  }, [review.title, review.content, review.status, review.version, editable]);

  const hint = review.status === 'confirmed' ? 'storyLine.review.confirmedHint'
    : review.status === 'invalidated' ? 'storyLine.review.invalidHint'
      : review.status === 'discarded' ? 'storyLine.review.discardedHint'
        : review.status === 'failed' ? 'storyLine.review.failedHint'
          : 'storyLine.review.draftHint';

  return (
    <article className="min-w-0 space-y-2 rounded-md border p-3" data-testid="story-review">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded bg-muted px-2 py-0.5 text-[11px]">
          {t(`storyLine.review.status.${review.status}` as never)}
        </span>
        <span className="text-[11px] text-muted-foreground">v{review.version}</span>
        <Button size="sm" variant="ghost" aria-expanded={sourcesOpen}
          onClick={() => setSourcesOpen((value) => !value)}>
          {t(sourcesOpen ? 'storyLine.review.hideSources' : 'storyLine.review.showSources')}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {uncertain && review.status !== 'invalidated' ? t('storyLine.review.uncertainHint') : t(hint)}
      </p>
      {review.invalidReason ? <p className="text-xs text-destructive">{review.invalidReason}</p> : null}

      {editing ? <div className="space-y-2">
        <input aria-label={t('storyLine.review.current')} value={title} maxLength={160}
          className="w-full min-w-0 rounded-md border bg-transparent px-2 py-1 text-sm"
          onChange={(event) => setTitle(event.target.value)} />
        <textarea aria-label={t('storyLine.review.title')} value={content} maxLength={12000} rows={7}
          className="w-full min-w-0 rounded-md border bg-transparent px-2 py-1 text-xs"
          onChange={(event) => setContent(event.target.value)} />
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy || !title.trim() || !content.trim()}
            onClick={() => void onSave(title, content).then((ok) => { if (ok) setEditing(false); })}>
            {t('storyLine.review.save')}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setEditing(false)}>
            {t('storyLine.review.cancelEdit')}
          </Button>
        </div>
      </div> : showsBody ? <>
        {review.title ? <h4 className="break-words text-sm font-medium">{review.title}</h4> : null}
        {review.content ? <p className="whitespace-pre-wrap break-words text-xs leading-5">{review.content}</p> : null}
      </> : null}

      {sourcesOpen ? <div className="space-y-1 text-[11px] text-muted-foreground">
        <p>{t('storyLine.review.sources', { count: review.sources.length })}</p>
        <p className="break-all">{review.sources.map((source) => source.eventId).join(', ') || '—'}</p>
      </div> : null}

      <div className="flex flex-wrap gap-2">
        {editable && !editing ? <Button size="sm" variant="outline" disabled={busy}
          onClick={() => setEditing(true)}>{t('storyLine.review.edit')}</Button> : null}
        {review.status === 'draft' && !uncertain ? <Button size="sm" disabled={busy}
          onClick={() => void onAction('confirm')}>{t('storyLine.review.confirm')}</Button> : null}
        {['generating', 'draft', 'confirmed', 'invalidated'].includes(review.status) ? (
          <Button size="sm" variant="destructive" disabled={busy}
            onClick={() => void onAction('discard')}>{t('storyLine.review.discard')}</Button>
        ) : null}
      </div>
    </article>
  );
}
