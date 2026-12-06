import type { MeetingMessageRecord } from '@wbfm/shared/types';
import type { MeetingMode, MeetingStatus, StageSlot } from '@wbfm/shared/schemas';

export interface MeetingLiveState {
  status: MeetingStatus | 'connecting';
  mode: MeetingMode | null;
  autoRounds: number;
  turnBusy: boolean;
  stopping: boolean;
  messages: MeetingMessageRecord[];
  draftDelta: { speakerId: string; text: string } | null;
  acceptFinalMessages: boolean;
  lastTurnEventAt: number;
  /** 最近一次服务端 turn 编号；只在轮次变化时更新 */
  idleRevision: number;
}

export const MEETING_STAGE_MESSAGE_LIMIT = 12;

export function initialMeetingLiveState(): MeetingLiveState {
  return {
    status: 'connecting',
    mode: null,
    autoRounds: 0,
    turnBusy: false,
    stopping: false,
    messages: [],
    draftDelta: null,
    acceptFinalMessages: true,
    lastTurnEventAt: 0,
    idleRevision: 0,
  };
}

/** 历史回放与 live 共用 id/seq 去重；舞台只保留有界视图。 */
export function appendMeetingMessage(
  messages: MeetingMessageRecord[],
  message: MeetingMessageRecord,
  limit = MEETING_STAGE_MESSAGE_LIMIT,
): MeetingMessageRecord[] {
  if (messages.some((m) => m.id === message.id || m.seq === message.seq)) return messages;
  return [...messages, message].sort((a, b) => a.seq - b.seq).slice(-limit);
}

export type MeetingLiveAction =
  | { type: 'detail'; status: MeetingLiveState['status']; mode: MeetingMode | null; autoRounds: number; messages: MeetingMessageRecord[]; turnActive?: boolean; turnRevision?: number }
  | { type: 'message'; message: MeetingMessageRecord }
  | { type: 'delta'; speakerId: string; text: string }
  | { type: 'turn'; at?: number }
  | { type: 'turn_state'; state: 'running' | 'idle' | 'stopped'; revision?: number }
  | { type: 'status'; status: MeetingStatus; mode: MeetingMode; autoRounds: number }
  | { type: 'stopping'; value: boolean };

export function reduceMeetingLiveState(
  state: MeetingLiveState,
  action: MeetingLiveAction,
): MeetingLiveState {
  switch (action.type) {
    case 'detail':
      return {
        ...state,
        status: action.status,
        mode: action.mode,
        autoRounds: action.autoRounds,
        messages: action.messages.slice(-MEETING_STAGE_MESSAGE_LIMIT),
        turnBusy: Boolean(action.turnActive),
        idleRevision: action.turnRevision ?? state.idleRevision,
        stopping: false,
        draftDelta: null,
      };
    case 'message':
      return {
        ...state,
        messages: appendMeetingMessage(state.messages, action.message),
        draftDelta: null,
      };
    case 'delta':
      return { ...state, draftDelta: { speakerId: action.speakerId, text: action.text } };
    case 'turn':
      return {
        ...state,
        turnBusy: true,
        draftDelta: null,
        acceptFinalMessages: true,
        lastTurnEventAt: action.at ?? Date.now(),
      };
    case 'turn_state': {
      const revision = action.revision ?? (state.idleRevision + 1);
      if (revision < state.idleRevision) return state;
      return {
        ...state,
        turnBusy: action.state === 'running',
        stopping: false,
        idleRevision: action.revision ?? state.idleRevision,
        draftDelta: action.state === 'running' ? state.draftDelta : null,
        acceptFinalMessages: action.state !== 'stopped',
      };
    }
    case 'status':
      return {
        ...state,
        status: action.status,
        mode: action.mode,
        autoRounds: action.autoRounds,
        turnBusy: action.status === 'active' ? state.turnBusy : false,
        stopping: false,
        draftDelta: action.status === 'active' ? state.draftDelta : null,
      };
    case 'stopping':
      return { ...state, stopping: action.value };
    default:
      return state;
  }
}

export function slotForSpeaker(
  slotById: ReadonlyMap<string, StageSlot>,
  speakerId: string | null,
): StageSlot | null {
  return speakerId ? slotById.get(speakerId) ?? null : null;
}
