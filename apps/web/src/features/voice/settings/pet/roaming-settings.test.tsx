// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { VoiceSettings } from '@wbfm/shared/schemas';
import { PetRoamingSettings } from './roaming-settings';

vi.mock('@/lib/i18n/use-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: 'zh-CN' }),
}));

interface Bridge {
  returnRoamingHome?: () => Promise<boolean>;
}

function renderRoaming(overrides: Partial<VoiceSettings> = {}, bridge?: Bridge) {
  if (bridge) {
    (window as unknown as { wbfm?: { pet?: Bridge } }).wbfm = { pet: bridge };
  }
  const onPatch = vi.fn(() => Promise.resolve());
  render(<PetRoamingSettings settings={overrides as VoiceSettings} onPatch={onPatch} />);
  return { onPatch };
}

afterEach(() => {
  delete (window as unknown as { wbfm?: unknown }).wbfm;
});

describe('PetRoamingSettings（v7.8 Task 6 设置 UI）', () => {
  it('默认关闭：勾选上报 petRoamingEnabled=true；行为说明与暂停场景可见', () => {
    const { onPatch } = renderRoaming();
    const toggle = screen.getByTestId('pet-roaming-enabled');
    expect(toggle).not.toBeChecked();
    expect(screen.getByText('voiceRoaming.hint')).toBeInTheDocument();
    expect(screen.getByText('voiceRoaming.pauseScenes')).toBeInTheDocument();
    expect(screen.getByText('voiceRoaming.unknownNote')).toBeInTheDocument();
    expect(screen.getByText('voiceRoaming.stopHint')).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(onPatch).toHaveBeenCalledWith({ petRoamingEnabled: true });
  });

  it('暂停策略选择上报 standard；开启时“停止并回到默认位置”调用主进程归位', async () => {
    const returnRoamingHome = vi.fn(async () => true);
    const { onPatch } = renderRoaming(
      { petRoamingEnabled: true, petRoamingPausePolicy: 'conservative' },
      { returnRoamingHome },
    );
    const select = screen.getByTestId('pet-roaming-pause-policy');
    fireEvent.keyDown(select, { key: 'ArrowDown' });
    fireEvent.click(screen.getByRole('option', { name: 'voiceRoaming.pauseStandard' }));
    expect(onPatch).toHaveBeenCalledWith({ petRoamingPausePolicy: 'standard' });

    const stop = screen.getByTestId('pet-roaming-stop-home');
    expect(stop).not.toBeDisabled();
    fireEvent.click(stop);
    expect(returnRoamingHome).toHaveBeenCalledTimes(1);
  });

  it('关闭时停止按钮禁用且不调用归位桥', () => {
    const returnRoamingHome = vi.fn(async () => true);
    renderRoaming({ petRoamingEnabled: false }, { returnRoamingHome });
    const stop = screen.getByTestId('pet-roaming-stop-home');
    expect(stop).toBeDisabled();
    fireEvent.click(stop);
    expect(returnRoamingHome).not.toHaveBeenCalled();
  });
});
