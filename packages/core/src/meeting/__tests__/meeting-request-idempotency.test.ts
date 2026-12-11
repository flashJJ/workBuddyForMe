import { afterEach, describe, expect, it } from 'vitest';
import { createMeetingHarness, waitTurnDone, type MeetingHarness } from '../meeting-test-harness';
import { createMeetingService } from '../meeting-service';

let h: MeetingHarness | null = null;
afterEach(() => { h?.cleanup(); h = null; });

function create() {
  h = createMeetingHarness();
  return h;
}

describe('v7.2 会议请求持久幂等', () => {
  it('进行中的相同请求直接重放；完成后重建 service 仍不重复落库', async () => {
    const harness = create();
    const meeting = harness.service.create({
      topic: '幂等', memberIds: ['a'], mode: 'manual', modelId: null,
      memoryReadEnabled: false, memoryCaptureEnabled: false, storyRecallEnabled: false,
    });
    harness.hang('a');
    const first = harness.service.submitTurn(meeting.id, '@阿策 请发言', 'req-1');
    expect(first).toMatchObject({ triggered: true, speakerIds: ['a'] });
    expect(harness.service.submitTurn(meeting.id, '@阿策 请发言', 'req-1'))
      .toMatchObject({ ...first, replayed: true });
    await waitTurnDone(harness.service, meeting.id).catch(() => undefined);
    harness.service.abort(meeting.id);
    await new Promise((resolve) => setTimeout(resolve, 30));

    // 用同一 DB 重建 service，模拟进程重启后的内存 Map 丢失。
    const restored = createMeetingService(harness.deps);
    expect(restored.submitTurn(meeting.id, '@阿策 请发言', 'req-1'))
      .toMatchObject({ ...first, replayed: true });
    const userMessages = restored.getDetail(meeting.id)!.messages.filter((m) => m.speakerKind === 'user');
    expect(userMessages).toHaveLength(1);
    expect(harness.calls.a ?? 0).toBe(1);
  });

  it('claim 后初始化失败收敛 interrupted，不会永久卡 processing 或 active', () => {
    const harness = create();
    const meeting = harness.service.create({
      topic: '初始化失败', memberIds: ['a'], mode: 'manual', modelId: null,
    });
    harness.db.prepare(`CREATE TRIGGER fail_meeting_message_insert
      BEFORE INSERT ON meeting_messages BEGIN SELECT RAISE(ABORT, 'injected'); END`).run();
    expect(() => harness.service.submitTurn(meeting.id, '@阿策 请发言', 'req-init-fail')).toThrow(/injected/);
    expect(harness.service.isActive(meeting.id)).toBe(false);
    harness.db.prepare('DROP TRIGGER fail_meeting_message_insert').run();
    expect(harness.service.submitTurn(meeting.id, '@阿策 请发言', 'req-init-fail')).toMatchObject({
      interrupted: true, replayed: true,
    });
    expect(harness.calls.a ?? 0).toBe(0);
    expect(harness.service.getDetail(meeting.id)!.messages).toHaveLength(0);
  });

  it('turn 启动后的完成账本异常不 abort live turn；同 key 可从 active result 重放', async () => {
    const harness = create();
    const meeting = harness.service.create({
      topic: '完成账本失败', memberIds: ['a'], mode: 'manual', modelId: null,
    });
    harness.hang('a');
    harness.db.prepare(`CREATE TRIGGER fail_request_completion
      BEFORE UPDATE ON meeting_turn_requests BEGIN SELECT RAISE(ABORT, 'injected completion'); END`).run();
    expect(() => harness.service.submitTurn(meeting.id, '@阿策 请发言', 'req-complete-fail'))
      .toThrow(/injected completion/);
    expect(harness.service.isActive(meeting.id)).toBe(true);

    harness.db.prepare('DROP TRIGGER fail_request_completion').run();
    expect(harness.service.submitTurn(meeting.id, '@阿策 请发言', 'req-complete-fail'))
      .toMatchObject({ triggered: true, replayed: true });
    expect(harness.service.isActive(meeting.id)).toBe(true);
    await harness.service.stopCurrentTurn(meeting.id);
    await waitTurnDone(harness.service, meeting.id);
    expect(harness.calls.a ?? 0).toBe(1);
  });

  it('同 requestId 不同内容冲突；无 @ 请求也持久化首次结果', () => {
    const harness = create();
    const meeting = harness.service.create({
      topic: '冲突', memberIds: ['a'], mode: 'manual', modelId: null,
      memoryReadEnabled: false, memoryCaptureEnabled: false, storyRecallEnabled: false,
    });
    harness.service.submitTurn(meeting.id, '只保存', 'req-empty');
    expect(harness.service.submitTurn(meeting.id, '只保存', 'req-empty'))
      .toMatchObject({ triggered: false, replayed: true });
    expect(() => harness.service.submitTurn(meeting.id, '改内容', 'req-empty'))
      .toThrow(/同一 requestId/);
    expect(harness.service.getDetail(meeting.id)!.messages).toHaveLength(1);
  });
});
