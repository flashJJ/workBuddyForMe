'use client';

import * as React from 'react';
import { API } from '@/lib/api/endpoints';
import { apiGet, withManagedHeaders } from '@/lib/api/client';
import { SseReader, type RawSseEvent } from '@/lib/api/sse-reader';
import type { MeetingDetailView } from '@wbfm/shared/types';
import type { StageDirection } from '@wbfm/shared/schemas';
import {
  adaptMeetingFrame,
  createMeetingAdapterState,
  createMeetingCast,
  type MeetingAdapterState,
} from '@wbfm/core/stage-client';
import type { StageController } from './use-stage-controller';
import {
  initialMeetingLiveState,
  reduceMeetingLiveState,
  type MeetingLiveState,
} from './meeting/meeting-live-state';

/** 会议舞台：复用会议 SSE，消费详情/转录/turn 状态；命令由 MeetingTheaterLayer 发送。 */
const MEETING_EVENT_NAMES = new Set<RawSseEvent['event']>([
  'meeting_turn',
  'meeting_delta',
  'meeting_story_recall',
  'meeting_message',
  'meeting_status',
  'meeting_turn_state',
  'error',
]);

type MeetingFrame = Parameters<typeof adaptMeetingFrame>[1];

/** 开声后 speaker/字幕归 TTS 播放队列；焦点、动作和转录状态仍实时消费。 */
export function dispatchMeetingDirections(
  directions: StageDirection[],
  voiceEnabled: boolean,
  apply: (direction: StageDirection) => void,
): void {
  for (const direction of directions) {
    if (voiceEnabled && direction.t === 'speech') continue;
    apply(direction);
  }
}

function narrow(raw: RawSseEvent): MeetingFrame | null {
  return MEETING_EVENT_NAMES.has(raw.event) ? (raw as unknown as MeetingFrame) : null;
}

export function useMeetingStage(
  meetingId: string | null,
  controller: StageController,
  avatarOverrides?: Partial<Record<'left' | 'center' | 'right' | 'farRight', string>>,
  voiceEnabled = false,
): MeetingLiveState & { memberCount: number; cast: StageController['cast'] } {
  const applyDirectionRef = React.useRef(controller.applyDirection);
  applyDirectionRef.current = controller.applyDirection;
  const overridesRef = React.useRef(avatarOverrides);
  overridesRef.current = avatarOverrides;
  const voiceEnabledRef = React.useRef(voiceEnabled);
  voiceEnabledRef.current = voiceEnabled;
  const [state, dispatch] = React.useReducer(reduceMeetingLiveState, undefined, initialMeetingLiveState);
  const [members, setMembers] = React.useState<MeetingDetailView['members']>([]);
  const memberCount = members.filter((m) => !m.missing).length;
  const [cast, setCast] = React.useState<StageController['cast']>([]);
  const adapterRef = React.useRef<MeetingAdapterState | null>(null);
  const ignoreDeltaRef = React.useRef(false);
  const appliedCastSignatureRef = React.useRef('');

  React.useEffect(() => {
    if (!meetingId) return;
    let stopped = false;
    const signal = new AbortController();
    adapterRef.current = null;
    ignoreDeltaRef.current = false;
    appliedCastSignatureRef.current = '';
    setMembers([]);
    setCast([]);
    dispatch({ type: 'reset' });

    const loadDetail = async (initial = false): Promise<MeetingDetailView | null> => {
      try {
        const detail = await apiGet<MeetingDetailView>(API.meeting(meetingId));
        if (!stopped) {
          const present = detail.members.filter((m) => !m.missing);
          setMembers((current) => {
            const nextPresent = current.filter((m) => !m.missing);
            const same = nextPresent.length === present.length
              && nextPresent.every((m, i) => m.id === present[i]?.id && m.name === present[i]?.name);
            return same ? current : detail.members;
          });
          dispatch({
            type: 'detail',
            status: detail.meeting.status,
            mode: detail.meeting.mode,
            autoRounds: detail.meeting.autoRounds,
            messages: detail.messages,
            turnActive: detail.turnActive,
            turnRevision: detail.turn?.revision,
            turnState: detail.turn?.state ?? null,
          });
        }
        return detail;
      } catch {
        // 首载失败不是服务端终态；保留未就绪状态，后台轮询成功后可直接恢复。
        if (!stopped && initial) dispatch({ type: 'load_error', value: true });
        return null;
      }
    };

    void (async () => {
      const detail = await loadDetail(true);
      if (stopped || !detail) return;
      const presentMembers = detail.members.filter((m) => !m.missing);
      adapterRef.current = createMeetingAdapterState(presentMembers);
      dispatch({
        type: 'detail',
        status: detail.meeting.status,
        mode: detail.meeting.mode,
        autoRounds: detail.meeting.autoRounds,
        messages: detail.messages,
        turnActive: detail.turnActive,
        turnRevision: detail.turn?.revision,
      });

      try {
        const response = await fetch(API.meetingEvents(meetingId), {
          ...withManagedHeaders(),
          signal: signal.signal,
        });
        if (!response.ok || !response.body || stopped) return;
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        const parser = new SseReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done || stopped) break;
          for (const raw of parser.feed(decoder.decode(value, { stream: true }))) {
            if (stopped) break;
            const frame = narrow(raw);
            if (!frame) continue;
            if (frame.event === 'meeting_turn_state') {
              dispatch({ type: 'turn_state', state: frame.data.state, revision: frame.data.revision });
              if (frame.data.state !== 'running') ignoreDeltaRef.current = true;
              if (frame.data.state === 'stopped') controller.clearSpeech();
              continue;
            }
            if (frame.event === 'meeting_turn') {
              ignoreDeltaRef.current = false;
              dispatch({ type: 'turn' });
            }
            if (frame.event === 'meeting_delta' && !ignoreDeltaRef.current) {
              dispatch({ type: 'delta', speakerId: frame.data.speakerId, text: frame.data.content });
            }
            if (frame.event === 'meeting_story_recall') {
              dispatch({
                type: 'recall', speakerId: frame.data.speakerId, phase: frame.data.phase,
              });
            }
            if (frame.event === 'meeting_message') {
              dispatch({ type: 'message', message: frame.data.message });
            }
            if (frame.event === 'meeting_status') {
              dispatch({
                type: 'status',
                status: frame.data.status,
                mode: frame.data.mode,
                autoRounds: frame.data.autoRounds,
              });
              if (frame.data.status !== 'active') controller.clearSpeech();
            }
            if (adapterRef.current) {
              dispatchMeetingDirections(
                adaptMeetingFrame(adapterRef.current, frame),
                voiceEnabledRef.current,
                controller.applyDirection,
              );
            }
          }
        }
      } catch {
        // 断线后暂停新发送并校准详情；不自动无限重连，避免请求风暴。
        if (!stopped) dispatch({ type: 'calibration', needed: true });
      } finally {
        if (!stopped) {
          dispatch({ type: 'calibration', needed: true });
          const detail = await loadDetail();
          if (!detail) dispatch({ type: 'calibration', needed: true });
        }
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
    // 控制器在会议生命周期内稳定；不把 SSE delta 状态作为依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meetingId]);

  const presentMembers = React.useMemo(() => members.filter((m) => !m.missing), [members]);
  const overrideKey = JSON.stringify(avatarOverrides ?? {});
  const castSignature = JSON.stringify(presentMembers.map((m) => [m.id, m.name, overrideKey]));
  React.useEffect(() => {
    if (!meetingId || presentMembers.length === 0) return;
    if (appliedCastSignatureRef.current === castSignature) return;
    appliedCastSignatureRef.current = castSignature;
    const nextCast = createMeetingCast(presentMembers, avatarOverrides);
    setCast(nextCast);
    applyDirectionRef.current({ t: 'cast', members: nextCast });
    // 只在成员/覆盖签名变化时下发，避免 controller 每次渲染的新对象造成 cast 循环。
    // adapter 与语音/字幕代际不随覆盖变化重建。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meetingId, castSignature]);

  return { ...state, memberCount, cast };
}
