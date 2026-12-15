// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePetRigReport } from './use-pet-rig-report';

const reportRig = vi.fn();
vi.mock('../../pet-bridge', () => ({
  getPetBridge: () => ({ reportRig }),
}));
vi.mock('@wbfm/shared/schemas', () => ({
  isVrmAvatarId: (id: string) => id.startsWith('vrm:'),
}));

afterEach(() => { reportRig.mockClear(); vi.useRealTimers(); });

describe('usePetRigReport', () => {
  it('VRM ready 后读取真实控制器 rig；切换/卸载清空', () => {
    const controllerRef = { current: { rig: 'vrm1' as const } };
    const { rerender, unmount } = renderHook(
      ({ modelId, tick }) => usePetRigReport(modelId, controllerRef, tick),
      { initialProps: { modelId: 'vrm:custom', tick: 0 } },
    );
    expect(reportRig).toHaveBeenLastCalledWith('vrm1', 'vrm:custom');
    rerender({ modelId: 'vrm:custom', tick: 1 });
    expect(reportRig).toHaveBeenLastCalledWith('vrm1', 'vrm:custom');
    unmount();
    expect(reportRig).toHaveBeenLastCalledWith(null, 'vrm:custom');
  });

  it('VRM rig 尚未就绪时有限重试，读到后停止；卸载清理定时器', async () => {
    vi.useFakeTimers();
    const controllerRef = { current: {} };
    const { unmount } = renderHook(() => usePetRigReport('vrm:custom', controllerRef, 0));
    expect(reportRig).toHaveBeenLastCalledWith(null, 'vrm:custom');
    controllerRef.current = { rig: 'vrm0' };
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(reportRig).toHaveBeenLastCalledWith('vrm0', 'vrm:custom');
    const calls = reportRig.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    expect(reportRig).toHaveBeenCalledTimes(calls);
    unmount();
    expect(reportRig).toHaveBeenLastCalledWith(null, 'vrm:custom');
  });

  it('Live2D 直接上报 live2d，不读取 VRM 控制器', () => {
    const controllerRef = { current: null };
    const { unmount } = renderHook(() => usePetRigReport('live2d:haru', controllerRef, 0));
    expect(reportRig).toHaveBeenLastCalledWith('live2d', 'live2d:haru');
    unmount();
    expect(reportRig).toHaveBeenLastCalledWith(null, 'live2d:haru');
  });
});
