import { describe, expect, it } from 'vitest';
import type { MeetingMessageRecord } from '@wbfm/shared/types';
import { mergeMeetingMessages, mergeMeetingTurnSnapshot } from './meeting-view';

function message(seq: number, id = `msg-${seq}`): MeetingMessageRecord {
  return {
    id,
    meetingId: 'm1',
    seq,
    speakerKind: 'assistant',
    speakerId: 'a',
    speakerName: 'A',
    content: `line ${seq}`,
    emotionTag: null,
    createdAt: new Date(0).toISOString(),
  };
}

describe('meeting view merge', () => {
  it('按 id/seq 合并 SSE 与 REST 回放，不因重复消息产生重复项', () => {
    const current = [message(2), message(1)];
    const incoming = [message(1), message(3), message(4, 'msg-3')];
    const merged = mergeMeetingMessages(current, incoming);
    expect(merged.map((item) => item.seq)).toEqual([1, 2, 3]);
    expect(mergeMeetingMessages(merged, [message(2)])).toEqual(merged);
  });

  it('重复消息只补齐非空 storyRefs，不重复正文或覆盖已有来源', () => {
    const stored = { ...message(1), storyRefs: [{ kind: 'review' as const, id: 'r1' }] };
    const stale = message(1);
    const merged = mergeMeetingMessages([stale], [stored, message(1, 'different-id')]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.storyRefs).toEqual([{ kind: 'review', id: 'r1' }]);
    expect(mergeMeetingMessages([stored], [stale])[0]?.storyRefs).toEqual(stored.storyRefs);
  });

  it('旧 revision 的 active 详情不能覆盖新 idle/stopped', () => {
    const current = { active: false, revision: 8, state: 'idle' as const };
    expect(mergeMeetingTurnSnapshot(current, { turnActive: true, turnRevision: 7, turnState: 'running' })).toBe(current);
    expect(mergeMeetingTurnSnapshot(current, { turnActive: true, turnRevision: 8, turnState: 'running' })).toBe(current);
    const stopped = { active: false, revision: 9, state: 'stopped' as const };
    expect(mergeMeetingTurnSnapshot(stopped, { turnActive: true, turnRevision: 9, turnState: 'running' })).toBe(stopped);
  });

  it('同一 revision 的 stopped/idle 均为合法终态，缺 revision 不清零当前编号', () => {
    const running = { active: true, revision: 9, state: 'running' as const };
    expect(mergeMeetingTurnSnapshot(running, { turnRevision: 9, turnState: 'stopped' }))
      .toEqual({ active: false, revision: 9, state: 'stopped' });
    expect(mergeMeetingTurnSnapshot(running, { turnRevision: 9, turnState: 'idle' }))
      .toEqual({ active: false, revision: 9, state: 'idle' });
    const stopped = { active: false, revision: 9, state: 'stopped' as const };
    expect(mergeMeetingTurnSnapshot(stopped, { turnActive: false, turnState: null }).revision).toBe(9);
  });

  it('较新详情可以推进 revision，并正确恢复无 turn 的空闲快照', () => {
    const next = mergeMeetingTurnSnapshot(
      { active: false, revision: 8, state: 'idle' },
      { turnActive: true, turnRevision: 9, turnState: 'running' },
    );
    expect(next).toEqual({ active: true, revision: 9, state: 'running' });
    expect(mergeMeetingTurnSnapshot(next, { turnActive: false, turnRevision: 10, turnState: 'idle' }))
      .toEqual({ active: false, revision: 10, state: 'idle' });
    expect(mergeMeetingTurnSnapshot(next, { turnActive: false, turnRevision: 11, turnState: null }))
      .toEqual({ active: false, revision: 11, state: null });
  });
});
