'use client';

import * as React from 'react';
import { API } from '@/lib/api/endpoints';
import { apiGet, apiPost, apiSend, withManagedHeaders } from '@/lib/api/client';
import { SseReader } from '@/lib/api/sse-reader';
import { useToast } from '@/components/common/toast';
import type { MeetingMode, MeetingStatus } from '@wbfm/shared/schemas';
import type { MeetingDetailView, MeetingMessageRecord, MeetingRecallPhase } from '@wbfm/shared/types';
import {
  createMeetingRequestId,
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
  recall: { speakerId: string; phase: MeetingRecallPhase } | null;
  loading: boolean;
  snapshotReady: boolean;
  turn: MeetingTurnSnapshot | null;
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
  });
  const pendingRequestRef = React.useRef<{ meetingId: string; id: string; content: string } | null>(null);

  const upsertMessage = React.useCallback((message: MeetingMessageRecord) => {
    setState((s) => ({ ...s, messages: mergeMeetingMessages(s.messages, [message]) }));
  }, []);

  React.useEffect(() => {
    if (!meetingId) return;
    let stopped = false;
    const signal = new AbortController();
    pendingRequestRef.current = null;
    setState({
      meeting: null, members: [], messages: [], speaking: null, recall: null,
      loading: true, snapshotReady: false, turn: null,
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
      setState((current) => {
        const currentTerminal = current.meeting?.status === 'finished' || current.meeting?.status === 'aborted';
        const nextTerminal = detail.meeting.status === 'finished' || detail.meeting.status === 'aborted';
        if (currentTerminal && !nextTerminal) return current;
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
      try {
        const detail = await apiGet<MeetingDetailView>(API.meeting(meetingId));
        applyDetail(detail, initial);
        return detail;
      } catch {
        if (!stopped && initial) setState((s) => ({ ...s, loading: false }));
        return null;
      }
    };

    void (async () => {
      const detail = await loadDetail(true);
      if (stopped || !detail) return;

      // 流式段独立收敛：卸载时 abort 会让 fetch/read 以 AbortError 拒绝，
      // 不能让这个拒绝逃逸成未处理异常；断线时保留已渲染的最后快照。
      try {
        const response = await fetch(API.meetingEvents(meetingId), {
          ...withManagedHeaders(),
          signal: signal.signal,
        });
        if (!response.ok || !response.body) return;
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        const parser = new SseReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done || stopped) break;
          for (const raw of parser.feed(decoder.decode(value, { stream: true }))) {
            if (stopped) break;
            if (!NAMES.has(raw.event)) continue;
            if (raw.event === 'meeting_message') {
              const data = (raw as unknown as { data: { message: MeetingMessageRecord } }).data;
              publishGraph('meeting_message', data);
              upsertMessage(data.message);
              setState((s) => ({ ...s, speaking: null, recall: null }));
            } else if (raw.event === 'meeting_story_recall') {
              const data = (raw as unknown as {
                data: { speakerId: string; phase: MeetingRecallPhase };
              }).data;
              setState((s) => ({ ...s, recall: { speakerId: data.speakerId, phase: data.phase } }));
            } else if (raw.event === 'meeting_delta') {
              const data = (raw as unknown as { data: { speakerId: string; content: string } }).data;
              setState((s) => ({ ...s, speaking: { speakerId: data.speakerId, text: data.content } }));
            } else if (raw.event === 'meeting_turn') {
              const data = (raw as unknown as {
                data: { speakerIds: string[]; mode: MeetingMode; autoRounds: number; turnIndex?: number };
              }).data;
              publishGraph('meeting_turn_start', data);
              const first = data.speakerIds[0];
              setState((s) => ({
                ...s,
                recall: null,
                speaking: first ? { speakerId: first, text: '' } : s.speaking,
              }));
            } else if (raw.event === 'meeting_status') {
              const data = (raw as unknown as {
                data: { status: MeetingStatus; mode: MeetingMode; autoRounds: number };
              }).data;
              publishGraph('meeting_status', data);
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
              const data = (raw as unknown as { data: { revision?: number; state: 'running' | 'idle' | 'stopped' } }).data;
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
              const data = (raw as unknown as { data: { message: string } }).data;
              toast.error(data.message || '会议发言失败');
            }
          }
        }
      } catch {
        // 卸载或网络中断：保留最后可读快照，由补拉和可见轮询继续校准。
      } finally {
        if (!stopped) await loadDetail();
      }
    })();

    const poll = window.setInterval(() => {
      if (!stopped && document.visibilityState === 'visible') {
        void loadDetail().then((detail) => {
          if (detail && detail.meeting.status !== 'active') window.clearInterval(poll);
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

  const sendTurn = React.useCallback(
    async (content: string, mode: MeetingMode) => {
      if (!meetingId) return;
      // 服务端按 meeting.mode 决定下一位：先确保模式切换落库，再发本轮（避免竞态）
      if (state.meeting?.mode !== mode) {
        await apiSend('PATCH', API.meetingMode(meetingId), { mode }).catch(() => {});
      }
      const normalizedContent = content.trim();
      let pending = pendingRequestRef.current;
      if (!pending || pending.meetingId !== meetingId || pending.content !== normalizedContent) {
        pending = { meetingId, id: createMeetingRequestId(), content: normalizedContent };
        pendingRequestRef.current = pending;
      }
      const requestId = pending.id;
      await apiPost(API.meetingTurns(meetingId), { content: normalizedContent, clientRequestId: requestId });
      // 只有同一会议、同一请求确认成功才清键；旧会议迟到响应不能清掉新会议的键。
      if (pendingRequestRef.current?.meetingId === meetingId && pendingRequestRef.current.id === requestId) {
        pendingRequestRef.current = null;
      }
    },
    [meetingId, state.meeting?.mode],
  );

  const setMode = React.useCallback(
    async (mode: MeetingMode) => {
      if (!meetingId) return;
      await apiSend('PATCH', API.meetingMode(meetingId), { mode });
      setState((s) => (s.meeting ? { ...s, meeting: { ...s.meeting, mode } } : s));
    },
    [meetingId],
  );

  const abort = React.useCallback(async () => {
    if (!meetingId) return;
    await apiPost(API.meetingAbort(meetingId));
  }, [meetingId]);

  const stopTurn = React.useCallback(async () => {
    if (!meetingId) return;
    await apiPost(API.meetingStopTurn(meetingId));
  }, [meetingId]);

  const finish = React.useCallback(async () => {
    if (!meetingId) return;
    await apiPost(API.meetingFinish(meetingId));
  }, [meetingId]);

  return { state, sendTurn, setMode, abort, stopTurn, finish };
}
