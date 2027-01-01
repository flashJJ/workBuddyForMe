'use client';

import * as React from 'react';
import type { VoiceSettings, VoiceSettingsUpdateInput } from '@wbfm/shared/schemas';
import { Label } from '@/components/ui/label';
import { SimpleSelect } from '@/components/ui/simple-select';
import { useI18n } from '@/lib/i18n/use-i18n';
import { PetRoamingSettings } from './roaming-settings';
import { PetWindowEdgeSettings } from './window-edge-settings';
import { PetObservationSettings } from './observation-settings';
import { useObservationStatus } from './observation/use-observation-status';
import { buildObservationArmSettings } from '@wbfm/shared/observation';

interface Props {
  settings: VoiceSettings;
  onPatch: (patch: VoiceSettingsUpdateInput) => Promise<void>;
}

/** v5.6：桌宠陪伴信号、隐私模式与舒适控制（桌面端设置页） */
export function PetPresenceSettings({ settings, onPatch }: Props) {
  const { t } = useI18n();
  const observationStatus = useObservationStatus();
  const observationBridge = typeof window === 'undefined' ? undefined : window.wbfm?.observation;
  const onObservationPause = observationBridge
    ? () => {
      const action = observationStatus.paused ? observationBridge.resume() : observationBridge.pause();
      void action.catch(() => { /* 忽略：主进程未就绪或纯 Web 环境 */ });
    }
    : undefined;
  const onObservationClear = observationBridge
    ? () => { void observationBridge.clear().catch(() => { /* 忽略：主进程未就绪或纯 Web 环境 */ }); }
    : undefined;
  const onObservationOnce = observationBridge
    ? () => {
      void observationBridge.observeOnce(buildObservationArmSettings(settings))
        .catch(() => { /* 忽略：主进程未就绪或纯 Web 环境 */ });
    }
    : undefined;
  // v7.67 M5：主窗设置关闭观察总开关时立即通知主进程拆除（开启/重排由桌宠页按设置武装）
  React.useEffect(() => {
    if (settings.petObservationEnabled === true) return;
    const bridge = typeof window === 'undefined' ? undefined : window.wbfm?.observation;
    if (!bridge) return;
    void bridge
      .configure(
        buildObservationArmSettings({
          petObservationEnabled: settings.petObservationEnabled,
          petObservationScreenshot: settings.petObservationScreenshot,
          petObservationIntervalSec: settings.petObservationIntervalSec,
          petCloudVision: settings.petCloudVision,
          petPrivacyMode: settings.petPrivacyMode,
        }),
      )
      .catch(() => { /* 忽略：主进程未就绪或纯 Web 环境 */ });
  }, [
    settings.petObservationEnabled,
    settings.petObservationScreenshot,
    settings.petObservationIntervalSec,
    settings.petCloudVision,
    settings.petPrivacyMode,
  ]);
  const [scale, setScale] = React.useState(settings.petScale ?? 1);
  const [opacity, setOpacity] = React.useState(settings.petOpacity ?? 1);
  React.useEffect(() => setScale(settings.petScale ?? 1), [settings.petScale]);
  React.useEffect(() => setOpacity(settings.petOpacity ?? 1), [settings.petOpacity]);

  return (
    <>
      <div className="mt-3 space-y-3 border-t pt-3" data-testid="pet-presence-section">
        <p className="text-sm font-medium">{t('voice.avatar.petPresenceTitle')}</p>
        <label className="flex cursor-pointer items-start justify-between gap-3">
          <span>
            <span className="block text-sm font-medium">
              {t('voice.avatar.petPresenceLabel')}
            </span>
            <span className="block text-xs text-muted-foreground">
              {t('voice.avatar.petPresenceHint')}
            </span>
          </span>
          <input
            id="pet-presence-enabled"
            type="checkbox"
            className="mt-1 h-4 w-4 shrink-0"
            data-testid="pet-presence-enabled"
            checked={settings.petPresenceEnabled === true}
            onChange={(e) => void onPatch({ petPresenceEnabled: e.target.checked })}
          />
        </label>
        <div className="space-y-1.5">
          <Label htmlFor="pet-presence-sensitivity">
            {t('voice.avatar.petPresenceSensitivityLabel')}
          </Label>
          <SimpleSelect
            id="pet-presence-sensitivity"
            data-testid="pet-presence-sensitivity"
            value={settings.petPresenceSensitivity ?? 'balanced'}
            onValueChange={(next) =>
              void onPatch({
                petPresenceSensitivity: next as 'low' | 'balanced' | 'high',
              })
            }
          >
            <option value="low">{t('voice.avatar.petPresenceSensitivityLow')}</option>
            <option value="balanced">{t('voice.avatar.petPresenceSensitivityBalanced')}</option>
            <option value="high">{t('voice.avatar.petPresenceSensitivityHigh')}</option>
          </SimpleSelect>
        </div>
        <label className="flex cursor-pointer items-start justify-between gap-3">
          <span>
            <span className="block text-sm font-medium">{t('voice.avatar.petTypingLabel')}</span>
            <span className="block text-xs text-muted-foreground">
              {t('voice.avatar.petTypingHint')}
            </span>
          </span>
          <input
            id="pet-typing-enabled"
            type="checkbox"
            className="mt-1 h-4 w-4 shrink-0"
            data-testid="pet-typing-enabled"
            disabled={settings.petPresenceEnabled !== true}
            checked={settings.petTypingEnabled === true}
            onChange={(e) => void onPatch({ petTypingEnabled: e.target.checked })}
          />
        </label>
        <label className="flex cursor-pointer items-start justify-between gap-3">
          <span>
            <span className="block text-sm font-medium">{t('voice.avatar.petScenePropsLabel')}</span>
            <span className="block text-xs text-muted-foreground">
              {t('voice.avatar.petScenePropsHint')}
            </span>
          </span>
          <input
            id="pet-scene-props-enabled"
            type="checkbox"
            className="mt-1 h-4 w-4 shrink-0"
            data-testid="pet-scene-props-enabled"
            disabled={settings.petPresenceEnabled !== true}
            checked={settings.petScenePropsEnabled !== false}
            onChange={(e) => void onPatch({ petScenePropsEnabled: e.target.checked })}
          />
        </label>
        <div className="space-y-1.5">
          <Label htmlFor="pet-privacy-mode">{t('voice.avatar.petPrivacyLabel')}</Label>
          <SimpleSelect
            id="pet-privacy-mode"
            data-testid="pet-privacy-mode"
            value={settings.petPrivacyMode ?? 'off'}
            onValueChange={(next) =>
              void onPatch({ petPrivacyMode: next as 'off' | 'manual' | 'auto' })
            }
          >
            <option value="off">{t('voice.avatar.petPrivacyOff')}</option>
            <option value="manual">{t('voice.avatar.petPrivacyManual')}</option>
            <option value="auto">{t('voice.avatar.petPrivacyAuto')}</option>
          </SimpleSelect>
          <p className="text-xs text-muted-foreground">{t('voice.avatar.petPrivacyHint')}</p>
        </div>
      </div>
      <div className="mt-3 space-y-3 border-t pt-3" data-testid="pet-comfort-section">
        <div>
          <p className="text-sm font-medium">{t('voice.avatar.petComfortTitle')}</p>
          <p className="text-xs text-muted-foreground">{t('voice.avatar.petComfortHint')}</p>
        </div>
        <div className="space-y-1">
          <Label htmlFor="pet-scale">
            {t('voice.avatar.petScaleLabel')} {Math.round(scale * 100)}%
          </Label>
          <input
            id="pet-scale"
            data-testid="pet-scale"
            type="range"
            className="w-full"
            min={0.6}
            max={1.5}
            step={0.05}
            value={scale}
            onChange={(e) => setScale(Number(e.target.value))}
            onPointerUp={(e) => void onPatch({ petScale: Number(e.currentTarget.value) })}
            onKeyUp={(e) => void onPatch({ petScale: Number(e.currentTarget.value) })}
            onBlur={(e) => void onPatch({ petScale: Number(e.currentTarget.value) })}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="pet-opacity">
            {t('voice.avatar.petOpacityLabel')} {Math.round(opacity * 100)}%
          </Label>
          <input
            id="pet-opacity"
            data-testid="pet-opacity"
            type="range"
            className="w-full"
            min={0.2}
            max={1}
            step={0.05}
            value={opacity}
            onChange={(e) => setOpacity(Number(e.target.value))}
            onPointerUp={(e) => void onPatch({ petOpacity: Number(e.currentTarget.value) })}
            onKeyUp={(e) => void onPatch({ petOpacity: Number(e.currentTarget.value) })}
            onBlur={(e) => void onPatch({ petOpacity: Number(e.currentTarget.value) })}
          />
        </div>
        <label className="flex cursor-pointer items-start justify-between gap-3">
          <span>
            <span className="block text-sm font-medium">{t('voice.avatar.petQuietLabel')}</span>
            <span className="block text-xs text-muted-foreground">
              {t('voice.avatar.petQuietHint')}
            </span>
          </span>
          <input
            id="pet-quiet-mode"
            type="checkbox"
            className="mt-1 h-4 w-4 shrink-0"
            data-testid="pet-quiet-mode"
            checked={settings.petQuietMode === true}
            onChange={(e) => void onPatch({ petQuietMode: e.target.checked })}
          />
        </label>
      </div>
      <PetRoamingSettings settings={settings} onPatch={onPatch} />
      <PetWindowEdgeSettings />
      <PetObservationSettings
        settings={settings}
        onPatch={onPatch}
        status={observationStatus}
        onPause={onObservationPause}
        onClear={onObservationClear}
        onObserveOnce={onObservationOnce}
      />
    </>
  );
}
