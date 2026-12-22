/** 会议室 Hook 状态契约与初始值（批次 24 从 use-meeting-room.ts 外提，守 260 行预警） */
import type { MeetingDetailView, MeetingMessageRecord, MeetingRecallPhase } from '@wbfm/shared/types';
import type { MeetingTurnSnapshot } from '@/lib/api/meeting-view';

export interface MeetingRoomState {
  meeting: MeetingDetailView['meeting'] | null;
  members: MeetingDetailView['members'];
  messages: MeetingMessageRecord[];
  speaking: { speakerId: string; text: string } | null;
  recall: { speakerId: string; phase: MeetingRecallPhase; kind?: 'story' | 'knowledge' } | null;
  loading: boolean;
  snapshotReady: boolean;
  turn: MeetingTurnSnapshot | null;
  connection: 'connecting' | 'live' | 'retrying' | 'offline';
}

export function createInitialMeetingRoomState(): MeetingRoomState {
  return {
    meeting: null,
    members: [],
    messages: [],
    speaking: null,
    recall: null,
    loading: true,
    snapshotReady: false,
    turn: null,
    connection: 'connecting',
  };
}
