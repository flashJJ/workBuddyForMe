// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useExternalAttentionTarget } from './use-external-attention-target';

type Listener = (envelope: unknown) => void;

const context = {
  windowGeneration: 2, x: 0, y: 0, width: 270, height: 480,
  displayId: '1', geometryVersion: 4, scaleFactor: 1.5, observedAt: 1,
};
const base = { attentionId: 'a1', generation: 1, observedAt: 1000, expiresAt: 2000 };
const yaw = { ...base, kind: 'yaw' as const, source: 'task' as const, yaw: 0.3 };
const envelope = (target: unknown, overrides: Record<string, unknown> = {}) => ({
  windowGeneration: 2, geometryVersion: 4, target, ...overrides,
});

let bridge: {
  listeners: Set<Listener>;
  onAttentionTarget: ReturnType<typeof vi.fn>;
  getAttentionTarget: ReturnType<typeof vi.fn>;
  getSpatialContext: ReturnType<typeof vi.fn>;
  emit: (payload: unknown) => void;
};

vi.mock('../../pet-bridge', () => ({ getPetBridge: () => bridge }));

beforeEach(() => {
  const listeners = new Set<Listener>();
  bridge = {
    listeners,
    onAttentionTarget: vi.fn((cb: Listener) => {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    }),
    getAttentionTarget: vi.fn(async () => null),
    getSpatialContext: vi.fn(async () => context),
    emit: (payload) => { for (const listener of [...listeners]) listener(payload); },
  };
});

describe('useExternalAttentionTarget', () => {
  it('订阅外部目标并应用合法 envelope，清除事件回到 null', async () => {
    const { result, unmount } = renderHook(() => useExternalAttentionTarget('haru'));
    await act(async () => { bridge.emit(envelope(yaw)); });
    await waitFor(() => expect(result.current).toEqual(yaw));
    expect(bridge.listeners.size).toBe(1);

    await act(async () => { bridge.emit(envelope(null)); });
    await waitFor(() => expect(result.current).toBeNull());
    unmount();
    expect(bridge.listeners.size).toBe(0);
  });

  it('非法/错窗口/错几何/旧代际事件不改朝向', async () => {
    const { result } = renderHook(() => useExternalAttentionTarget('haru'));
    await act(async () => {
      bridge.emit({ bad: true });
      bridge.emit(envelope(yaw, { windowGeneration: 1 }));
      bridge.emit(envelope(yaw, { geometryVersion: 3 }));
      bridge.emit(envelope({ ...yaw, generation: 3, attentionId: 'a3' }));
      bridge.emit(envelope({ ...yaw, generation: 2, attentionId: 'a2' }));
      bridge.emit(envelope({ ...yaw, source: 'debug' }));
    });
    await waitFor(() => expect(result.current).toEqual({ ...yaw, generation: 3, attentionId: 'a3' }));
    await act(async () => {
      bridge.emit(envelope({ ...yaw, generation: 2, attentionId: 'old' }));
      bridge.emit({ bad: true });
    });
    expect(result.current).toEqual({ ...yaw, generation: 3, attentionId: 'a3' });
  });

  it('挂载时拉取当前目标；modelId 切换清理状态并重新订阅', async () => {
    bridge.getAttentionTarget.mockResolvedValueOnce(envelope(yaw));
    const { result, rerender, unmount } = renderHook(
      ({ modelId }) => useExternalAttentionTarget(modelId),
      { initialProps: { modelId: 'haru' } },
    );
    await waitFor(() => expect(result.current).toEqual(yaw));
    let resolveNext: ((value: unknown) => void) | null = null;
    bridge.getAttentionTarget.mockImplementationOnce(() => new Promise((resolve) => { resolveNext = resolve; }));
    rerender({ modelId: 'vrm:other' });
    expect(result.current).toBeNull();
    expect(bridge.getAttentionTarget).toHaveBeenCalledTimes(2);
    expect(bridge.listeners.size).toBe(1);
    expect(resolveNext).toBeTypeOf('function');
    unmount();
    expect(bridge.listeners.size).toBe(0);
  });
});
