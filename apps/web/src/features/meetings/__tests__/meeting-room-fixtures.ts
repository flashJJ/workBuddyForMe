import type { MeetingDetailView } from '@wbfm/shared/types';

export function detail(overrides: Partial<MeetingDetailView> = {}): MeetingDetailView {
  return {
    meeting: {
      id: 'm1',
      topic: '同步测试',
      status: 'active',
      mode: 'manual',
      autoRounds: 0,
      memberIds: ['a'],
      modelId: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    members: [{ id: 'a', name: '甲' }],
    messages: [],
    turnActive: false,
    turn: {
      id: 'turn',
      meetingId: 'm1',
      state: 'idle',
      revision: 4,
      requestId: null,
      startedAt: null,
      endedAt: null,
    },
    ...overrides,
  } as MeetingDetailView;
}

export function sseEvent(event: string, data: unknown): Uint8Array {
  return new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}
