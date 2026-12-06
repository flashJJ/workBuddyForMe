export interface QueuedMeetingTurn {
  key: string;
  content: string;
  requestId: string;
}

export interface MeetingOutboxState {
  queued: QueuedMeetingTurn[];
  sending: QueuedMeetingTurn | null;
}

export function createRequestId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function enqueueTurn(
  state: MeetingOutboxState,
  content: string,
  requestId = createRequestId(),
): MeetingOutboxState {
  const text = content.trim();
  if (!text) return state;
  return {
    ...state,
    queued: [...state.queued, { key: requestId, content: text, requestId }],
  };
}

export function removeQueuedTurn(state: MeetingOutboxState, key: string): MeetingOutboxState {
  return { ...state, queued: state.queued.filter((item) => item.key !== key) };
}

export function clearQueuedTurns(state: MeetingOutboxState): MeetingOutboxState {
  return { ...state, queued: [] };
}

/** 只有当前没有发送中请求、服务端也不 busy 时才取下一条。 */
export function takeNextTurn(
  state: MeetingOutboxState,
  serverBusy: boolean,
): { state: MeetingOutboxState; turn: QueuedMeetingTurn | null } {
  if (state.sending || serverBusy || state.queued.length === 0) return { state, turn: null };
  const [turn, ...queued] = state.queued;
  return { state: { queued, sending: turn! }, turn: turn! };
}

export function markTurnSent(state: MeetingOutboxState, key: string): MeetingOutboxState {
  if (state.sending?.key !== key) return state;
  return { ...state, sending: null };
}

/** 可重试错误保留原请求 id；409 应回到队列等待，不消耗幂等键。 */
export function returnTurnToQueue(state: MeetingOutboxState, key: string): MeetingOutboxState {
  if (state.sending?.key !== key) return state;
  return { queued: [state.sending, ...state.queued], sending: null };
}
