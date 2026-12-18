// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { VoiceSettings } from '@wbfm/shared/schemas';
import { PetObservationSettings } from './observation-settings';

vi.mock('@/lib/i18n/use-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: 'zh-CN' }),
}));

function renderObservation(overrides: Partial<VoiceSettings> = {}) {
  const onPatch = vi.fn(() => Promise.resolve());
  render(<PetObservationSettings settings={overrides as VoiceSettings} onPatch={onPatch} />);
  return { onPatch };
}

describe('PetObservationSettings（v7.9 Task 1 设置 UI）', () => {
  it('默认全部关闭并显示边界说明；三个开关分别上报独立授权字段', () => {
    const { onPatch } = renderObservation();
    const enabled = screen.getByTestId('pet-observation-enabled');
    const screenshot = screen.getByTestId('pet-observation-screenshot');
    const cloud = screen.getByTestId('pet-observation-cloud');
    expect(enabled).not.toBeChecked();
    expect(screenshot).not.toBeChecked();
    expect(cloud).not.toBeChecked();
    expect(screen.getByTestId('pet-observation-interval')).toHaveValue(60);
    expect(screen.getByText('voiceObservation.hint')).toBeInTheDocument();
    expect(screen.getByText('voiceObservation.enableNote')).toBeInTheDocument();
    expect(screen.getByText('voiceObservation.privacyNote')).toBeInTheDocument();
    fireEvent.click(enabled);
    fireEvent.click(screenshot);
    fireEvent.click(cloud);
    expect(onPatch).toHaveBeenCalledWith({ petObservationEnabled: true });
    expect(onPatch).toHaveBeenCalledWith({ petObservationScreenshot: true });
    expect(onPatch).toHaveBeenCalledWith({ petCloudVision: true });
  });

  it('间隔仅接受 60–86400 整数：非法输入回退且不上报，合法输入上报一次', () => {
    const { onPatch } = renderObservation({ petObservationIntervalSec: 120 });
    const input = screen.getByTestId('pet-observation-interval');
    expect(input).toHaveValue(120);
    fireEvent.change(input, { target: { value: '59' } });
    fireEvent.blur(input);
    expect(onPatch).not.toHaveBeenCalled();
    expect(input).toHaveValue(120);
    fireEvent.change(input, { target: { value: '60.5' } });
    fireEvent.blur(input);
    expect(onPatch).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '300' } });
    fireEvent.blur(input);
    expect(onPatch).toHaveBeenCalledWith({ petObservationIntervalSec: 300 });
  });

  it('已保存的观察设置按原值回显', () => {
    renderObservation({
      petObservationEnabled: true,
      petObservationScreenshot: true,
      petCloudVision: true,
      petObservationIntervalSec: 600,
    });
    expect(screen.getByTestId('pet-observation-enabled')).toBeChecked();
    expect(screen.getByTestId('pet-observation-screenshot')).toBeChecked();
    expect(screen.getByTestId('pet-observation-cloud')).toBeChecked();
    expect(screen.getByTestId('pet-observation-interval')).toHaveValue(600);
  });
});
