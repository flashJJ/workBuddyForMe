'use client';

import * as React from 'react';
import { useI18n } from '@/lib/i18n/use-i18n';
import { MeetingKnowledgeRefs, MeetingRecallStatus, MeetingStoryRefs } from '../memory';
import type { MeetingRoomState } from '../use-meeting-room';

interface MeetingRoomTranscriptProps {
  messages: MeetingRoomState['messages'];
  members: MeetingRoomState['members'];
  speaking: MeetingRoomState['speaking'];
  recall: MeetingRoomState['recall'];
  sourceHighlight: { memoryId: string; seq: number | null } | null;
  transcriptRef: React.RefObject<HTMLDivElement | null>;
  knowledgeGrant?: import('@wbfm/shared/types').MeetingKnowledgeGrant | null;
}

/** 会议转录、流式发言和检索阶段；滚动位置仍由 MeetingRoom 控制。 */
export function MeetingRoomTranscript(props: MeetingRoomTranscriptProps) {
  const { t } = useI18n();
  const { messages, members, speaking, recall, sourceHighlight, transcriptRef, knowledgeGrant } = props;
  const memberName = (id: string | null, fallback: string) =>
    members.find((member) => member.id === id)?.name ?? fallback;
  return (
    <div ref={transcriptRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto rounded-lg border bg-ui-card p-3 sm:p-4"
      data-testid="meeting-transcript">
      {messages.map((message) => (
        <div key={message.id}
          className={`${message.speakerKind === 'user' ? 'text-right' : 'text-left'} ${
            sourceHighlight?.seq === message.seq ? 'rounded bg-teal-500/10 ring-1 ring-teal-500/40' : ''}`}
          data-seq={message.seq}
          data-memory-source={sourceHighlight?.seq === message.seq ? sourceHighlight.memoryId : undefined}>
          <div className="mb-0.5 text-[10px] text-muted-foreground">
            {message.speakerKind === 'user' ? t('meeting.room.you')
              : memberName(message.speakerId, message.speakerName)}
          </div>
          <div className={`inline-block max-w-[80%] whitespace-pre-wrap rounded-lg px-3 py-1.5 text-sm ${
            message.speakerKind === 'user' ? 'bg-teal-600 text-white' : 'bg-muted'
          } ${message.truncated ? 'border-l-2 border-amber-400' : ''}`}>
            {message.content}
            {message.speakerKind === 'assistant' && <>
              <MeetingStoryRefs refs={message.storyRefs} />
              <MeetingKnowledgeRefs refs={message.knowledgeRefs} grant={knowledgeGrant} />
            </>}
          </div>
        </div>
      ))}
      {speaking && (
        <div className="text-left" data-testid="meeting-speaking">
          <div className="mb-0.5 text-[10px] text-teal-500">
            {memberName(speaking.speakerId, '')} · {t('meeting.room.speaking')}
          </div>
          <div className="inline-block max-w-[80%] whitespace-pre-wrap rounded-lg border border-teal-400/40 px-3 py-1.5 text-sm">
            {speaking.text || '…'}
            {recall?.speakerId === speaking.speakerId && (
              <MeetingRecallStatus phase={recall.phase} knowledge={recall.kind === 'knowledge'} />
            )}
          </div>
        </div>
      )}
      {!speaking && recall && (
        <div className="text-left" data-testid="meeting-recall-row">
          <div className="mb-0.5 text-[10px] text-muted-foreground">
            {memberName(recall.speakerId, '')}
          </div>
          <MeetingRecallStatus phase={recall.phase} knowledge={recall.kind === 'knowledge'} />
        </div>
      )}
    </div>
  );
}
