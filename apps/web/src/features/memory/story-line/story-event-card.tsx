'use client';

import * as React from 'react';
import type { StoryEventView, StoryThread } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';

interface Props {
  event: StoryEventView;
  threads: StoryThread[];
  busy: boolean;
  onLink: (event: StoryEventView, threadId: string | null) => void;
  onForget: (event: StoryEventView) => void;
}

export function StoryEventCard({ event, threads, busy, onLink, onForget }: Props) {
  const { t } = useI18n();
  const [showEvidence, setShowEvidence] = React.useState(false);
  const isMeeting = event.sourceType === 'meeting';
  const memoryUnavailable = event.memoryStatus === 'missing';
  const statusNotice = !event.sourceAvailable
    ? t('storyLine.event.unavailable')
    : memoryUnavailable
      ? t('storyLine.event.memoryMissing')
      : event.memoryStatus === 'archived'
        ? t('storyLine.event.memoryArchived')
        : event.memoryStatus === 'superseded'
          ? t('storyLine.event.memorySuperseded')
          : null;

  return (
    <article className="min-w-0 space-y-2 rounded-lg border p-3" data-testid="story-event">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
            <span className="rounded bg-muted px-1.5 py-0.5">
              {t(isMeeting ? 'storyLine.event.meeting' : 'storyLine.event.performance')}
            </span>
            <time dateTime={event.occurredAt}>{new Date(event.occurredAt).toLocaleString()}</time>
            {event.threadId ? null : <span>{t('storyLine.event.noThread')}</span>}
          </div>
          <h3 className="mt-1 break-words text-sm font-medium">{event.title}</h3>
        </div>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => onForget(event)}>
          {t('storyLine.event.forget')}
        </Button>
      </div>

      {isMeeting && event.memoryContent && !memoryUnavailable ? (
        <p className="whitespace-pre-wrap break-words text-xs leading-relaxed">{event.memoryContent}</p>
      ) : null}
      {statusNotice ? <p className="text-xs text-amber-600" role="status">{statusNotice}</p> : null}
      {event.cliffhanger ? (
        <p className="break-words text-xs text-muted-foreground">↳ {event.cliffhanger}</p>
      ) : null}
      {event.recipients.length > 0 ? (
        <p className="break-all text-[11px] text-muted-foreground">
          {t('storyLine.event.recipients', { ids: event.recipients.join(', ') })}
        </p>
      ) : null}

      {isMeeting && event.sources?.length ? (
        <div className="space-y-1 text-[11px] text-muted-foreground">
          <button type="button" className="underline" onClick={() => setShowEvidence((value) => !value)}>
            {t(showEvidence ? 'storyLine.event.hideEvidence' : 'storyLine.event.showEvidence')}
          </button>
          {event.sources.some((source) => source.missingEvidenceCount > 0) ? (
            <span className="ml-2 text-amber-600">
              {t('storyLine.event.evidenceMissing', {
                count: event.sources.reduce((sum, source) => sum + source.missingEvidenceCount, 0),
              })}
            </span>
          ) : null}
          {showEvidence ? event.sources.map((source) => (
            <p key={`${source.meetingId}:${source.sourceEventKey}`} className="break-all">
              {source.eventType} · {source.sourceEventId} · {source.evidence.length}
            </p>
          )) : null}
        </div>
      ) : null}

      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <select
          className="min-w-0 max-w-full flex-1 rounded-md border bg-transparent px-2 py-1 text-xs"
          aria-label={t('storyLine.event.link')}
          value={event.threadId ?? ''}
          disabled={busy}
          onChange={(change) => onLink(event, change.target.value || null)}
        >
          <option value="">{t('storyLine.event.noThread')}</option>
          {threads.map((thread) => (
            <option key={thread.id} value={thread.id}>{thread.title}</option>
          ))}
        </select>
        {event.threadId ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => onLink(event, null)}>
            {t('storyLine.event.unlink')}
          </Button>
        ) : null}
      </div>
    </article>
  );
}
