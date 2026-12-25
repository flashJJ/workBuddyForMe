/** 会议舞台 SSE 帧过滤与消费 helper（从 use-meeting-stage.ts 外提，守 260 行预警） */
import type * as React from 'react';
import type { RawSseEvent } from '@/lib/api/sse-reader';
import type { StageDirection } from '@wbfm/shared/schemas';
import { adaptMeetingFrame, type MeetingAdapterState } from '@wbfm/core/stage-client';
import type { StageController } from '../../stage-runtime/use-stage-controller';
import type { MeetingLiveAction } from '../meeting-live-state';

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

export type MeetingFrame = Parameters<typeof adaptMeetingFrame>[1];
/** 返回 false 表示 turn_state 被 revision/状态顺序拒绝，调用方不得执行副作用。 */
export type MeetingDispatch = (action: MeetingLiveAction) => boolean;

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

export function narrowMeetingFrame(raw: RawSseEvent): MeetingFrame | null {
  return MEETING_EVENT_NAMES.has(raw.event) ? (raw as unknown as MeetingFrame) : null;
}

export interface ConsumeContext {
  dispatch: MeetingDispatch;
  controller: StageController;
  adapter: MeetingAdapterState | null;
  ignoreDeltaRef: React.MutableRefObject<boolean>;
  voiceEnabled: boolean;
  terminate: () => void;
}

export function consumeMeetingFrame(frame: MeetingFrame, context: ConsumeContext): void {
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
