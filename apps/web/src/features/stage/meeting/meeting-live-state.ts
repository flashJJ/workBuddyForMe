import type { MeetingMessageRecord, MeetingRecallPhase } from '@wbfm/shared/types';
import type { MeetingMode, MeetingStatus, StageSlot } from '@wbfm/shared/schemas';
import {
  mergeMeetingMessages,
  mergeMeetingTurnSnapshot,
  shouldApplyMeetingTurnEvent,
  type MeetingTurnState,
} from '@/lib/api/meeting-view';

export interface MeetingLiveState {
  status: MeetingStatus | 'connecting';
  mode: MeetingMode | null;
  autoRounds: number;
  turnBusy: boolean;
  stopping: boolean;
  messages: MeetingMessageRecord[];
  draftDelta: { speakerId: string; text: string } | null;
  recall: { speakerId: string; phase: MeetingRecallPhase; kind?: 'story' | 'knowledge' } | null;
  acceptFinalMessages: boolean;
  lastTurnEventAt: number;
  /** 最近一次服务端 turn 编号；只在轮次变化时更新 */
  idleRevision: number;
  turnState: MeetingTurnState | null;
  /** 首次详情已成功；断线后需成功校准才允许继续发送。 */
  snapshotReady: boolean;
  needsCalibration: boolean;
  /** 首次详情失败：不是服务端 aborted，允许后续轮询恢复。 */
  loadError: boolean;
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
    recall: null,
    acceptFinalMessages: true,
    lastTurnEventAt: 0,
    idleRevision: 0,
    turnState: null,
    snapshotReady: false,
    needsCalibration: true,
    loadError: false,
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
  | { type: 'reset' }
  | { type: 'detail'; status: MeetingLiveState['status']; mode: MeetingMode | null; autoRounds: number; messages: MeetingMessageRecord[]; turnActive?: boolean; turnRevision?: number; turnState?: MeetingTurnState | null }
  | { type: 'message'; message: MeetingMessageRecord }
  | { type: 'delta'; speakerId: string; text: string }
  | { type: 'recall'; speakerId: string; phase: MeetingRecallPhase; kind?: 'story' | 'knowledge' }
  | { type: 'turn'; at?: number }
  | { type: 'turn_state'; state: Exclude<MeetingTurnState, null>; revision?: number }
  | { type: 'status'; status: MeetingStatus; mode: MeetingMode; autoRounds: number }
  | { type: 'stopping'; value: boolean }
  | { type: 'calibration'; needed: boolean }
  | { type: 'load_error'; value: boolean };

/** SSE 副作用必须在 dispatch 前同步判定；React state 在同一批帧内尚未重渲染。 */
export function shouldApplyMeetingTurnState(
  state: MeetingLiveState,
  event: { state: Exclude<MeetingTurnState, null>; revision?: number },
): boolean {
  return shouldApplyMeetingTurnEvent(
    state.snapshotReady || state.idleRevision > 0
      ? { active: state.turnBusy, revision: state.idleRevision, state: state.turnState }
      : null,
    event,
  );
}

export function reduceMeetingLiveState(
  state: MeetingLiveState,
  action: MeetingLiveAction,
): MeetingLiveState {
  switch (action.type) {
    case 'reset':
      return initialMeetingLiveState();
    case 'detail': {
      const terminal = state.status === 'finished' || state.status === 'aborted';
      const nextTerminal = action.status === 'finished' || action.status === 'aborted';
      // 已收到终态 SSE 后，较早发出的 active 详情不能让会议复活；但成功
      // 补拉本身仍完成校准，不能因状态未变而一直暂停后续操作。
      if (terminal && !nextTerminal) return { ...state, snapshotReady: true, needsCalibration: false };
      const turn = mergeMeetingTurnSnapshot(
        state.snapshotReady || state.idleRevision > 0
          ? { active: state.turnBusy, revision: state.idleRevision, state: state.turnState }
          : null,
        {
          turnActive: action.turnActive,
          turnRevision: action.turnRevision,
          turnState: action.turnState,
        },
      );
      return {
        ...state,
        status: action.status,
        mode: action.mode,
        autoRounds: action.autoRounds,
        messages: mergeMeetingMessages(state.messages, action.messages).slice(-MEETING_STAGE_MESSAGE_LIMIT),
        turnBusy: turn.active,
        idleRevision: turn.revision,
        turnState: turn.state,
        stopping: false,
        draftDelta: null,
        recall: turn.active ? state.recall : null,
        snapshotReady: true,
        needsCalibration: false,
        loadError: false,
      };
    }
    case 'message':
      return {
        ...state,
        messages: appendMeetingMessage(state.messages, action.message),
        draftDelta: null,
        recall: null,
      };
    case 'delta':
      return { ...state, draftDelta: { speakerId: action.speakerId, text: action.text } };
    case 'recall':
      return { ...state, recall: { speakerId: action.speakerId, phase: action.phase,
        ...(action.kind ? { kind: action.kind } : {}) } };
    case 'turn':
      return {
        ...state,
        turnBusy: true,
        turnState: 'running',
        draftDelta: null,
        recall: null,
        acceptFinalMessages: true,
        lastTurnEventAt: action.at ?? Date.now(),
      };
    case 'turn_state': {
      if (!shouldApplyMeetingTurnState(state, action)) return state;
      const revision = action.revision ?? (state.idleRevision + 1);
      if (action.revision === undefined && revision < state.idleRevision) return state;
      return {
        ...state,
        turnBusy: action.state === 'running',
        turnState: action.state,
        stopping: false,
        idleRevision: action.revision ?? state.idleRevision,
        draftDelta: action.state === 'running' ? state.draftDelta : null,
        recall: action.state === 'running' ? state.recall : null,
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
        recall: action.status === 'active' ? state.recall : null,
      };
    case 'stopping':
      return { ...state, stopping: action.value };
    case 'calibration':
      return { ...state, needsCalibration: action.needed };
    case 'load_error':
      return { ...state, loadError: action.value };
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
