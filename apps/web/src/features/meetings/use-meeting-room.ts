'use client';

import * as React from 'react';
import { API } from '@/lib/api/endpoints';
import { apiGet, apiSend, withManagedHeaders } from '@/lib/api/client';
import { useMeetingRoomActions } from './room/use-meeting-room-actions';
import { consumeMeetingEventStream } from './use-meeting-events-stream';
import { useToast } from '@/components/common/toast';
import { translateSystemKey } from '@/lib/i18n/system-text-runtime';
import type { MeetingMode, MeetingStatus } from '@wbfm/shared/schemas';
import type { MeetingDetailView, MeetingMessageRecord, MeetingRecallPhase } from '@wbfm/shared/types';
import {
  mergeMeetingMessages,
  mergeMeetingTurnSnapshot,
  shouldApplyMeetingTurnEvent,
  type MeetingTurnSnapshot,
} from '@/lib/api/meeting-view';
import { runGraphLiveBus } from '@/features/run-graph';

/**
 * v1.9 M3 会场数据：详情初始化 + 会议事件 SSE 增量。
 * 消息按 seq 去重归并；delta 只驱动「当前发言中」气泡，不落本地状态。
 */
const NAMES = new Set([
  'meeting_turn',
  'meeting_delta',
  'meeting_story_recall',
  'meeting_message',
  'meeting_status',
  'meeting_turn_state',
  'error',
]);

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

export function useMeetingRoom(meetingId: string | null) {
  const toast = useToast();
  const [state, setState] = React.useState<MeetingRoomState>({
    meeting: null,
    members: [],
    messages: [],
    speaking: null,
    recall: null,
    loading: true,
    snapshotReady: false,
    turn: null,
    connection: 'connecting',
  });
  const upsertMessage = React.useCallback((message: MeetingMessageRecord) => {
    setState((s) => ({ ...s, messages: mergeMeetingMessages(s.messages, [message]) }));
  }, []);

  React.useEffect(() => {
    if (!meetingId) return;
    let stopped = false;
    let terminal = false;
    let streamStarted = false;
    let detailRequestSeq = 0;
    const signal = new AbortController();
    setState({
      meeting: null,
      members: [],
      messages: [],
      speaking: null,
      recall: null,
      loading: true,
      snapshotReady: false,
      turn: null,
      connection: 'connecting',
    });
    const publishGraph = (type: string, payload: unknown) =>
      runGraphLiveBus.publish({
        rootKind: 'meeting',
        rootId: meetingId,
        scope: 'meeting',
        scopeId: meetingId,
        type,
        payload,
      });

    const applyDetail = (detail: MeetingDetailView, initial = false) => {
      if (stopped) return;
      const nextTerminal = detail.meeting.status === 'finished' || detail.meeting.status === 'aborted';
      if (nextTerminal) terminal = true;
      setState((current) => {
        const currentTerminal = current.meeting?.status === 'finished' || current.meeting?.status === 'aborted';
        if (currentTerminal && detail.meeting.status === 'active') return current;
        const turn = mergeMeetingTurnSnapshot(current.turn, {
          turnActive: detail.turnActive,
          turnRevision: detail.turn?.revision,
          turnState: detail.turn?.state ?? null,
        });
        // 旧 revision 可能仍合并为 running；只有最新快照确认结束才清理临时气泡。
        return {
          ...current,
          meeting: detail.meeting,
          members: initial ? detail.members : current.members,
          messages: mergeMeetingMessages(current.messages, detail.messages),
          speaking: turn.active ? (initial ? null : current.speaking) : null,
          recall: turn.active ? current.recall : null,
          loading: false,
          snapshotReady: true,
          turn,
        };
      });
    };

    const loadDetail = async (initial = false): Promise<MeetingDetailView | null> => {
      const requestSeq = ++detailRequestSeq;
      try {
        const detail = await apiGet<MeetingDetailView>(API.meeting(meetingId));
        // 过期响应既不提交状态，也不向轮询/重连调用方提供终态判断。
        if (stopped || requestSeq !== detailRequestSeq) return null;
        applyDetail(detail, initial);
        return detail;
      } catch {
        if (!stopped && requestSeq === detailRequestSeq && initial) {
          setState((s) => ({ ...s, loading: false }));
        }
        return null;
      }
    };

    const startStream = async (detail: MeetingDetailView) => {
      // 首载慢于轮询时，首载响应会被 seq 丢弃；任何一次成功的最新详情都可引导唯一 SSE。
      if (streamStarted || stopped || terminal || detail.meeting.status !== 'active') return;
      streamStarted = true;
      await consumeMeetingEventStream({
        url: API.meetingEvents(meetingId),
        headers: withManagedHeaders().headers,
          signal: signal.signal,
        isActive: () => !stopped && !terminal,
        setConnection: (connection) => setState((s) => ({ ...s, connection })),
        onClosed: async () => {
          await loadDetail();
        },
        onRecover: async () => {
          await loadDetail();
        },
        onFrame: (raw) => {
          if (stopped || !NAMES.has(raw.event)) return;
            if (raw.event === 'meeting_message') {
              const data = (raw as unknown as { data: { message: MeetingMessageRecord } }).data;
              publishGraph('meeting_message', data);
              upsertMessage(data.message);
              setState((s) => ({ ...s, speaking: null, recall: null }));
            } else if (raw.event === 'meeting_story_recall') {
            const data = (
              raw as unknown as {
                data: { speakerId: string; phase: MeetingRecallPhase; kind?: 'story' | 'knowledge' };
              }
            ).data;
              setState((s) => ({ ...s, recall: {
                speakerId: data.speakerId, phase: data.phase, ...(data.kind ? { kind: data.kind } : {}),
              } }));
            } else if (raw.event === 'meeting_delta') {
              const data = (raw as unknown as { data: { speakerId: string; content: string } }).data;
            setState((s) => ({
              ...s,
              speaking: { speakerId: data.speakerId, text: data.content },
            }));
            } else if (raw.event === 'meeting_turn') {
            const data = (
              raw as unknown as {
                data: {
                  speakerIds: string[];
                  mode: MeetingMode;
                  autoRounds: number;
                  turnIndex?: number;
                };
              }
            ).data;
              publishGraph('meeting_turn_start', data);
              const first = data.speakerIds[0];
              setState((s) => ({
                ...s,
                recall: null,
                speaking: first ? { speakerId: first, text: '' } : s.speaking,
              }));
            } else if (raw.event === 'meeting_status') {
            const data = (
              raw as unknown as {
                data: { status: MeetingStatus; mode: MeetingMode; autoRounds: number };
              }
            ).data;
              publishGraph('meeting_status', data);
            if (data.status === 'finished' || data.status === 'aborted') terminal = true;
              setState((s) => {
                if (!s.meeting) return s;
                const terminal = s.meeting.status === 'finished' || s.meeting.status === 'aborted';
                if (terminal && data.status === 'active') return s;
                return {
                  ...s,
                  meeting: {
                    ...s.meeting,
                    status: data.status,
                    mode: data.mode,
                    autoRounds: data.autoRounds,
                  },
                  // 终态（结束/打断）清空可能悬挂的「发言中」与回忆状态
                  speaking: data.status === 'active' ? s.speaking : null,
                  recall: data.status === 'active' ? s.recall : null,
                };
              });
            } else if (raw.event === 'meeting_turn_state') {
            const data = (
              raw as unknown as {
                data: { revision?: number; state: 'running' | 'idle' | 'stopped' | 'interrupted' };
              }
            ).data;
              setState((s) => {
                if (!shouldApplyMeetingTurnEvent(s.turn, data)) return s;
                return {
                  ...s,
                  speaking: data.state === 'running' ? s.speaking : null,
                  recall: data.state === 'running' ? s.recall : null,
                  turn: {
                    active: data.state === 'running',
                    revision: data.revision ?? (s.turn?.revision ?? 0) + 1,
                    state: data.state,
                  },
                };
              });
            } else if (raw.event === 'error') {
              toast.error(translateSystemKey('meeting.room.speakFailed'));
            }
        },
      });
    };

    void loadDetail(true).then((detail) => {
      if (!detail) return;
      if (detail.meeting.status === 'active') void startStream(detail);
      else setState((s) => ({ ...s, connection: 'offline' }));
    });

    const poll = window.setInterval(() => {
      if (!stopped && document.visibilityState === 'visible') {
        void loadDetail().then((detail) => {
          if (!detail) return;
          if (detail.meeting.status !== 'active') window.clearInterval(poll);
          else void startStream(detail);
        });
      }
    }, 5000);

    return () => {
      stopped = true;
      window.clearInterval(poll);
      signal.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meetingId]);

  const actions = useMeetingRoomActions(meetingId, state.meeting?.mode);

  const setMode = React.useCallback(
    async (mode: MeetingMode) => {
      if (!meetingId) return;
      await apiSend('PATCH', API.meetingMode(meetingId), { mode });
      setState((s) => (s.meeting ? { ...s, meeting: { ...s.meeting, mode } } : s));
    },
    [meetingId],
  );

  return { state, setMode, ...actions };
}
