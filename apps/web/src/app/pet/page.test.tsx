// @vitest-environment jsdom
'use client';

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import PetPage from './page';

const state = vi.hoisted(() => ({
  urlModel: 'vrm:builtin:xuetuan' as string | null,
  settingsModelId: 'vrm:old.vrm' as string | undefined,
  onModelChange: null as ((modelId: string) => void) | null,
  confirmModel: vi.fn(),
  replace: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: state.replace }) }));
vi.mock('@/features/pet', () => ({
  PetStage: ({ modelId }: { modelId: string }) => (
    <div data-testid="pet-stage" data-model={modelId} />
  ),
  useObservationRuntime: () => undefined,
}));
vi.mock('@/features/pet/bridge', () => ({
  getPetBridge: () => ({
    onModelChange: (cb: (modelId: string) => void) => {
      state.onModelChange = cb;
      return () => { state.onModelChange = null; };
    },
    confirmModel: state.confirmModel,
  }),
  readPetModelId: () => state.urlModel,
  usePetBridge: () => ({
    ready: true, expression: null, voiceState: 'idle', voiceResetRevision: 0,
    subtitle: null, getLevel: () => 0, relationshipLevel: 0, mood: 'normal',
  }),
}));
vi.mock('@/features/voice', () => ({
  useVoiceSettings: () => ({
    settings: state.settingsModelId ? { avatarModelId: state.settingsModelId } : undefined,
  }),
}));

afterEach(() => {
  cleanup();
  state.urlModel = 'vrm:builtin:xuetuan';
  state.settingsModelId = 'vrm:old.vrm';
  state.onModelChange = null;
  state.confirmModel.mockClear();
  state.replace.mockClear();
});

describe('PetPage 模型同步', () => {
  it('URL 首载模型不被旧设置回写，主进程热换模型保持，仅设置真值变化时跟随', () => {
    const { rerender } = render(<PetPage />);
    expect(screen.getByTestId('pet-stage').dataset.model).toBe('vrm:builtin:xuetuan');

    act(() => state.onModelChange?.('vrm:builtin:feibi'));
    expect(screen.getByTestId('pet-stage').dataset.model).toBe('vrm:builtin:feibi');
    expect(state.confirmModel).toHaveBeenLastCalledWith('vrm:builtin:feibi');

    state.settingsModelId = 'vrm:builtin:rankaluli';
    rerender(<PetPage />);
    expect(screen.getByTestId('pet-stage').dataset.model).toBe('vrm:builtin:rankaluli');
    expect(state.confirmModel).toHaveBeenLastCalledWith('vrm:builtin:rankaluli');
  });

  it('无 URL 模型且设置稍后到达时跟随设置', () => {
    state.urlModel = null;
    state.settingsModelId = undefined;
    const { rerender } = render(<PetPage />);
    state.settingsModelId = 'haru';
    rerender(<PetPage />);
    expect(screen.getByTestId('pet-stage').dataset.model).toBe('haru');
    expect(state.confirmModel).toHaveBeenCalledWith('haru');
  });
});
