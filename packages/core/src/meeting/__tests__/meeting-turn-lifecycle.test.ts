import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMeetingRepository } from '@wbfm/database';
import {
  createMeetingHarness,
  TEST_MEMBERS,
  waitTurnDone,
  type MeetingHarness,
} from '../meeting-test-harness';

describe('v6.19 meeting turn lifecycle', () => {
  let h: MeetingHarness;
  let repo: ReturnType<typeof createMeetingRepository>;

  beforeEach(() => {
    h = createMeetingHarness();
    repo = createMeetingRepository(h.db);
  });
  afterEach(() => h.cleanup());

  const create = (mode: 'manual' | 'all' | 'auto' = 'manual', memberCount = 3) =>
    h.service.create({
      topic: 'turn lifecycle',
      memberIds: TEST_MEMBERS.slice(0, memberCount).map((m) => m.id),
      mode,
    });

  it('停止保留 active，释放锁后可继续且 auto 收回 manual', async () => {
    const m = create('auto');
    h.hang('a');
    h.service.submitTurn(m.id, '@阿策');
    await new Promise((r) => setTimeout(r, 30));
    await expect(h.service.stopCurrentTurn(m.id)).resolves.toEqual({ stopped: true });
    expect(h.service.getDetail(m.id)!.meeting.status).toBe('active');
    expect(h.service.getDetail(m.id)!.meeting.mode).toBe('manual');
    expect(h.service.isActive(m.id)).toBe(false);
    expect(h.service.getDetail(m.id)?.turn).toMatchObject({ state: 'stopped' });
    await expect(h.service.stopCurrentTurn(m.id)).resolves.toEqual({ stopped: false });

    h.setScript('b', '我继续');
    h.service.submitTurn(m.id, '@阿审');
    await waitTurnDone(h.service, m.id);
    expect(repo.listMessages(m.id).some((x) => x.speakerId === 'b')).toBe(true);
  });

  it('停止后迟到的模型成功响应不得落库', async () => {
    const m = create('manual', 2);
    const release = h.deferSpeak('a');
    h.service.submitTurn(m.id, '@阿策');
    await new Promise((r) => setTimeout(r, 30));
    const stopping = h.service.stopCurrentTurn(m.id);
    release();
    await expect(stopping).resolves.toEqual({ stopped: true });
    expect(h.service.isActive(m.id)).toBe(false);
    expect(repo.listMessages(m.id).filter((x) => x.speakerKind === 'assistant')).toHaveLength(0);
  });

  it('多成员停止保留已完成成员，不写入被中止成员的迟到回应', async () => {
    const m = create('manual', 2);
    h.setScript('a', 'A 已完成');
    const releaseB = h.deferSpeak('b');
    h.service.submitTurn(m.id, '@阿策 @阿审');
    await new Promise((r) => setTimeout(r, 50));
    const stopping = h.service.stopCurrentTurn(m.id);
    releaseB();
    await stopping;
    const assistant = repo.listMessages(m.id).filter((x) => x.speakerKind === 'assistant');
    expect(assistant.map((x) => x.speakerId)).toEqual(['a']);
    expect(assistant[0]!.content).toBe('A 已完成');
  });

  it('生成前/完成后停止为 no-op，不删除用户或已落库消息', async () => {
    const m = create('manual', 2);
    expect(h.service.submitTurn(m.id, '只留存用户消息').triggered).toBe(false);
    await expect(h.service.stopCurrentTurn(m.id)).resolves.toEqual({ stopped: false });
    expect(repo.listMessages(m.id).map((x) => x.content)).toContain('只留存用户消息');

    h.setScript('a', '已完成');
    h.service.submitTurn(m.id, '@阿策');
    await waitTurnDone(h.service, m.id);
    const before = repo.listMessages(m.id).length;
    await expect(h.service.stopCurrentTurn(m.id)).resolves.toEqual({ stopped: false });
    expect(repo.listMessages(m.id)).toHaveLength(before);
    expect(h.service.getDetail(m.id)?.turn?.state).toBe('idle');
  });

  it('最近 turn 按会议隔离；requestId 重试不重复落用户消息', async () => {
    const a = create('manual');
    const b = create('manual');
    h.setScript('a', 'A 完成');
    h.service.submitTurn(a.id, '@阿策');
    await waitTurnDone(h.service, a.id);
    expect(h.service.getDetail(a.id)?.turn?.state).toBe('idle');
    expect(h.service.getDetail(b.id)?.turn).toBeNull();

    const first = h.service.submitTurn(b.id, '只保存一次', 'request-lifecycle-1');
    const retry = h.service.submitTurn(b.id, '只保存一次', 'request-lifecycle-1');
    expect(retry).toEqual({ ...first, replayed: true });
    expect(repo.listMessages(b.id).filter((x) => x.speakerKind === 'user')).toHaveLength(1);
    await waitTurnDone(h.service, b.id);
  });
});
