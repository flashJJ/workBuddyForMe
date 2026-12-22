import { vi } from 'vitest';
import type { MeetingMessageRecord } from '@wbfm/shared/types';
import type { StageCastMember } from '@wbfm/shared/schemas';
import type { StageVoice } from '../../voice/use-stage-voice';

export const CAST: StageCastMember[] = [
  { slot: 'left', kind: 'assistant', refId: 'a', displayName: 'A', avatarModelId: 'vrm:a', expression: 'neutral' },
  { slot: 'right', kind: 'assistant', refId: 'b', displayName: 'B', avatarModelId: 'vrm:b', expression: 'neutral' },
];

export function message(seq: number, speakerId = 'a'): MeetingMessageRecord {
  return {
    id: `m${seq}`, meetingId: 'meeting', seq, speakerKind: 'assistant', speakerId,
    speakerName: speakerId, content: `line ${seq}`, emotionTag: null,
    createdAt: new Date(0).toISOString(),
  };
}

export function voiceMock(): StageVoice & { speak: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> } {
  return {
    speak: vi.fn(async () => 'played' as const),
    stop: vi.fn(),
    unlock: vi.fn(),
    speaking: false,
    getLevel: () => 0,
  };
}
