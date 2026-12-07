import type { MeetingMessageRecord } from '@wbfm/shared/types';

/** 详情响应可能比 SSE 更旧；消息按 id/seq 合并，避免回放或轮询重复。 */
export function mergeMeetingMessages(
  current: MeetingMessageRecord[],
  incoming: MeetingMessageRecord[],
): MeetingMessageRecord[] {
  const ids = new Set<string>();
  const seqs = new Set<number>();
  const merged: MeetingMessageRecord[] = [];
  for (const message of [...current, ...incoming]) {
    if (ids.has(message.id) || seqs.has(message.seq)) continue;
    ids.add(message.id);
    seqs.add(message.seq);
    merged.push(message);
  }
  return merged.sort((a, b) => a.seq - b.seq);
}

export type MeetingTurnState = 'running' | 'idle' | 'stopped';

export interface MeetingTurnSnapshot {
  active: boolean;
  revision: number;
  state: MeetingTurnState | null;
}

export interface MeetingTurnInput {
  turnActive?: boolean;
  turnRevision?: number;
  turnState?: MeetingTurnState | null;
}

export function createMeetingRequestId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/** 同一 revision 只允许 running 收敛到 idle/stopped；终态之间不能互相覆盖。 */
function isStaleTurnState(current: MeetingTurnState, incoming: MeetingTurnState): boolean {
  return current !== 'running' && incoming === 'running';
}

/**
 * REST 与 SSE 可能乱序：旧 revision 不覆盖新 turn；同 revision 的 idle/stopped
 * 不被较早发出的 running 快照覆盖。会议终态不被旧 active 行复活。
 */
export function mergeMeetingTurnSnapshot(
  current: MeetingTurnSnapshot | null,
  detail: MeetingTurnInput,
): MeetingTurnSnapshot {
  const revision = detail.turnRevision ?? current?.revision ?? 0;
  if (current && revision < current.revision) return current;
  if (current && revision === current.revision && current.state && detail.turnState) {
    if (isStaleTurnState(current.state, detail.turnState)) return current;
  }
  const state = detail.turnState ?? (detail.turnActive ? 'running' : null);
  return {
    active: state === 'running',
    revision,
    state,
  };
}

export function shouldApplyMeetingTurnEvent(
  current: MeetingTurnSnapshot | null,
  event: { revision?: number; state: MeetingTurnState },
): boolean {
  if (!current || event.revision === undefined) return true;
  if (event.revision < current.revision) return false;
  if (event.revision === current.revision && current.state) {
    return !isStaleTurnState(current.state, event.state);
  }
  return true;
}
