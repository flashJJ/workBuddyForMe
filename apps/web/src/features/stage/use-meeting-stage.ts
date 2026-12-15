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
  type MeetingLiveAction,
  type MeetingLiveState,
} from './meeting/meeting-live-state';
import { nextSseRetryDelay, waitForSseRetry } from './meeting/sse/meeting-sse-retry';

export { nextSseRetryDelay, waitForSseRetry } from './meeting/sse/meeting-sse-retry';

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

const CALIBRATIONS_TO_RESET = 2;

type MeetingFrame = Parameters<typeof adaptMeetingFrame>[1];
/** 返回 false 表示 turn_state 被 revision/状态顺序拒绝，调用方不得执行副作用。 */
type MeetingDispatch = (action: MeetingLiveAction) => boolean;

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

interface ConsumeContext {
  dispatch: MeetingDispatch;
  controller: StageController;
  adapter: MeetingAdapterState | null;
  ignoreDeltaRef: React.MutableRefObject<boolean>;
  voiceEnabled: boolean;
  terminate: () => void;
}

function consumeMeetingFrame(frame: MeetingFrame, context: ConsumeContext): void {
  const { dispatch, controller } = context;
  if (frame.event === 'meeting_turn_state') {
    const accepted = dispatch({
      type: 'turn_state', state: frame.data.state, revision: frame.data.revision,
    });
    if (!accepted) return;
    if (frame.data.state !== 'running') context.ignoreDeltaRef.current = true;
    if (frame.data.state === 'stopped' || frame.data.state === 'interrupted') controller.clearSpeech();
  } else if (frame.event === 'meeting_turn') {
    context.ignoreDeltaRef.current = false;
    dispatch({ type: 'turn' });
  } else if (frame.event === 'meeting_delta' && !context.ignoreDeltaRef.current) {
    dispatch({ type: 'delta', speakerId: frame.data.speakerId, text: frame.data.content });
  } else if (frame.event === 'meeting_story_recall') {
    dispatch({ type: 'recall', speakerId: frame.data.speakerId, phase: frame.data.phase,
      kind: frame.data.kind ?? 'story' });
  } else if (frame.event === 'meeting_message') {
    dispatch({ type: 'message', message: frame.data.message });
  } else if (frame.event === 'meeting_status') {
    dispatch({
      type: 'status',
      status: frame.data.status,
      mode: frame.data.mode,
      autoRounds: frame.data.autoRounds,
    });
    if (frame.data.status !== 'active') {
      context.terminate();
      controller.clearSpeech();
    }
  }
  if (context.adapter) {
    dispatchMeetingDirections(
      adaptMeetingFrame(context.adapter, frame),
      context.voiceEnabled,
      controller.applyDirection,
    );
  }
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
  const [state, setState] = React.useState(initialMeetingLiveState);
  const liveStateRef = React.useRef(state);
  const dispatch = React.useCallback((action: MeetingLiveAction): boolean => {
    const current = liveStateRef.current;
    const next = reduceMeetingLiveState(current, action);
    const accepted = action.type !== 'turn_state' || next !== current;
    if (accepted) {
      liveStateRef.current = next;
      setState(next);
    }
    return accepted;
  }, []);
  const [members, setMembers] = React.useState<MeetingDetailView['members']>([]);
  const memberCount = members.filter((m) => !m.missing).length;
  const [cast, setCast] = React.useState<StageController['cast']>([]);
  const adapterRef = React.useRef<MeetingAdapterState | null>(null);
  const ignoreDeltaRef = React.useRef(false);
  const appliedCastSignatureRef = React.useRef('');

  React.useEffect(() => {
    if (!meetingId) return;
    let stopped = false;
    let terminal = false;
    let streamOpen = false;
    let failures = 0;
    let healthyCalibrations = 0;
    let detailRequestSeq = 0;
    let pollTimer = 0;
    const connection = new AbortController();
    adapterRef.current = null;
    ignoreDeltaRef.current = false;
    appliedCastSignatureRef.current = '';
    setMembers([]);
    setCast([]);
    const reset = initialMeetingLiveState();
    liveStateRef.current = reset;
    setState(reset);

    const terminate = () => {
      terminal = true;
      window.clearInterval(pollTimer);
      connection.abort();
    };
    const loadDetail = async (initial = false, healthy = false): Promise<MeetingDetailView | null> => {
      const requestSeq = ++detailRequestSeq;
      try {
        const detail = await apiGet<MeetingDetailView>(API.meeting(meetingId));
        if (!stopped && requestSeq === detailRequestSeq) {
          const present = detail.members.filter((m) => !m.missing);
          setMembers((current) => {
            const nextPresent = current.filter((m) => !m.missing);
            const same =
              nextPresent.length === present.length &&
              nextPresent.every((m, i) => m.id === present[i]?.id && m.name === present[i]?.name);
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
          if (detail.meeting.status !== 'active') terminate();
          else if (healthy && streamOpen) {
            healthyCalibrations += 1;
            if (healthyCalibrations >= CALIBRATIONS_TO_RESET) {
              failures = 0;
              healthyCalibrations = 0;
            }
          }
        }
        // 与最近一次校准无关的旧响应不得驱动重连成功或终态清理。
        if (stopped || requestSeq !== detailRequestSeq) return null;
        return detail;
      } catch {
        if (requestSeq !== detailRequestSeq) return null;
        if (healthy) healthyCalibrations = 0;
        // 首载失败不是终态；退避与可见轮询成功后可恢复。
        if (!stopped && initial) dispatch({ type: 'load_error', value: true });
        return null;
      }
    };

    const run = async () => {
      let initial = true;
      while (!stopped && !terminal) {
        const detail = await loadDetail(initial);
        initial = false;
        if (stopped || terminal) return;
        if (!detail) {
          failures += 1;
          if (!(await waitForSseRetry(nextSseRetryDelay(failures), connection.signal))) return;
          continue;
        }
        adapterRef.current ??= createMeetingAdapterState(detail.members.filter((m) => !m.missing));
        healthyCalibrations = 0;
      try {
        const response = await fetch(API.meetingEvents(meetingId), {
          ...withManagedHeaders(),
            signal: connection.signal,
        });
          if (stopped || terminal) return;
          if (!response.ok || !response.body) throw new Error('meeting event stream unavailable');
          streamOpen = true;
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        const parser = new SseReader();
        for (;;) {
          const { done, value } = await reader.read();
            if (done || stopped || terminal) break;
          for (const raw of parser.feed(decoder.decode(value, { stream: true }))) {
              if (stopped || terminal) break;
            const frame = narrow(raw);
            if (!frame) continue;
              consumeMeetingFrame(frame, {
                dispatch,
                controller,
                adapter: adapterRef.current,
                ignoreDeltaRef,
                voiceEnabled: voiceEnabledRef.current,
                terminate,
              });
            }
        }
      } catch {
          // 主动 abort 只来自卸载、切会或终态；其余异常统一走退避。
      } finally {
          streamOpen = false;
          healthyCalibrations = 0;
        }
        if (stopped || terminal) return;
        dispatch({ type: 'calibration', needed: true });
        failures += 1;
        if (!(await waitForSseRetry(nextSseRetryDelay(failures), connection.signal))) return;
      }
    };

    void run();
    pollTimer = window.setInterval(() => {
      if (stopped || terminal || document.visibilityState !== 'visible') return;
      void loadDetail(false, true).then((detail) => {
        if (detail && detail.meeting.status !== 'active') window.clearInterval(pollTimer);
        });
    }, 5000);

    return () => {
      stopped = true;
      window.clearInterval(pollTimer);
      connection.abort();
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
