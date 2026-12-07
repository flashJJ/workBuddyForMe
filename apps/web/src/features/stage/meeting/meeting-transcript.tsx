'use client';

import * as React from 'react';
import { useI18n } from '@/lib/i18n/use-i18n';
import type { StageCastMember } from '@wbfm/shared/schemas';
import type { MeetingMessageRecord } from '@wbfm/shared/types';
import type { QueuedMeetingTurn } from './meeting-outbox';

interface Props {
  messages: MeetingMessageRecord[];
  delta: { speakerId: string; text: string } | null;
  queued: QueuedMeetingTurn[];
  cast: StageCastMember[];
  onRemove: (key: string) => void;
}

export function MeetingTranscript({ messages, delta, queued, cast, onRemove }: Props) {
  const { t } = useI18n();
  const memberName = (id: string | null) =>
    id ? cast.find((member) => member.refId === id)?.displayName ?? id : t('meeting.room.you');
  return (
    <div className="meeting-transcript max-h-28 space-y-1 overflow-y-auto rounded-lg bg-black/35 p-2 text-[11px] text-white/85">
      {messages.slice(-4).map((message) => (
        <div key={message.id} data-meeting-seq={message.seq}>
          <span className="mr-1 text-white/45">{memberName(message.speakerId)}:</span>
          {message.content}
        </div>
      ))}
      {delta && (
        <div data-testid="meeting-delta">
          <span className="mr-1 text-white/45">{memberName(delta.speakerId)}:</span>
          {delta.text}
        </div>
      )}
      {queued.map((item) => (
        <div key={item.key} className="flex items-center justify-between text-amber-200/80" data-testid="meeting-queued">
          <span>{t('stage.meeting.queued')}: {item.content}</span>
          <button type="button" className="ml-2 underline" onClick={() => onRemove(item.key)}>
            {t('stage.meeting.remove')}
          </button>
        </div>
      ))}
    </div>
  );
}
