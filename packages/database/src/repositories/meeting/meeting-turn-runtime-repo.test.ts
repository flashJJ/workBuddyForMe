import { describe, expect, it } from 'vitest';
import { createDatabase } from '../../client';
import { createMeetingTurnRuntimeRepository } from './meeting-turn-runtime-repo';

describe('meeting turn runtime repository', () => {
  it('请求唯一键、结果持久化、turn revision 与过期清理', () => {
    const db = createDatabase(':memory:');
    const runtime = createMeetingTurnRuntimeRepository(db);
    runtime.createRequest({
      meetingId: 'm1', clientRequestId: 'r1', requestHash: 'h1', now: '2026-12-10T00:00:00.000Z',
    });
    expect(runtime.createRequest({
      meetingId: 'm1', clientRequestId: 'r1', requestHash: 'h2',
    })).toBe(false);
    expect(runtime.findRequest('m1', 'r1')?.requestHash).toBe('h1');
    runtime.completeRequest({
      meetingId: 'm1', clientRequestId: 'r1', resultJson: '{"triggered":true,"speakerIds":["a"]}',
      turnId: 't1', now: '2026-12-10T00:00:01.000Z',
    });
    expect(runtime.findRequest('m1', 'r1')).toMatchObject({
      requestHash: 'h1', state: 'completed', turnId: 't1',
      resultJson: '{"triggered":true,"speakerIds":["a"]}',
    });

    runtime.createRequest({
      meetingId: 'm1', clientRequestId: 'running-old', requestHash: 'h2',
      now: '2026-12-01T00:00:00.000Z',
    });
    runtime.createTurn({ id: 't1', meetingId: 'm1', revision: 4, requestKey: 'r1' });
    runtime.finishTurn('t1', 'idle');
    expect(runtime.latestTurn('m1')).toMatchObject({ id: 't1', revision: 4, state: 'idle' });
    expect(runtime.maxRevision()).toBe(4);
    expect(runtime.deleteExpiredRequests('2026-12-11T00:00:00.000Z')).toBe(1);
    expect(runtime.findRequest('m1', 'r1')).toBeNull();
    expect(runtime.findRequest('m1', 'running-old')?.state).toBe('processing');
    db.close();
  });
});
