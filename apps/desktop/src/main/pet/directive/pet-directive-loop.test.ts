import { describe, expect, it, vi } from 'vitest';
import { petPerformanceReceiptSchema } from '@wbfm/shared/schemas';
import { PetDirectiveRelay } from './pet-directive';
import { receipt, request, sentIds } from './pet-directive-fixtures';

describe('v6.3 M1：表演指令中继（loop/超时与清理）', () => {
  it('已完成的 vrma loop 保留定向取消路由；普通 motion 不保留', async () => {
    const send = vi.fn(() => true);
    const sendCancel = vi.fn();
    const relay = new PetDirectiveRelay({ send, sendCancel, now: () => 1_000 });
    const looping = {
      requestId: 'loop-1',
      command: { kind: 'motion' as const, id: 'vrma:wave', loop: true },
    };
    const pending = relay.perform(looping);
    const wireId = sentIds(send)[0]!;
    relay.confirm(receipt(wireId));
    await expect(pending).resolves.toMatchObject({ status: 'completed' });
    expect(relay.busy).toBe(false);
    expect(relay.requestCancel('loop-1')).toBe(true);
    expect(sendCancel).toHaveBeenCalledWith(wireId);
    // 路由是一次性的：再次取消不能重复发。
    expect(relay.requestCancel('loop-1')).toBe(false);

    const legacy = relay.perform({
      requestId: 'loop-legacy',
      command: { kind: 'motion', id: 'motion:old.vrma', loop: true },
    });
    const legacyWire = sentIds(send)[1]!;
    relay.confirm(receipt(legacyWire));
    await legacy;
    expect(relay.requestCancel('loop-legacy')).toBe(true);
    expect(sendCancel).toHaveBeenCalledWith(legacyWire);

    const ordinary = relay.perform(request('say-1'));
    const sayWire = sentIds(send)[2]!;
    relay.confirm(receipt(sayWire));
    await ordinary;
    expect(relay.requestCancel('say-1')).toBe(false);
  });

  it('sequence 内的 vrma loop 完成后也保留定向取消路由', async () => {
    const send = vi.fn(() => true);
    const sendCancel = vi.fn();
    const relay = new PetDirectiveRelay({ send, sendCancel, now: () => 1_000 });
    const pending = relay.perform({
      requestId: 'seq-loop',
      command: {
        kind: 'sequence', totalMs: 5_000,
        items: [{ atMs: 0, directive: { kind: 'motion', id: 'vrma:wave', loop: true } }],
      },
    });
    const wireId = sentIds(send)[0]!;
    relay.confirm(receipt(wireId));
    await pending;
    expect(relay.requestCancel('seq-loop')).toBe(true);
    expect(sendCancel).toHaveBeenCalledWith(wireId);
  });

  it('桌宠未开/非法请求不进入 pending', async () => {
    const offline = new PetDirectiveRelay({ send: () => false, now: () => 1_000 });
    await expect(offline.perform(request())).resolves.toMatchObject({ reason: 'channel_offline' });
    const invalid = new PetDirectiveRelay({ send: () => true, now: () => 1_000 });
    await expect(invalid.perform({ requestId: 'bad-1', command: { kind: 'dance' } }))
      .resolves.toMatchObject({ requestId: 'bad-1', reason: 'unknown_capability' });
    const oversized = await invalid.perform({
      requestId: 'x'.repeat(65), command: { kind: 'dance' },
    });
    expect(oversized.requestId).toBe('unknown');
    expect(petPerformanceReceiptSchema.safeParse(oversized).success).toBe(true);
    expect(invalid.busy).toBe(false);
  });

  it('超时与关窗清理 pending；旧 wire 回执不能复活请求', async () => {
    vi.useFakeTimers();
    const send = vi.fn(() => true);
    const relay = new PetDirectiveRelay({ send, timeoutMs: 1_000 });
    const timeout = relay.perform(request('timeout'));
    const timeoutWire = sentIds(send)[0]!;
    vi.advanceTimersByTime(1_000);
    await timeout;
    relay.confirm(receipt(timeoutWire));
    expect(relay.busy).toBe(false);

    const closing = relay.perform(request('close'));
    const closeWire = sentIds(send)[1]!;
    relay.cancel('桌宠窗口已关闭');
    await expect(closing).resolves.toMatchObject({ status: 'aborted', detail: '桌宠窗口已关闭' });
    relay.confirm(receipt(closeWire));
    expect(relay.busy).toBe(false);
  });

  it('同外部 requestId 超时重试：旧 attempt 迟到 completed 不终结新 attempt', async () => {
    vi.useFakeTimers();
    const send = vi.fn(() => true);
    const relay = new PetDirectiveRelay({ send, timeoutMs: 1_000 });
    const old = relay.perform(request('same'));
    const oldWire = sentIds(send)[0]!;
    vi.advanceTimersByTime(1_000);
    await old;

    const current = relay.perform({ ...request('same'), intentId: 'new-intent' });
    const currentWire = sentIds(send)[1]!;
    expect(currentWire).not.toBe(oldWire);
    relay.confirm({ ...receipt(oldWire), intentId: 'old-intent' });
    expect(relay.busy).toBe(true);

    relay.confirm(receipt(currentWire));
    await expect(current).resolves.toMatchObject({
      requestId: 'same', intentId: 'new-intent', status: 'completed',
    });
  });

  it('sequence 超时按时间轴总长估算', async () => {
    vi.useFakeTimers();
    const relay = new PetDirectiveRelay({ send: () => true });
    const pending = relay.perform({
      requestId: 'seq-1',
      command: {
        kind: 'sequence',
        items: [{ atMs: 0, directive: { kind: 'say', text: '一段' } }], totalMs: 4_000,
      },
    });
    vi.advanceTimersByTime(8_999);
    expect(relay.busy).toBe(true);
    vi.advanceTimersByTime(1);
    await expect(pending).resolves.toMatchObject({ requestId: 'seq-1', reason: 'channel_offline' });
    expect(relay.busy).toBe(false);
  });
});
