import type { RecalledMemory } from '../../memory/memory-service-types';

export interface MeetingMemoryReaderParams {
  meetingId: string;
  topic: string;
  speakerId: string;
  memberIds: string[];
  userAnchor: string;
  recentTranscript: string[];
  signal?: AbortSignal;
}

export interface MeetingMemoryLayer {
  key: 'personal' | 'recentMeetings' | 'relationships' | 'decisions';
  title: string;
  memories: RecalledMemory[];
}

export interface MeetingMemoryProjection {
  block: string | null;
  memories: RecalledMemory[];
  layers: MeetingMemoryLayer[];
  degraded: boolean;
}

export interface MeetingMemoryReader {
  read(params: MeetingMemoryReaderParams): Promise<MeetingMemoryProjection>;
}

export const EMPTY_MEETING_MEMORY_PROJECTION: MeetingMemoryProjection = {
  block: null,
  memories: [],
  layers: [],
  degraded: false,
};
