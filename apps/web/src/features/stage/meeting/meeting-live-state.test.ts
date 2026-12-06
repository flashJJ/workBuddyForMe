import { describe, expect, it } from 'vitest';
import type { MeetingMessageRecord } from '@wbfm/shared/types';
import {
  appendMeetingMessage,
  initialMeetingLiveState,
  reduceMeetingLiveState,
} from './meeting-live-state';

function message(seq: number, id = `m${seq}`): MeetingMessageRecord {
  return {
    id,
    meetingId: 'm1',
    seq,
    speakerKind: seq % 2 ? 'assistant' : 'user',
    speakerId: seq % 2 ? 'a' : null,
    speakerName: seq % 2 ? 'A' : '用户',
    content: `line ${seq}`,
    emotionTag: null,
    createdAt: new Date(0).toISOString(),
  };
}

describe('meeting live state', () => {
  it('按 id/seq 去重并按 seq 排序，保留有界视图', () => {
    const messages = [message(2), message(1)];
    const next = appendMeetingMessage(messages, message(2));
    expect(next).toBe(messages);
    const added = appendMeetingMessage(messages, message(3, 'other-id'));
    expect(added.map((m) => m.seq)).toEqual([1, 2, 3]);
    const bounded = appendMeetingMessage(added, message(4), 2);
    expect(bounded.map((m) => m.seq)).toEqual([3, 4]);
  });

  it('turn_state idle 清理 busy/stopping/delta，终态禁止继续忙', () => {
    let state = initialMeetingLiveState();
    state = reduceMeetingLiveState(state, { type: 'turn' });
    expect(state.turnBusy).toBe(true);
    state = reduceMeetingLiveState(state, { type: 'stopping', value: true });
    state = reduceMeetingLiveState(state, { type: 'turn_state', state: 'stopped' });
    expect(state).toMatchObject({ turnBusy: false, stopping: false, draftDelta: null, acceptFinalMessages: false });
    state = reduceMeetingLiveState(state, { type: 'turn', at: 1 });
    expect(state.acceptFinalMessages).toBe(true);
    state = reduceMeetingLiveState(state, {
      type: 'status', status: 'finished', mode: 'manual', autoRounds: 0,
    });
    expect(state.status).toBe('finished');
    expect(state.turnBusy).toBe(false);
  });

  it('delta 不追加最终消息，message 清除当前流式文本', () => {
    let state = initialMeetingLiveState();
    state = reduceMeetingLiveState(state, { type: 'delta', speakerId: 'a', text: '一半' });
    expect(state.draftDelta?.text).toBe('一半');
    state = reduceMeetingLiveState(state, { type: 'message', message: message(1) });
    expect(state.draftDelta).toBeNull();
    expect(state.messages).toHaveLength(1);
  });
});
