import { afterEach, describe, expect, it, vi } from 'vitest';
import { PetDirectiveRelay } from './pet-directive';

function request(requestId = 'req-1') {
  return { requestId, command: { kind: 'say', text: '你好' } };
}

function receipt(requestId = 'req-1', status: 'completed' | 'rejected' = 'completed') {
  return status === 'completed'
    ? { requestId, status, ok: true, startedAt: 1, finishedAt: 2 }
    : {
        requestId,
        status,
        ok: false,
        startedAt: 1,
        finishedAt: 2,
        reason: 'busy' as const,
      };
}

describe('v6.3 M1：表演指令中继', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('转发后按 requestId 配对回执', async () => {
    const send = vi.fn(() => true);
    const relay = new PetDirectiveRelay({ send, now: () => 1_000 });
    const pending = relay.perform(request());

    expect(send).toHaveBeenCalledWith(expect.objectContaining({ requestId: 'req-1' }));
    expect(relay.busy).toBe(true);

    relay.confirm(receipt('req-other')); // 迟到/错配回执不生效
    expect(relay.busy).toBe(true);

    relay.confirm(receipt());
    await expect(pending).resolves.toMatchObject({ status: 'completed', ok: true });
    expect(relay.busy).toBe(false);
  });

  it('同一时刻只允许一条指令，第二条回 busy', async () => {
    const send = vi.fn(() => true);
    const relay = new PetDirectiveRelay({ send, now: () => 1_000 });
    const first = relay.perform(request('req-1'));
    await expect(relay.perform(request('req-2'))).resolves.toMatchObject({
      requestId: 'req-2',
      status: 'rejected',
      reason: 'busy',
    });
    expect(send).toHaveBeenCalledTimes(1);

    relay.confirm(receipt('req-1'));
    await expect(first).resolves.toMatchObject({ status: 'completed' });
  });

  it('桌宠未开时回 channel_offline', async () => {
    const relay = new PetDirectiveRelay({ send: () => false, now: () => 1_000 });
    await expect(relay.perform(request())).resolves.toMatchObject({
      status: 'rejected',
      reason: 'channel_offline',
    });
  });

  it('非法请求回 unknown_capability，并保留可读 requestId', async () => {
    const relay = new PetDirectiveRelay({ send: () => true, now: () => 1_000 });
    await expect(
      relay.perform({ requestId: 'bad-1', command: { kind: 'dance' } }),
    ).resolves.toMatchObject({
      requestId: 'bad-1',
      status: 'rejected',
      reason: 'unknown_capability',
    });
    expect(relay.busy).toBe(false);
  });

  it('超时回 channel_offline，不留下挂起请求', async () => {
    vi.useFakeTimers();
    const relay = new PetDirectiveRelay({ send: () => true, timeoutMs: 1_000 });
    const pending = relay.perform(request());
    vi.advanceTimersByTime(1_000);
    await expect(pending).resolves.toMatchObject({
      status: 'rejected',
      reason: 'channel_offline',
    });
    expect(relay.busy).toBe(false);
  });

  it('关窗取消进行中的指令：aborted + channel_offline', async () => {
    const relay = new PetDirectiveRelay({ send: () => true, now: () => 1_000 });
    const pending = relay.perform(request());
    relay.cancel('桌宠窗口已关闭');
    await expect(pending).resolves.toMatchObject({
      status: 'aborted',
      reason: 'channel_offline',
      detail: '桌宠窗口已关闭',
    });
    expect(relay.busy).toBe(false);
  });

  it('sequence 超时按时间轴总长估算（totalMs + 5s 余量）', async () => {
    vi.useFakeTimers();
    const relay = new PetDirectiveRelay({ send: () => true });
    const pending = relay.perform({
      requestId: 'seq-1',
      command: {
        kind: 'sequence',
        items: [{ atMs: 0, directive: { kind: 'say', text: '一段' } }],
        totalMs: 4_000,
      },
    });
    vi.advanceTimersByTime(8_999);
    expect(relay.busy).toBe(true);
    vi.advanceTimersByTime(1);
    await expect(pending).resolves.toMatchObject({
      requestId: 'seq-1',
      status: 'rejected',
      reason: 'channel_offline',
    });
    expect(relay.busy).toBe(false);
  });
});
