'use client';

import * as React from 'react';
import {
  DEFAULT_OBSERVATION_RUNTIME_STATUS,
  OBSERVATION_INTERVAL_MAX_SEC,
  OBSERVATION_INTERVAL_MIN_SEC,
  OBSERVATION_INTERVAL_PRESETS_SEC,
  normalizeObservationIntervalSec,
  type ObservationRuntimeStatus,
  type VoiceSettings,
  type VoiceSettingsUpdateInput,
} from '@wbfm/shared/schemas';
import type { MessageKey } from '@wbfm/shared/i18n';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { useI18n } from '@/lib/i18n/use-i18n';
import {
  ObservationConsentDialog,
  type ObservationConsentKind,
} from './observation/observation-consent-dialog';
import { ObservationStatusPanel } from './observation/observation-status-panel';

interface Props {
  settings: VoiceSettings;
  onPatch: (patch: VoiceSettingsUpdateInput) => Promise<void>;
  /** v7.67 M1：运行态摘要（模型/权限/审计）；缺省显示未配置/待确认。 */
  status?: ObservationRuntimeStatus;
  onPause?: () => void;
  onClear?: () => void;
  /** v7.67 M3：单次“看一眼屏幕”入口（无桌面桥时隐藏） */
  onObserveOnce?: () => void;
}

const PRESET_KEYS: Record<(typeof OBSERVATION_INTERVAL_PRESETS_SEC)[number], MessageKey> = {
  120: 'voiceObservation.preset2m',
  300: 'voiceObservation.preset5m',
  900: 'voiceObservation.preset15m',
  1800: 'voiceObservation.preset30m',
};

interface ConsentState {
  kind: ObservationConsentKind;
  includeScreenshot: boolean;
}

/** v7.67 M1：桌面观察真实生效面板（默认全关、分级授权、间隔预设、模型/权限/审计与暂停/清除）。 */
export function PetObservationSettings({
  settings,
  onPatch,
  status = DEFAULT_OBSERVATION_RUNTIME_STATUS,
  onPause,
  onClear,
  onObserveOnce,
}: Props) {
  const { t } = useI18n();
  const currentInterval = normalizeObservationIntervalSec(settings.petObservationIntervalSec);
  const [intervalText, setIntervalText] = React.useState(String(currentInterval));
  const [consent, setConsent] = React.useState<ConsentState | null>(null);
  React.useEffect(() => {
    setIntervalText(String(currentInterval));
  }, [currentInterval]);

  const commitInterval = () => {
    const parsed = Number(intervalText);
    if (!Number.isInteger(parsed) || parsed < OBSERVATION_INTERVAL_MIN_SEC ||
        parsed > OBSERVATION_INTERVAL_MAX_SEC) {
      setIntervalText(String(currentInterval));
      return;
    }
    if (parsed !== currentInterval) void onPatch({ petObservationIntervalSec: parsed });
  };

  const selectPreset = (seconds: number) => {
    setIntervalText(String(seconds));
    if (seconds !== currentInterval) void onPatch({ petObservationIntervalSec: seconds });
  };

  const onScreenshotChange = (checked: boolean) => {
    if (checked) {
      setConsent({ kind: 'screenshot', includeScreenshot: false });
      return;
    }
    void onPatch({ petObservationScreenshot: false });
  };

  const onCloudChange = (checked: boolean) => {
    if (checked) {
      setConsent({ kind: 'cloud', includeScreenshot: settings.petObservationScreenshot !== true });
      return;
    }
    void onPatch({ petCloudVision: false });
  };

  const confirmConsent = () => {
    const pending = consent;
    setConsent(null);
    if (!pending) return;
    if (pending.kind === 'screenshot') {
      void onPatch({ petObservationScreenshot: true });
      return;
    }
    void onPatch(pending.includeScreenshot
      ? { petObservationScreenshot: true, petCloudVision: true }
      : { petCloudVision: true });
  };

  const toggle = (
    id: string,
    label: MessageKey,
    note: MessageKey,
    checked: boolean,
    onChange: (checked: boolean) => void,
  ) => (
    <label className="flex cursor-pointer items-start justify-between gap-3">
      <span>
        <span className="block text-sm font-medium">{t(label)}</span>
        <span className="block text-xs text-muted-foreground">{t(note)}</span>
      </span>
      <input
        id={id}
        type="checkbox"
        data-testid={id}
        className="mt-1 h-4 w-4 shrink-0"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  );

  const cloudOnWithoutScreenshot =
    settings.petCloudVision === true && settings.petObservationScreenshot !== true;

  return (
    <div className="mt-3 space-y-3 border-t pt-3" data-testid="pet-observation-section">
      <div>
        <p className="text-sm font-medium">{t('voiceObservation.title')}</p>
        <p className="text-xs text-muted-foreground">{t('voiceObservation.hint')}</p>
      </div>

      {toggle(
        'pet-observation-enabled',
        'voiceObservation.enableLabel',
        'voiceObservation.enableNote',
        settings.petObservationEnabled === true,
        (checked) => void onPatch({ petObservationEnabled: checked }),
      )}

      <div className="space-y-1.5">
        <Label htmlFor="pet-observation-interval">{t('voiceObservation.intervalLabel')}</Label>
        <div
          className="flex flex-wrap gap-1.5"
          role="group"
          aria-label={t('voiceObservation.presetLabel')}
          data-testid="pet-observation-presets"
        >
          {OBSERVATION_INTERVAL_PRESETS_SEC.map((seconds) => (
            <Button
              key={seconds}
              type="button"
              size="sm"
              variant={seconds === currentInterval ? 'default' : 'outline'}
              aria-pressed={seconds === currentInterval}
              data-testid={`pet-observation-preset-${seconds}`}
              onClick={() => selectPreset(seconds)}
            >
              {t(PRESET_KEYS[seconds])}
            </Button>
          ))}
        </div>
        <input
          id="pet-observation-interval"
          data-testid="pet-observation-interval"
          type="number"
          className="h-8 w-32 rounded-md border px-2 text-sm"
          min={OBSERVATION_INTERVAL_MIN_SEC}
          max={OBSERVATION_INTERVAL_MAX_SEC}
          step={1}
          value={intervalText}
          onChange={(e) => setIntervalText(e.target.value)}
          onBlur={commitInterval}
        />
        <p className="text-xs text-muted-foreground">{t('voiceObservation.intervalNote')}</p>
      </div>

      {toggle(
        'pet-observation-screenshot',
        'voiceObservation.screenshotLabel',
        'voiceObservation.screenshotNote',
        settings.petObservationScreenshot === true,
        onScreenshotChange,
      )}
      {toggle(
        'pet-observation-cloud',
        'voiceObservation.cloudLabel',
        'voiceObservation.cloudNote',
        settings.petCloudVision === true,
        onCloudChange,
      )}
      {cloudOnWithoutScreenshot && (
        <p className="text-xs text-warning" data-testid="pet-observation-cloud-needs-screenshot">
          {t('voiceObservation.cloudNeedsScreenshot')}
        </p>
      )}

      <ObservationStatusPanel
        status={status}
        cloudAuthorized={settings.petCloudVision === true}
        screenshotAuthorized={settings.petObservationScreenshot === true}
        onPause={onPause}
        onClear={onClear}
      />

      {onObserveOnce && (
        <div className="flex justify-end">
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="pet-observation-once"
            onClick={onObserveOnce}
          >
            {t('voiceObservation.observeOnceButton')}
          </Button>
        </div>
      )}

      <p className="text-xs text-muted-foreground">{t('voiceObservation.privacyNote')}</p>

      <ObservationConsentDialog
        kind={consent?.kind ?? null}
        includeScreenshot={consent?.includeScreenshot}
        onConfirm={confirmConsent}
        onCancel={() => setConsent(null)}
      />
    </div>
  );
}
