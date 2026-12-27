// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ObservationRuntimeStatus, VoiceSettings } from '@wbfm/shared/schemas';
import { PetObservationSettings } from './observation-settings';

vi.mock('@/lib/i18n/use-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: 'zh-CN' }),
}));

function renderObservation(
  overrides: Partial<VoiceSettings> = {},
  options: { status?: ObservationRuntimeStatus; onPause?: () => void; onClear?: () => void } = {},
) {
  const onPatch = vi.fn(() => Promise.resolve());
  render(
    <PetObservationSettings
      settings={overrides as VoiceSettings}
      onPatch={onPatch}
      status={options.status}
      onPause={options.onPause}
      onClear={options.onClear}
    />,
  );
  return { onPatch };
}

describe('PetObservationSettings（v7.67 M1 真实生效面板）', () => {
  it('默认全关、间隔回落 300 秒并高亮 5 分钟预设；总开关直接持久化', () => {
    const { onPatch } = renderObservation();
    expect(screen.getByTestId('pet-observation-enabled')).not.toBeChecked();
    expect(screen.getByTestId('pet-observation-screenshot')).not.toBeChecked();
    expect(screen.getByTestId('pet-observation-cloud')).not.toBeChecked();
    expect(screen.getByTestId('pet-observation-interval')).toHaveValue(300);
    expect(screen.getByTestId('pet-observation-preset-300')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('pet-observation-preset-120')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('voiceObservation.hint')).toBeInTheDocument();
    expect(screen.getByText('voiceObservation.privacyNote')).toBeInTheDocument();
    expect(screen.getByTestId('pet-observation-runtime-pending')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('pet-observation-enabled'));
    expect(onPatch).toHaveBeenCalledWith({ petObservationEnabled: true });
  });

  it('首次开启截图需授权弹窗：取消不写，确认才写', async () => {
    const { onPatch } = renderObservation();
    fireEvent.click(screen.getByTestId('pet-observation-screenshot'));
    expect(await screen.findByTestId('pet-observation-consent-dialog')).toBeInTheDocument();
    expect(onPatch).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('pet-observation-consent-cancel'));
    await waitFor(() => expect(screen.queryByTestId('pet-observation-consent-dialog')).toBeNull());
    expect(onPatch).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('pet-observation-screenshot'));
    fireEvent.click(await screen.findByTestId('pet-observation-consent-confirm'));
    expect(onPatch).toHaveBeenCalledWith({ petObservationScreenshot: true });
  });

  it('首次开启云端视觉需授权弹窗；未开截图时一并开启截图，已开截图只写云端开关', async () => {
    const { onPatch } = renderObservation();
    fireEvent.click(screen.getByTestId('pet-observation-cloud'));
    expect(await screen.findByTestId('pet-observation-consent-extra')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('pet-observation-consent-confirm'));
    expect(onPatch).toHaveBeenCalledWith({
      petObservationScreenshot: true,
      petCloudVision: true,
    });
  });

  it('截图已授权时开启云端视觉只写云端开关；关闭开关不需要弹窗', async () => {
    const { onPatch } = renderObservation({ petObservationScreenshot: true });
    fireEvent.click(screen.getByTestId('pet-observation-cloud'));
    expect(await screen.findByTestId('pet-observation-consent-dialog')).toBeInTheDocument();
    expect(screen.queryByTestId('pet-observation-consent-extra')).toBeNull();
    fireEvent.click(screen.getByTestId('pet-observation-consent-confirm'));
    expect(onPatch).toHaveBeenCalledWith({ petCloudVision: true });
    onPatch.mockClear();

    fireEvent.click(screen.getByTestId('pet-observation-screenshot'));
    expect(onPatch).toHaveBeenCalledWith({ petObservationScreenshot: false });
    expect(screen.queryByTestId('pet-observation-consent-dialog')).toBeNull();
  });

  it('间隔仅接受 60–86400 整数：非法输入回退且不上报，合法输入与预设上报一次', () => {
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
    onPatch.mockClear();

    fireEvent.click(screen.getByTestId('pet-observation-preset-900'));
    expect(onPatch).toHaveBeenCalledWith({ petObservationIntervalSec: 900 });
    expect(screen.getByTestId('pet-observation-interval')).toHaveValue(900);
  });

  it('云端已开但截图未开时明确提示双锁阻断', () => {
    renderObservation({ petCloudVision: true, petObservationScreenshot: false });
    expect(screen.getByTestId('pet-observation-cloud-needs-screenshot')).toBeInTheDocument();
  });

  it('渲染模型/权限/脱敏审计状态并接通暂停/清除回调', async () => {
    const onPause = vi.fn();
    const onClear = vi.fn();
    renderObservation(
      { petObservationScreenshot: true, petCloudVision: true },
      {
        status: {
          model: { provider: 'local', modelName: 'Qwen VL', providerName: 'Ollama' },
          permission: 'granted',
          paused: false,
          active: false,
          audits: [{
            at: 1000, kind: 'screenshot', allowed: false, reason: 'privacy', result: 'unavailable',
          }],
        },
        onPause,
        onClear,
      },
    );
    expect(screen.getByTestId('pet-observation-model-status'))
      .toHaveTextContent('voiceObservation.modelStatusLocal');
    expect(screen.getByTestId('pet-observation-model-name')).toHaveTextContent('Ollama · Qwen VL');
    expect(screen.getByTestId('pet-observation-permission-status'))
      .toHaveTextContent('voiceObservation.permissionGranted');
    expect(screen.getByTestId('pet-observation-audit-item')).toHaveTextContent('privacy');
    expect(screen.queryByTestId('pet-observation-runtime-pending')).toBeNull();

    fireEvent.click(screen.getByTestId('pet-observation-pause'));
    fireEvent.click(screen.getByTestId('pet-observation-clear'));
    expect(onPause).toHaveBeenCalledTimes(1);
    expect(onClear).toHaveBeenCalledTimes(1);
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
