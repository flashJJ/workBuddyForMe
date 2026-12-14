import { describe, expect, it } from 'vitest';
import { createPerformanceSessionRuntime } from '@/features/stage/session';
import {
  createDirectiveActivity,
  DirectiveActivityRegistry,
} from './pet-directive-registry';

function activity(requestId: string, serial: number, channels: Array<'body' | 'camera' | 'subtitle'> = ['body']) {
  return createDirectiveActivity({
    requestId,
    channels,
    generation: 1,
    serial,
    now: 1_000,
  });
}

describe('pet directive activity registry', () => {
  it('按通道判忙，不同通道可登记，settle 只释放自己的 claims', () => {
    const runtime = createPerformanceSessionRuntime({ scope: 'pet-test' });
    const registry = new DirectiveActivityRegistry(runtime);
    const body = activity('body-1', 1);
    const camera = activity('cam-1', 2, ['camera']);
    registry.register(body);
    expect(registry.conflict(activity('body-2', 3))?.requestId).toBe('body-1');
    expect(registry.conflict(camera)).toBeNull();
    registry.register(camera);
    expect(runtime.getSnapshot().claims).toHaveLength(2);

    registry.settle(body);
    expect(runtime.getSnapshot().claims.map((claim) => claim.key)).toEqual(['camera']);
    registry.settle(body);
    expect(runtime.getSnapshot().claims).toHaveLength(1);
    registry.settle(camera);
    expect(runtime.getSnapshot().claims).toHaveLength(0);
  });

  it('同 requestId 新旧 serial 的 owner 不同，旧 settle 不释放新 claim', () => {
    const runtime = createPerformanceSessionRuntime({ scope: 'pet-test' });
    const registry = new DirectiveActivityRegistry(runtime);
    const old = activity('same', 1);
    registry.register(old);
    registry.settle(old);

    const current = activity('same', 2);
    registry.register(current);
    expect(current.owner).not.toBe(old.owner);
    // 模拟旧 Promise 迟到：old 已 settled，再次 settle 无副作用。
    expect(registry.settle(old)).toBe(false);
    expect(runtime.getSnapshot().claims).toHaveLength(1);
    expect(runtime.getSnapshot().claims[0]?.owner).toBe(current.owner);
  });
});
