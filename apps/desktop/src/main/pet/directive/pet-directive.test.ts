import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  petPerformanceReceiptSchema,
  type PetPerformanceRequest,
} from '@wbfm/shared/schemas';
import { PetDirectiveRelay } from './pet-directive';

function request(requestId = 'req-1') {
  return { requestId, command: { kind: 'say', text: '你好' } };
}

function receipt(requestId = 'req-1', status: 'completed' | 'rejected' = 'completed') {
  return status === 'completed'
    ? { requestId, status, ok: true, startedAt: 1, finishedAt: 2 }
    : { requestId, status, ok: false, startedAt: 1, finishedAt: 2, reason: 'busy' as const };
}

function sentIds(send: ReturnType<typeof vi.fn>): string[] {
  return send.mock.calls.map(([item]) => (item as PetPerformanceRequest).requestId);
}

describe('v6.3 M1：表演指令中继', () => {
  afterEach(() => vi.useRealTimers());

  it('转发使用唯一 attempt wireId，回执恢复原 requestId', async () => {
    const send = vi.fn(() => true);
    const relay = new PetDirectiveRelay({ send, now: () => 1_000 });
    const pending = relay.perform(request());
    const wireId = sentIds(send)[0]!;
    expect(wireId).toBe('a1');
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ rootRequestId: 'req-1' }));

    relay.confirm(receipt('req-other'));
    relay.confirm(receipt(wireId));
    await expect(pending).resolves.toMatchObject({ requestId: 'req-1', status: 'completed', ok: true });
    expect(relay.busy).toBe(false);
  });

  it('首尾空格的外部 ID 统一 trim：回执与定向取消均能匹配', async () => {
    const send = vi.fn(() => true);
    const sendCancel = vi.fn();
    const relay = new PetDirectiveRelay({ send, sendCancel, now: () => 1_000 });
    const pending = relay.perform(request('  req-trim  '));
    const wireId = sentIds(send)[0]!;
    expect(wireId).toBe('a1');
    expect(relay.requestCancel(' req-trim ')).toBe(true);
    expect(sendCancel).toHaveBeenCalledWith(wireId);
    relay.confirm(receipt(wireId));
    await expect(pending).resolves.toMatchObject({ requestId: 'req-trim' });
  });

  it('同通道第二条 busy；第一条按 wireId 完成', async () => {
    const send = vi.fn(() => true);
    const relay = new PetDirectiveRelay({ send, now: () => 1_000 });
    const first = relay.perform(request('req-1'));
    await expect(relay.perform(request('req-2'))).resolves.toMatchObject({ requestId: 'req-2', reason: 'busy' });
    expect(send).toHaveBeenCalledTimes(1);
    relay.confirm(receipt(sentIds(send)[0]));
    await expect(first).resolves.toMatchObject({ status: 'completed' });
  });

  it('不同通道可并行，回执各自恢复外部 requestId 与关联', async () => {
    const send = vi.fn(() => true);
    const relay = new PetDirectiveRelay({ send, now: () => 1_000 });
    const subtitle = relay.perform({
      requestId: 'say-1', intentId: 'intent-say', activityId: 'act-say',
      command: { kind: 'say', text: '你好' },
    });
    const camera = relay.perform({ requestId: 'cam-1', command: { kind: 'camera', preset: 'close' } });
    const [sayWire, camWire] = sentIds(send);
    relay.confirm(receipt(camWire));
    await expect(camera).resolves.toMatchObject({ requestId: 'cam-1', status: 'completed' });
    relay.confirm(receipt(sayWire));
    await expect(subtitle).resolves.toMatchObject({
      requestId: 'say-1', intentId: 'intent-say', activityId: 'act-say', status: 'completed',
    });
    expect(relay.busy).toBe(false);
  });

  it('requestCancel 按外部 ID 找到 wireId；超时也定向停止当前 attempt', async () => {
    vi.useFakeTimers();
    const send = vi.fn(() => true);
    const sendCancel = vi.fn();
    const relay = new PetDirectiveRelay({ send, sendCancel, timeoutMs: 1_000 });
    const first = relay.perform(request('req-1'));
    const firstWire = sentIds(send)[0]!;
    expect(relay.requestCancel('missing')).toBe(false);
    expect(relay.requestCancel('')).toBe(false);
    expect(relay.requestCancel('   ')).toBe(false);
    expect(sendCancel).not.toHaveBeenCalled();
    expect(relay.requestCancel('req-1')).toBe(true);
    expect(sendCancel).toHaveBeenLastCalledWith(firstWire);
    relay.confirm(receipt(firstWire, 'rejected'));
    await first;

    const timeout = relay.perform(request('req-timeout'));
    const timeoutWire = sentIds(send)[1]!;
    vi.advanceTimersByTime(1_000);
    await expect(timeout).resolves.toMatchObject({ requestId: 'req-timeout', reason: 'channel_offline' });
    expect(sendCancel).toHaveBeenLastCalledWith(timeoutWire);
  });

  it('窗口未 ready 时保留请求且不启动执行超时；markReady 后才投递', async () => {
    vi.useFakeTimers();
    const send = vi.fn(() => true);
    let ready = false;
    const relay = new PetDirectiveRelay({
      send, ready: () => ready, readyTimeoutMs: 1_000, timeoutMs: 200,
    });
    const pending = relay.perform(request('early'));
    expect(send).not.toHaveBeenCalled();
    vi.advanceTimersByTime(800);
    expect(relay.busy).toBe(true);
    ready = true;
    relay.markReady();
    const wireId = sentIds(send)[0]!;
    expect(send).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(199);
    expect(relay.busy).toBe(true);
    relay.confirm(receipt(wireId));
    await expect(pending).resolves.toMatchObject({ status: 'completed' });
  });

  it('ready 等待中定向取消立即 aborted，不向渲染层发取消', async () => {
    const send = vi.fn(() => true);
    const sendCancel = vi.fn();
    const relay = new PetDirectiveRelay({ send, sendCancel, ready: () => false });
    const pending = relay.perform(request('early-cancel'));
    expect(relay.requestCancel('early-cancel')).toBe(true);
    await expect(pending).resolves.toMatchObject({ status: 'aborted', reason: 'cancelled' });
    expect(send).not.toHaveBeenCalled();
    expect(sendCancel).not.toHaveBeenCalled();
    expect(relay.busy).toBe(false);
  });

  it('冷启动默认等待 ready 超过 10s；设置/模型就绪后补发首条指令', async () => {
    vi.useFakeTimers();
    const send = vi.fn(() => true);
    let ready = false;
    const relay = new PetDirectiveRelay({ send, ready: () => ready, now: () => 1_000 });
    const pending = relay.perform(request('cold-boot'));
    vi.advanceTimersByTime(25_000);
    expect(send).not.toHaveBeenCalled();
    ready = true;
    relay.markReady();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ rootRequestId: 'cold-boot' }));
    relay.confirm(receipt(sentIds(send)[0]!));
    await expect(pending).resolves.toMatchObject({ requestId: 'cold-boot', status: 'completed' });
  });

  it('ready 超时返回 channel_offline 并释放通道；迟到 ready 不投递', async () => {
    vi.useFakeTimers();
    const send = vi.fn(() => true);
    let ready = false;
    const relay = new PetDirectiveRelay({
      send, ready: () => ready, readyTimeoutMs: 500,
    });
    const pending = relay.perform(request('early-timeout'));
    vi.advanceTimersByTime(500);
    await expect(pending).resolves.toMatchObject({ reason: 'channel_offline' });
    ready = true;
    relay.markReady();
    expect(send).not.toHaveBeenCalled();
    expect(relay.busy).toBe(false);
  });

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
