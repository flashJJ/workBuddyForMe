// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  DEFAULT_OBSERVATION_RUNTIME_STATUS,
  type ObservationRuntimeStatus,
} from '@wbfm/shared/schemas';
import { ObservationStatusPanel } from './observation-status-panel';

vi.mock('@/lib/i18n/use-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: 'zh-CN' }),
}));

function status(overrides: Partial<ObservationRuntimeStatus> = {}): ObservationRuntimeStatus {
  return { ...DEFAULT_OBSERVATION_RUNTIME_STATUS, ...overrides };
}

describe('ObservationStatusPanel（v7.67 M1）', () => {
  it('默认未配置模型/未知权限/空审计；无回调时按钮禁用并提示运行时未接入', () => {
    render(
      <ObservationStatusPanel
        status={status()}
        cloudAuthorized={false}
        screenshotAuthorized={false}
      />,
    );
    expect(screen.getByTestId('pet-observation-model-status'))
      .toHaveTextContent('voiceObservation.modelStatusNone');
    expect(screen.getByTestId('pet-observation-permission-status'))
      .toHaveTextContent('voiceObservation.permissionUnknown');
    expect(screen.getByTestId('pet-observation-audit-empty')).toBeInTheDocument();
    expect(screen.getByTestId('pet-observation-pause')).toBeDisabled();
    expect(screen.getByTestId('pet-observation-clear')).toBeDisabled();
    expect(screen.getByTestId('pet-observation-runtime-pending')).toBeInTheDocument();
  });

  it('云端模型未授权/缺截图授权/已授权三种提示明确', () => {
    const cloud = status({ model: { provider: 'cloud', modelName: 'GPT Vision' } });
    const { rerender } = render(
      <ObservationStatusPanel status={cloud} cloudAuthorized={false} screenshotAuthorized={false} />,
    );
    expect(screen.getByTestId('pet-observation-model-status'))
      .toHaveTextContent('voiceObservation.modelStatusCloudBlocked');

    rerender(
      <ObservationStatusPanel status={cloud} cloudAuthorized screenshotAuthorized={false} />,
    );
    expect(screen.getByTestId('pet-observation-model-status'))
      .toHaveTextContent('voiceObservation.cloudNeedsScreenshot');

    rerender(
      <ObservationStatusPanel status={cloud} cloudAuthorized screenshotAuthorized />,
    );
    expect(screen.getByTestId('pet-observation-model-status'))
      .toHaveTextContent('voiceObservation.modelStatusCloud');
    expect(screen.getByTestId('pet-observation-model-name')).toHaveTextContent('GPT Vision');
  });

  it('本地模型、已授权权限、审计放行/拦截与暂停/恢复/清除回调', () => {
    const onPause = vi.fn();
    const onClear = vi.fn();
    render(
      <ObservationStatusPanel
        status={status({
          model: { provider: 'local', modelName: 'Qwen VL' },
          permission: 'granted',
          paused: true,
          audits: [
            { at: 1, kind: 'uia_tree', allowed: false, reason: 'locked', result: 'unavailable' },
            { at: 2, kind: 'screenshot', allowed: true, reason: 'user-once', result: 'success' },
          ],
        })}
        cloudAuthorized={false}
        screenshotAuthorized
        onPause={onPause}
        onClear={onClear}
      />,
    );
    expect(screen.getByTestId('pet-observation-model-status'))
      .toHaveTextContent('voiceObservation.modelStatusLocal');
    expect(screen.getByTestId('pet-observation-permission-status'))
      .toHaveTextContent('voiceObservation.permissionGranted');
    const items = screen.getAllByTestId('pet-observation-audit-item');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('voiceObservation.auditAllowed');
    expect(items[1]).toHaveTextContent('voiceObservation.auditBlocked');
    expect(screen.getByTestId('pet-observation-pause'))
      .toHaveTextContent('voiceObservation.resumeButton');
    fireEvent.click(screen.getByTestId('pet-observation-pause'));
    fireEvent.click(screen.getByTestId('pet-observation-clear'));
    expect(onPause).toHaveBeenCalledTimes(1);
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
