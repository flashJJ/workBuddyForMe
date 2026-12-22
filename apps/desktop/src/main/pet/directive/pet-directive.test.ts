import { afterEach, describe, expect, it, vi } from 'vitest';
import { PetDirectiveRelay } from './pet-directive';
import { receipt, request, sentIds } from './pet-directive-fixtures';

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
});
