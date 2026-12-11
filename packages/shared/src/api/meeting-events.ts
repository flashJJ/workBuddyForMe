import type { MeetingMode, MeetingStatus } from '../schemas/work/meeting';
import type { MeetingMessageRecord, MeetingRecallPhase } from '../types/meeting';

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
  /** v7.1：仅轻量阶段；不携带查询参数、故事正文或来源明细。 */
  meeting_story_recall: {
    meetingId: string;
    speakerId: string;
    phase: MeetingRecallPhase;
    /** v7.3：复用阶段通道区分知识检索；旧客户端忽略，缺省按 story。 */
    kind?: 'story' | 'knowledge';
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
    state: 'running' | 'idle' | 'stopped' | 'interrupted';
  };
}
