import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatBytes } from './format';
import { clamp, clamp01 } from './math';
import { sleep } from './sleep';

describe('v7.35 共享工具：clamp / clamp01', () => {
  it('clamp 边界：区间内透传、越界收敛、min === max', () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-1, 0, 10)).toBe(0);
    expect(clamp(99, 0, 10)).toBe(10);
    expect(clamp(0, 0, 0)).toBe(0);
    expect(clamp(0.25, 0, 1)).toBe(0.25);
  });

  it('clamp 允许负数区间与小数', () => {
    expect(clamp(-5, -10, -1)).toBe(-5);
    expect(clamp(-20, -10, -1)).toBe(-10);
    expect(clamp(0.123, 0.1, 0.2)).toBe(0.123);
  });

  it('clamp 在 min > max 时返回 min（沿用原 transition / pet-chat-window 口径）', () => {
    expect(clamp(5, 10, 0)).toBe(10);
    expect(clamp(-5, 10, 0)).toBe(10);
    expect(clamp(50, 10, 0)).toBe(10);
  });

  it('clamp01 边界与极端值', () => {
    expect(clamp01(-1)).toBe(0);
    expect(clamp01(0)).toBe(0);
    expect(clamp01(0.4)).toBe(0.4);
    expect(clamp01(1)).toBe(1);
    expect(clamp01(2)).toBe(1);
    expect(clamp01(Number.POSITIVE_INFINITY)).toBe(1);
    expect(clamp01(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(Number.isNaN(clamp01(Number.NaN))).toBe(true);
  });
});

describe('v7.35 共享工具：formatBytes', () => {
  it('默认按 B / KB / MB / GB 展示（KB、MB 1 位小数，GB 2 位小数）', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1023)).toBe('1023 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB');
    expect(formatBytes(1.25 * 1024 * 1024)).toBe('1.3 MB');
    expect(formatBytes(1024 * 1024 * 1024)).toBe('1.00 GB');
    expect(formatBytes(2.5 * 1024 * 1024 * 1024)).toBe('2.50 GB');
  });

  it("maxUnit='MB' 时 ≥1MB 始终按 MB（不进位到 GB）、<1MB 仍按 KB", () => {
    expect(formatBytes(5000, { maxUnit: 'MB' })).toBe('4.9 KB');
    expect(formatBytes(2 * 1024 * 1024, { maxUnit: 'MB' })).toBe('2.0 MB');
    expect(formatBytes(1024 * 1024 * 1024, { maxUnit: 'MB' })).toBe('1024.0 MB');
  });

  it("maxUnit='KB' 时 ≥1KB 始终按 KB、<1KB 仍按 B", () => {
    expect(formatBytes(512, { maxUnit: 'KB' })).toBe('512 B');
    expect(formatBytes(1024, { maxUnit: 'KB' })).toBe('1.0 KB');
    expect(formatBytes(3 * 1024 * 1024, { maxUnit: 'KB' })).toBe('3072.0 KB');
  });
});

describe('v7.35 共享工具：sleep', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('到时 resolve', async () => {
    vi.useFakeTimers();
    const promise = sleep(50);
    vi.advanceTimersByTime(50);
    await expect(promise).resolves.toBeUndefined();
  });

  it('signal 已中断时立即以 AbortError 拒绝', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(sleep(50, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('等待期间中断以 AbortError 拒绝，且不再在到时后 resolve', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const promise = sleep(1000, controller.signal);
    const settled = expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    vi.advanceTimersByTime(200);
    controller.abort();
    await settled;
    vi.advanceTimersByTime(2000);
  });
});
