'use client';

import * as React from 'react';
import Link from 'next/link';
import type { Assistant, MeetingMemoryCandidate } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';

export function MeetingMemoryCandidateRow({
  candidate,
  members,
  assistants,
  busy,
  onEdit,
  onDiscard,
}: {
  candidate: MeetingMemoryCandidate;
  members: Array<{ id: string; name: string; missing?: boolean }>;
  assistants: Assistant[];
  busy: boolean;
  onEdit: (patch: { content?: string; selected?: boolean; recipientIds?: string[] }) => Promise<void>;
  onDiscard: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [editing, setEditing] = React.useState(false);
  const [content, setContent] = React.useState(candidate.content);
  const [saving, setSaving] = React.useState(false);
  const confirmed = candidate.status === 'confirmed';
  const discarded = candidate.status === 'discarded';
  const available = members.filter((member) => !member.missing);
  const memoryEnabled = new Map(assistants.map((assistant) => [assistant.id, assistant.memoryEnabled]));

  const save = async () => {
    setSaving(true);
    try {
      await onEdit({ content: content.trim() || candidate.content });
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <article
      className="space-y-2 rounded border p-2 text-xs"
      data-testid="meeting-memory-candidate"
      data-status={candidate.status}
    >
      <div className="flex flex-wrap items-center gap-2">
        {candidate.status === 'ready' && (
          <input
            type="checkbox"
            checked={candidate.selected}
            aria-label={t('meeting.memory.selectCandidate')}
            onChange={(event) => void onEdit({ selected: event.target.checked })}
          />
        )}
        <span className="rounded bg-muted px-1.5 py-0.5">
          {t(`meeting.memory.event.${candidate.eventType}` as never)}
        </span>
        <span className="text-muted-foreground">
          {t('meeting.memory.confidence', { value: Math.round(candidate.confidence * 100) })}
        </span>
        <span className="ml-auto text-muted-foreground">
          {t(`meeting.memory.status.${candidate.status}` as never)}
        </span>
      </div>

      {editing ? (
        <textarea
          className="min-h-16 w-full rounded border bg-ui-control p-2"
          value={content}
          maxLength={500}
          onChange={(event) => setContent(event.target.value)}
        />
      ) : (
        <p className="whitespace-pre-wrap text-sm">{candidate.content}</p>
      )}

      <div className="flex flex-wrap gap-2">
        {available.map((member) => {
          const checked = candidate.recipientIds.includes(member.id);
          const memoryOff = memoryEnabled.get(member.id) !== true;
          return (
            <label key={member.id} className="flex items-center gap-1 text-[11px]">
              <input
                type="checkbox"
                checked={checked}
                disabled={candidate.status !== 'ready' || busy || (memoryOff && !checked)}
                title={memoryOff && checked ? t('meeting.memory.removeDisabledRecipient') : undefined}
                onChange={() => {
                  const next = checked
                    ? candidate.recipientIds.filter((id) => id !== member.id)
                    : [...candidate.recipientIds, member.id];
                  if (next.length > 0) void onEdit({ recipientIds: next });
                }}
              />
              {member.name}
            </label>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
        {candidate.evidence.map((item, index) => (
          <span key={`${item.type}:${item.refId}:${index}`}>
            {item.type === 'meeting_message' && item.seq
              ? t('meeting.memory.sourceMessage', { seq: item.seq })
              : t('meeting.memory.sourceConclusion')}
          </span>
        ))}
        {confirmed && candidate.confirmedMemoryId && (
          <Link className="text-teal-600 hover:underline" href="/settings#panel-memory">
            {t('meeting.memory.viewInMemory')}
          </Link>
        )}
      </div>

      {candidate.status === 'ready' && (
        <div className="flex gap-2">
          {editing ? (
            <Button size="sm" variant="outline" disabled={saving} onClick={() => void save()}>
              {t('meeting.memory.save')}
            </Button>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
              {t('meeting.memory.edit')}
            </Button>
          )}
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void onDiscard()}>
            {t('meeting.memory.discard')}
          </Button>
        </div>
      )}
      {discarded && <p className="text-[11px] text-muted-foreground">{t('meeting.memory.discardedHint')}</p>}
    </article>
  );
}
