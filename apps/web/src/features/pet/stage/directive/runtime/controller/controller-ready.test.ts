import { describe, expect, it, vi } from 'vitest';
import { CONTROLLER_READY_GRACE_MS, waitForDirectiveController } from './controller-ready';

describe('waitForDirectiveController', () => {
  it('已有控制器时同步返回，不等待', async () => {
    const current = { playVrmaDirective: vi.fn() };
    await expect(waitForDirectiveController({ controllerRef: { current } })).resolves.toBe(current);
  });

  it('延迟挂载后返回同一引用；取消立即结束等待', async () => {
    vi.useFakeTimers();
    const controllerRef: { current: unknown } = { current: null };
    const pending = waitForDirectiveController({ controllerRef });
    await vi.advanceTimersByTimeAsync(120);
    const current = { playVrmaDirective: vi.fn() };
    controllerRef.current = current;
    await vi.advanceTimersByTimeAsync(50);
    await expect(pending).resolves.toBe(current);

    const cancelled = new AbortController();
    const waiting = waitForDirectiveController({ controllerRef: { current: null }, signal: cancelled.signal });
    cancelled.abort();
    await expect(waiting).resolves.toBeNull();
    vi.useRealTimers();
  });

  it('超过宽限期返回 null，保留 unsupported 回退', async () => {
    vi.useFakeTimers();
    const pending = waitForDirectiveController({
      controllerRef: { current: null }, timeoutMs: CONTROLLER_READY_GRACE_MS,
    });
    await vi.advanceTimersByTimeAsync(CONTROLLER_READY_GRACE_MS + 100);
    await expect(pending).resolves.toBeNull();
    vi.useRealTimers();
  });
});
