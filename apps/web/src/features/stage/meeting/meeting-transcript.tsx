'use client';

import * as React from 'react';
import { useI18n } from '@/lib/i18n/use-i18n';
import type { StageCastMember } from '@wbfm/shared/schemas';
import type { MeetingMessageRecord, MeetingRecallPhase } from '@wbfm/shared/types';
import type { QueuedMeetingTurn } from './meeting-outbox';
import { MeetingKnowledgeRefs, MeetingRecallStatus, MeetingStoryRefs } from '@/features/meetings/memory';

interface Props {
  messages: MeetingMessageRecord[];
  delta: { speakerId: string; text: string } | null;
  recall: { speakerId: string; phase: MeetingRecallPhase; kind?: 'story' | 'knowledge' } | null;
  queued: QueuedMeetingTurn[];
  cast: StageCastMember[];
  onRemove: (key: string) => void;
}

export function MeetingTranscript({ messages, delta, recall, queued, cast, onRemove }: Props) {
  const { t } = useI18n();
  const memberName = (id: string | null) =>
    id ? cast.find((member) => member.refId === id)?.displayName ?? id : t('meeting.room.you');
  return (
    <div className="meeting-transcript max-h-28 space-y-1 overflow-y-auto rounded-lg bg-black/35 p-2 text-[11px] text-white/85">
      {messages.slice(-4).map((message) => (
        <div key={message.id} data-meeting-seq={message.seq}>
          <span className="mr-1 text-white/45">{memberName(message.speakerId)}:</span>
          {message.content}
          <MeetingStoryRefs refs={message.storyRefs} compact />
          <MeetingKnowledgeRefs refs={message.knowledgeRefs} compact />
        </div>
      ))}
      {delta && (
        <div data-testid="meeting-delta">
          <span className="mr-1 text-white/45">{memberName(delta.speakerId)}:</span>
          {delta.text}
          {recall?.speakerId === delta.speakerId && (
            <MeetingRecallStatus phase={recall.phase} knowledge={recall.kind === 'knowledge'} />
          )}
        </div>
      )}
      {!delta && recall && (
        <div data-testid="meeting-stage-recall">
          <span className="mr-1 text-white/45">{memberName(recall.speakerId)}:</span>
          <MeetingRecallStatus phase={recall.phase} knowledge={recall.kind === 'knowledge'} />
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
