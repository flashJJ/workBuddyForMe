import { afterEach, describe, expect, it } from 'vitest';
import { createMeetingHarness, type MeetingHarness } from '../meeting-test-harness';
import { createMeetingService } from '../meeting-service';
import { createMeetingTurnRuntimeRepository } from '@wbfm/database';
import { createHash } from 'node:crypto';

let h: MeetingHarness | null = null;
afterEach(() => { h?.cleanup(); h = null; });

describe('v7.2 服务重启 turn 对账', () => {
  it('遗留 running 收敛 interrupted，消息保留且同 requestId 不自动重放', () => {
    h = createMeetingHarness();
    const harness = h;
    const meeting = harness.service.create({
      topic: '重启', memberIds: ['a'], mode: 'manual', modelId: null,
      memoryReadEnabled: false, memoryCaptureEnabled: false, storyRecallEnabled: false,
    });
    const runtime = createMeetingTurnRuntimeRepository(harness.db);
    runtime.createTurn({ id: 'old-turn', meetingId: meeting.id, revision: 4, requestKey: 'old-request' });
    const content = '已保存的问题';
    const requestHash = createHash('sha256').update(content).digest('hex');
    runtime.createRequest({ meetingId: meeting.id, clientRequestId: 'old-request', requestHash });
    runtime.completeRequest({
      meetingId: meeting.id, clientRequestId: 'old-request',
      resultJson: JSON.stringify({ triggered: true, speakerIds: ['a'] }), turnId: 'old-turn',
    });
    harness.db.prepare(
      `INSERT INTO meeting_messages(id,meeting_id,seq,speaker_kind,speaker_id,speaker_name,content,created_at)
       VALUES('old-user',?,1,'user',NULL,'用户','已保存的问题','2026-12-10T00:00:00Z')`,
    ).run(meeting.id);

    const restored = createMeetingService(harness.deps);
    const detail = restored.getDetail(meeting.id)!;
    expect(detail.meeting.status).toBe('active');
    expect(detail.turn).toMatchObject({ id: 'old-turn', revision: 4, state: 'interrupted' });
    expect(detail.turnActive).toBe(false);
    expect(detail.messages).toHaveLength(1);
    expect(restored.submitTurn(meeting.id, '已保存的问题', 'old-request')).toMatchObject({
      interrupted: true, replayed: true,
    });
    expect(harness.calls.a ?? 0).toBe(0);
    expect(restored.getDetail(meeting.id)!.messages).toHaveLength(1);

    // 再重启一次：interrupted 不重复广播，也不改变状态。
    const again = createMeetingService(harness.deps);
    expect(again.getDetail(meeting.id)!.turn?.state).toBe('interrupted');
    expect(harness.events.filter((e) => e.event === 'meeting_turn_state')).toHaveLength(1);
  });

  it('无 turn 的孤儿 processing 请求也收敛为 interrupted，不自动执行', () => {
    h = createMeetingHarness();
    const harness = h;
    const meeting = harness.service.create({
      topic: '孤儿请求', memberIds: ['a'], mode: 'manual', modelId: null,
    });
    const content = '崩溃前已保存的草稿';
    createMeetingTurnRuntimeRepository(harness.db).createRequest({
      meetingId: meeting.id, clientRequestId: 'orphan-request',
      requestHash: createHash('sha256').update(content).digest('hex'),
    });
    const restored = createMeetingService(harness.deps);
    expect(restored.submitTurn(meeting.id, content, 'orphan-request')).toMatchObject({
      interrupted: true, replayed: true,
    });
    expect(() => restored.submitTurn(meeting.id, '不同内容', 'orphan-request'))
      .toThrow(/同一 requestId/);
    expect(harness.calls.a ?? 0).toBe(0);
    expect(restored.getDetail(meeting.id)!.messages).toHaveLength(0);
  });

  it('finished 会议的遗留 running 只收敛数据库，不广播 active turn 事件', () => {
    h = createMeetingHarness();
    const harness = h;
    const meeting = harness.service.create({
      topic: '已结束', memberIds: ['a'], mode: 'manual', modelId: null,
      memoryReadEnabled: false, memoryCaptureEnabled: false, storyRecallEnabled: false,
    });
    harness.service.finish(meeting.id);
    createMeetingTurnRuntimeRepository(harness.db)
      .createTurn({ id: 'finished-turn', meetingId: meeting.id, revision: 8 });

    const restored = createMeetingService(harness.deps);
    expect(restored.getDetail(meeting.id)!.meeting.status).toBe('finished');
    expect(harness.events.filter((e) => e.event === 'meeting_turn_state')).toHaveLength(0);
  });
});
