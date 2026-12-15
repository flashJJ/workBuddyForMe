// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePetRigReport } from './use-pet-rig-report';

const reportRig = vi.fn();
vi.mock('../../pet-bridge', () => ({
  getPetBridge: () => ({ reportRig }),
}));
vi.mock('@wbfm/shared/schemas', () => ({
  isVrmAvatarId: (id: string) => id.startsWith('vrm:'),
}));

afterEach(() => { reportRig.mockClear(); });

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

  it('VRM 控制器尚未提供 rig 时只上报 null，不按模型 ID 猜版本', () => {
    const controllerRef = { current: {} };
    renderHook(() => usePetRigReport('vrm:custom', controllerRef, 0));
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
