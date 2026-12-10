import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMeetingRepository } from '@wbfm/database';
import { createMeetingHarness, TEST_MEMBERS, waitTurnDone } from '../meeting-test-harness';

describe('v7.1 meeting story runner', () => {
  let h: ReturnType<typeof createMeetingHarness>;
  let repo: ReturnType<typeof createMeetingRepository>;
  beforeEach(() => {
    h = createMeetingHarness();
    repo = createMeetingRepository(h.db);
  });
  afterEach(() => h.cleanup());

  function createMeeting(mode: 'manual' | 'all' | 'auto' = 'manual') {
    return h.service.create({
      topic: '故事回忆', memberIds: TEST_MEMBERS.slice(0, 2).map((m) => m.id), mode,
    });
  }

  it('把 story context 交给 speaker，并将返回的 refs 与消息一起落库', async () => {
    const meeting = createMeeting();
    h.deps.readMeetingStory = () => ({
      isCurrent: () => true,
      recall: () => ({ output: '故事', refs: [], count: 1, truncated: false }),
    });
    h.deps.createSpeaker = () => ({
      async speak(params) {
        expect(params.storyRecall).toBeDefined();
        return {
          content: '根据上周决定',
          storyRefs: [{ kind: 'review', id: 'r1', weekKey: '2026-12-07' }],
        };
      },
    });
    h.service.submitTurn(meeting.id, '@阿策');
    await waitTurnDone(h.service, meeting.id);
    const message = repo.listMessages(meeting.id).find((m) => m.speakerKind === 'assistant');
    expect(message?.content).toBe('根据上周决定');
    expect(message?.storyRefs).toEqual([{ kind: 'review', id: 'r1', weekKey: '2026-12-07' }]);
  });

  it('最终复核 isCurrent=false 时不保存迟到回答或 refs', async () => {
    const meeting = createMeeting();
    h.deps.readMeetingStory = () => ({
      isCurrent: () => false,
      recall: () => ({ output: '', refs: [], count: 0, truncated: false }),
    });
    h.deps.createSpeaker = () => ({
      async speak() {
        return { content: '不应落库', storyRefs: [{ kind: 'event', id: 'e1' }] };
      },
    });
    h.service.submitTurn(meeting.id, '@阿策');
    await waitTurnDone(h.service, meeting.id);
    expect(repo.listMessages(meeting.id).filter((m) => m.speakerKind === 'assistant')).toHaveLength(0);
  });

  it.each(['all', 'auto'] as const)('成员失效的 %s turn 不保存回答，但仍回收 manual 模式', async (mode) => {
    const meeting = createMeeting(mode);
    h.deps.readMeetingStory = () => ({ isCurrent: () => false, recall: () => { throw new Error('stale'); } });
    h.deps.createSpeaker = () => ({
      async speak() { return { content: '不应落库' }; },
    });
    h.service.submitTurn(meeting.id, '@阿策');
    await waitTurnDone(h.service, meeting.id);
    expect(repo.findById(meeting.id)?.mode).toBe('manual');
    expect(h.events.filter((event) => event.event === 'meeting_status'
      && event.data.status === 'active' && event.data.mode === 'manual')).toHaveLength(1);
    expect(repo.listMessages(meeting.id).filter((m) => m.speakerKind === 'assistant')).toHaveLength(0);
  });

  it('发言中助手被删除：迟到回答不落库、不广播 delta，也不继续下一位', async () => {
    const meeting = createMeeting('all');
    const original = h.deps.getMemberName;
    let removed = false;
    h.deps.getMemberName = (id) => removed && id === TEST_MEMBERS[0]!.id ? null : original(id);
    h.deps.createSpeaker = () => ({
      async speak(params) {
        removed = true;
        params.onDelta?.('迟到正文');
        return { content: '不应落库' };
      },
    });
    h.service.submitTurn(meeting.id, '@阿策');
    await waitTurnDone(h.service, meeting.id);
    expect(repo.listMessages(meeting.id).filter((m) => m.speakerKind === 'assistant')).toHaveLength(0);
    expect(h.events.filter((e) => e.event === 'meeting_delta')).toHaveLength(0);
    h.deps.getMemberName = original;
  });

  it('普通回答流期间知识策略变化不拦截 delta 或落库', async () => {
    const meeting = createMeeting();
    let allowed = true;
    h.deps.readMeetingKnowledge = () => ({
      grantVersion: 1, remainingCalls: () => 1, consumeCall: () => true,
      isCurrent: () => true, isAllowed: () => allowed,
      retrieve: async () => ({ output: '', refs: [], count: 0, truncated: false, outputBytes: 0 }),
    });
    h.deps.createSpeaker = () => ({
      async speak(params) {
        allowed = false;
        params.onDelta?.('普通流式正文');
        return { content: '普通流式正文' };
      },
    });
    h.service.submitTurn(meeting.id, '@阿策');
    await waitTurnDone(h.service, meeting.id);
    expect(h.events.filter((e) => e.event === 'meeting_delta')).toHaveLength(1);
    expect(repo.listMessages(meeting.id).filter((m) => m.speakerKind === 'assistant')[0]?.content)
      .toBe('普通流式正文');
  });

  it('会议已结束时失效结果不补发 active 状态', async () => {
    const meeting = createMeeting('all');
    h.deps.readMeetingStory = () => ({ isCurrent: () => false, recall: () => { throw new Error('stale'); } });
    h.deps.createSpeaker = () => ({ async speak() { return { content: '迟到' }; } });
    h.service.submitTurn(meeting.id, '@阿策');
    h.service.finish(meeting.id);
    await waitTurnDone(h.service, meeting.id);
    expect(repo.findById(meeting.id)?.status).toBe('finished');
    expect(h.events.some((event) => event.event === 'meeting_status'
      && event.data.status === 'active')).toBe(false);
  });
});
