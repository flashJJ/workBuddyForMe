'use client';

import * as React from 'react';
import type { VoiceSettings, VoiceSettingsUpdateInput } from '@wbfm/shared/schemas';
import type { MessageKey } from '@wbfm/shared/i18n';
import { Label } from '@/components/ui/label';
import { useI18n } from '@/lib/i18n/use-i18n';

interface Props {
  settings: VoiceSettings;
  onPatch: (patch: VoiceSettingsUpdateInput) => Promise<void>;
}

const MIN_INTERVAL = 60;
const MAX_INTERVAL = 86_400;

/** v7.9 Task 1：低频只读观察授权偏好（默认关闭；首版仅保存开关，不启动后台调度/截图/云端） */
export function PetObservationSettings({ settings, onPatch }: Props) {
  const { t } = useI18n();
  const currentInterval = settings.petObservationIntervalSec ?? MIN_INTERVAL;
  const [intervalText, setIntervalText] = React.useState(String(currentInterval));
  React.useEffect(() => {
    setIntervalText(String(currentInterval));
  }, [currentInterval]);
  const commitInterval = () => {
    const parsed = Number(intervalText);
    if (!Number.isInteger(parsed) || parsed < MIN_INTERVAL || parsed > MAX_INTERVAL) {
      setIntervalText(String(currentInterval));
      return;
    }
    if (parsed !== currentInterval) void onPatch({ petObservationIntervalSec: parsed });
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
      <div className="space-y-1">
        <Label htmlFor="pet-observation-interval">{t('voiceObservation.intervalLabel')}</Label>
        <input
          id="pet-observation-interval"
          data-testid="pet-observation-interval"
          type="number"
          className="h-8 w-32 rounded-md border px-2 text-sm"
          min={MIN_INTERVAL}
          max={MAX_INTERVAL}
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
        (checked) => void onPatch({ petObservationScreenshot: checked }),
      )}
      {toggle(
        'pet-observation-cloud',
        'voiceObservation.cloudLabel',
        'voiceObservation.cloudNote',
        settings.petCloudVision === true,
        (checked) => void onPatch({ petCloudVision: checked }),
      )}
      <p className="text-xs text-muted-foreground">{t('voiceObservation.privacyNote')}</p>
    </div>
  );
}
