import type { MeetingMode, MeetingStatus } from '../schemas/work/meeting';
import type { MeetingMessageRecord } from '../types/meeting';

/** v6.19：会议 SSE 载荷独立模块，避免通用 sse.ts 超过行数门禁。 */
export interface MeetingSsePayloadMap {
  meeting_turn: {
    meetingId: string;
    mode: MeetingMode;
    speakerIds: string[];
    autoRounds: number;
    turnIndex?: number;
  };
  meeting_delta: {
    meetingId: string;
    speakerId: string;
    content: string;
  };
  meeting_message: {
    meetingId: string;
    message: MeetingMessageRecord;
  };
  meeting_status: {
    meetingId: string;
    status: MeetingStatus;
    mode: MeetingMode;
    autoRounds: number;
  };
  meeting_turn_state: {
    meetingId: string;
    turnId: string;
    revision: number;
    state: 'running' | 'idle' | 'stopped';
  };
}
