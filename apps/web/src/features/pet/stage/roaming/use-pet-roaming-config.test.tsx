// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  reportRoamingConfig: vi.fn(),
  settings: null as null | {
    petRoamingEnabled?: boolean;
    petRoamingScope?: string;
    petRoamingPausePolicy?: string;
  },
}));

vi.mock('../../pet-bridge', () => ({
  getPetBridge: () => ({ reportRoamingConfig: mocks.reportRoamingConfig }),
}));
vi.mock('@/features/voice', () => ({
  useVoiceSettings: () => ({ settings: mocks.settings }),
}));

import { usePetRoamingConfig } from './use-pet-roaming-config';

afterEach(() => {
  mocks.reportRoamingConfig.mockClear();
  mocks.settings = null;
});

describe('usePetRoamingConfig（v7.8 TR-6.1 默认关闭与跨窗广播同步）', () => {
  it('旧设置/未加载时上报默认关闭配置', () => {
    renderHook(() => usePetRoamingConfig());
    expect(mocks.reportRoamingConfig).toHaveBeenLastCalledWith({
      enabled: false,
      scope: 'current-display',
      pausePolicy: 'conservative',
    });
  });

  it('设置变化（广播重取）后上报新开关与暂停策略；非法策略回落保守', () => {
    const { rerender } = renderHook(() => usePetRoamingConfig());
    mocks.settings = {
      petRoamingEnabled: true,
      petRoamingScope: 'current-display',
      petRoamingPausePolicy: 'standard',
    };
    rerender();
    expect(mocks.reportRoamingConfig).toHaveBeenLastCalledWith({
      enabled: true,
      scope: 'current-display',
      pausePolicy: 'standard',
    });
    mocks.settings = {
      petRoamingEnabled: false,
      petRoamingScope: 'all-displays',
      petRoamingPausePolicy: 'loose',
    };
    rerender();
    expect(mocks.reportRoamingConfig).toHaveBeenLastCalledWith({
      enabled: false,
      scope: 'current-display',
      pausePolicy: 'conservative',
    });
  });
});
