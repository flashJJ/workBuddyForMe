// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { VoiceSettings } from '@wbfm/shared/schemas';
import { PetPresenceSettings } from './presence-settings';

vi.mock('@/lib/i18n/use-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: 'zh-CN' }),
}));
vi.mock('./observation/use-observation-status', () => ({
  useObservationStatus: () => ({
    model: { provider: 'none' }, permission: 'unknown', paused: false, active: false, audits: [],
  }),
}));

function renderSettings(overrides: Partial<VoiceSettings> = {}) {
  const onPatch = vi.fn(() => Promise.resolve());
  render(
    <PetPresenceSettings settings={overrides as VoiceSettings} onPatch={onPatch} />,
  );
  return { onPatch };
}

describe('PetPresenceSettings（v5.7 打字节奏）', () => {
  it('presence 关闭时打字开关禁用', () => {
    renderSettings({ petPresenceEnabled: false, petTypingEnabled: false });
    expect(screen.getByTestId('pet-typing-enabled')).toBeDisabled();
  });

  it('presence 开启时可切换并上报 typingEnabled', () => {
    const { onPatch } = renderSettings({
      petPresenceEnabled: true,
      petTypingEnabled: false,
    });
    const toggle = screen.getByTestId('pet-typing-enabled');
    expect(toggle).not.toBeDisabled();
    fireEvent.click(toggle);
    expect(onPatch).toHaveBeenCalledWith({ petTypingEnabled: true });
  });
});
