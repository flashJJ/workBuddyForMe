import { describe, expect, it } from 'vitest';
import {
  clearQueuedTurns,
  enqueueTurn,
  markTurnSent,
  removeQueuedTurn,
  returnTurnToQueue,
  takeNextTurn,
  type MeetingOutboxState,
} from './meeting-outbox';

const empty: MeetingOutboxState = { queued: [], sending: null };

describe('meeting outbox', () => {
  it('FIFO 允许相同文本的两次独立请求', () => {
    let state = enqueueTurn(empty, '继续', 'r1');
    state = enqueueTurn(state, '继续', 'r2');
    expect(state.queued.map((x) => x.requestId)).toEqual(['r1', 'r2']);
    const taken = takeNextTurn(state, true);
    expect(taken.turn).toBeNull();
    const next = takeNextTurn(state, false);
    expect(next.turn?.requestId).toBe('r1');
    expect(next.state.sending?.requestId).toBe('r1');
    expect(next.state.queued.map((x) => x.requestId)).toEqual(['r2']);
  });

  it('发送中或服务端 busy 时不能取下一条', () => {
    const state = enqueueTurn(empty, 'A', 'r1');
    const taken = takeNextTurn(state, false).state;
    expect(takeNextTurn(taken, false).turn).toBeNull();
    expect(takeNextTurn(state, true).turn).toBeNull();
  });

  it('409 回队保留请求 id，成功标记后才移除', () => {
    const queued = enqueueTurn(empty, 'A', 'r1');
    const sending = takeNextTurn(queued, false).state;
    const returned = returnTurnToQueue(sending, 'r1');
    expect(returned.sending).toBeNull();
    expect(returned.queued[0]?.requestId).toBe('r1');
    const again = takeNextTurn(returned, false).state;
    expect(markTurnSent(again, 'r1').sending).toBeNull();
  });

  it('移除与清空只影响待发送项', () => {
    let state = enqueueTurn(empty, 'A', 'r1');
    state = enqueueTurn(state, 'B', 'r2');
    expect(removeQueuedTurn(state, 'r1').queued).toHaveLength(1);
    expect(clearQueuedTurns(state).queued).toHaveLength(0);
  });
});
