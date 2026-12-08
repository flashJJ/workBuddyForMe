'use client';

import * as React from 'react';
import type { StoryThread, StoryThreadStatus } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';

interface Props {
  threads: StoryThread[];
  filter: '' | StoryThreadStatus;
  busy: boolean;
  onCreate: (title: string) => void;
  onToggle: (thread: StoryThread) => void;
}

export function StoryThreadList({ threads, filter, busy, onCreate, onToggle }: Props) {
  const { t } = useI18n();
  const [title, setTitle] = React.useState('');
  const visible = threads.filter((thread) => !filter || thread.status === filter);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed || busy) return;
    onCreate(trimmed);
    setTitle('');
  }

  return (
    <aside className="min-w-0 space-y-2" aria-label={t('storyLine.threads.title')}>
      <h3 className="text-sm font-medium">{t('storyLine.threads.title')}</h3>
      <form className="flex gap-2" onSubmit={submit}>
        <input
          className="min-w-0 flex-1 rounded-md border bg-transparent px-2 py-1 text-xs"
          value={title}
          maxLength={80}
          placeholder={t('storyLine.threads.placeholder')}
          onChange={(event) => setTitle(event.target.value)}
        />
        <Button type="submit" size="sm" variant="outline" disabled={busy || !title.trim()}>
          {t('storyLine.threads.create')}
        </Button>
      </form>
      {visible.length === 0 ? <p className="text-xs text-muted-foreground">{t('storyLine.threads.empty')}</p> : null}
      <div className="space-y-2">
        {visible.map((thread) => (
          <div key={thread.id} className="min-w-0 rounded-md border p-2" data-testid="story-thread">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="break-words text-xs font-medium">{thread.title}</p>
                <p className="text-[11px] text-muted-foreground">{thread.status}</p>
              </div>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => onToggle(thread)}>
                {t(thread.status === 'open' ? 'storyLine.threads.close' : 'storyLine.threads.reopen')}
              </Button>
            </div>
            {thread.lastEventAt ? (
              <p className="mt-1 text-[11px] text-muted-foreground">
                {t('storyLine.threads.lastEvent', { date: new Date(thread.lastEventAt).toLocaleDateString() })}
              </p>
            ) : null}
            {thread.sourceSceneIds.length > 0 ? (
              <p className="text-[11px] text-muted-foreground">
                {t('storyLine.threads.legacyScenes', { count: thread.sourceSceneIds.length })}
              </p>
            ) : null}
          </div>
        ))}
      </div>
    </aside>
  );
}
