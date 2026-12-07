import { describe, expect, it, vi } from 'vitest';
import { createMeetingHarness } from '../meeting-test-harness';

function waitForTurn() {
  return new Promise((resolve) => setTimeout(resolve, 30));
}

describe('会议 runner 记忆投影', () => {
  it('每次发言重新读取当前成员，完整成员集合与记忆区块进入 system', async () => {
    const harness = createMeetingHarness();
    const calls: Array<{ speakerId: string; memberIds: string[] }> = [];
    const systems: string[] = [];
    const original = harness.deps.createSpeaker;
    harness.deps.createSpeaker = (target, memberId) => {
      const speaker = original(target, memberId);
      return {
        async speak(params) {
          systems.push(params.system);
          return speaker.speak(params);
        },
      };
    };
    harness.deps.readMeetingMemory = async (params) => {
      calls.push({ speakerId: params.speakerId, memberIds: params.memberIds });
      return { block: `【记忆】${params.speakerId}` };
    };
    const meeting = harness.service.create({
      topic: '记忆测试', memberIds: ['a', 'b'], mode: 'all', modelId: null,
    });
    await harness.service.submitTurn(meeting.id, '开始');
    await waitForTurn();
    expect(calls.map((call) => call.speakerId)).toEqual(['a', 'b']);
    expect(calls[0]?.memberIds).toEqual(['a', 'b']);
    expect(systems[0]).toContain('【记忆】a');
    expect(systems[1]).toContain('【记忆】b');
    expect(systems[1]).not.toContain('【记忆】a');
    expect(harness.events.some((event) =>
      event.event === 'meeting_message' && event.data.message.speakerKind === 'assistant',
    )).toBe(true);
    harness.cleanup();
  });

  it('记忆读取失败不阻断模型发言与消息落库', async () => {
    const harness = createMeetingHarness();
    harness.deps.readMeetingMemory = async () => { throw new Error('memory down'); };
    const meeting = harness.service.create({
      topic: '故障降级', memberIds: ['a', 'b'], mode: 'manual', modelId: null,
    });
    await harness.service.submitTurn(meeting.id, '@阿策 继续');
    await waitForTurn();
    const messages = harness.db.prepare(
      `SELECT COUNT(*) AS n FROM meeting_messages WHERE meeting_id = ? AND speaker_kind='assistant'`,
    ).get(meeting.id) as { n: number };
    expect(messages.n).toBe(1);
    harness.cleanup();
  });

  it('活动 turn 未收尾时 finish 不提前整理，finally 后只调度一次', async () => {
    const harness = createMeetingHarness();
    const finished = vi.fn();
    harness.deps.onMeetingFinished = finished;
    const meeting = harness.service.create({
      topic: '结束时序', memberIds: ['a'], mode: 'manual', modelId: null,
    });
    const release = harness.deferSpeak('a');
    harness.service.submitTurn(meeting.id, '@阿策 继续');
    await waitForTurn();

    harness.service.finish(meeting.id);
    expect(finished).not.toHaveBeenCalled();
    release();
    await harness.service.stopCurrentTurn(meeting.id);
    expect(finished).toHaveBeenCalledTimes(1);
    harness.cleanup();
  });

  it('未提供记忆钩子时保持旧行为，system 不含记忆区块', async () => {
    const harness = createMeetingHarness();
    const systems: string[] = [];
    const original = harness.deps.createSpeaker;
    harness.deps.createSpeaker = (target, memberId) => {
      const speaker = original(target, memberId);
      return {
        async speak(params) {
          systems.push(params.system);
          return speaker.speak(params);
        },
      };
    };
    const meeting = harness.service.create({
      topic: '旧行为', memberIds: ['a', 'b'], mode: 'manual', modelId: null,
    });
    await harness.service.submitTurn(meeting.id, '@阿策 继续');
    await waitForTurn();
    expect(systems).toHaveLength(1);
    expect(systems[0]).not.toContain('已授权记忆背景');
    harness.cleanup();
  });
});
