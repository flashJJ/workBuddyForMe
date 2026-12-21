'use client';

import * as React from 'react';
import type { VoiceSettings, VoiceSettingsUpdateInput } from '@wbfm/shared/schemas';
import { Label } from '@/components/ui/label';
import { SimpleSelect } from '@/components/ui/simple-select';
import { useI18n } from '@/lib/i18n/use-i18n';

interface Props {
  settings: VoiceSettings;
  onPatch: (patch: VoiceSettingsUpdateInput) => Promise<void>;
}

interface RoamingBridge {
  returnRoamingHome?: () => Promise<boolean>;
}

function readBridge(): RoamingBridge | null {
  if (typeof window === 'undefined') return null;
  const holder = window as unknown as { wbfm?: { pet?: RoamingBridge } };
  return holder.wbfm?.pet ?? null;
}

/** v7.8 Task 6：底部桌宠漫游开关（默认关闭）、暂停策略说明与“停止并回到默认位置” */
export function PetRoamingSettings({ settings, onPatch }: Props) {
  const { t } = useI18n();
  const enabled = settings.petRoamingEnabled === true;
  const policy = settings.petRoamingPausePolicy ?? 'conservative';
  const [homePending, setHomePending] = React.useState(false);
  const stopAndReturn = React.useCallback(() => {
    const bridge = readBridge();
    if (!bridge?.returnRoamingHome) return;
    setHomePending(true);
    void Promise.resolve(bridge.returnRoamingHome())
      .catch(() => { /* 归位失败仅恢复按钮状态，错误不阻断设置页交互 */ })
      .finally(() => setHomePending(false));
  }, []);
  return (
    <div className="mt-3 space-y-3 border-t pt-3" data-testid="pet-roaming-section">
      <div>
        <p className="text-sm font-medium">{t('voiceRoaming.title')}</p>
        <p className="text-xs text-muted-foreground">{t('voiceRoaming.hint')}</p>
      </div>
      <label className="flex cursor-pointer items-start justify-between gap-3">
        <span>
          <span className="block text-sm font-medium">{t('voiceRoaming.label')}</span>
          <span className="block text-xs text-muted-foreground">
            {t('voiceRoaming.scopeNote')}
          </span>
        </span>
        <input
          id="pet-roaming-enabled"
          type="checkbox"
          className="mt-1 h-4 w-4 shrink-0"
          data-testid="pet-roaming-enabled"
          checked={enabled}
          onChange={(e) => void onPatch({ petRoamingEnabled: e.target.checked })}
        />
      </label>
      <div className="space-y-1.5">
        <Label htmlFor="pet-roaming-pause-policy">
          {t('voiceRoaming.pausePolicyLabel')}
        </Label>
        <SimpleSelect
          id="pet-roaming-pause-policy"
          data-testid="pet-roaming-pause-policy"
          value={policy}
          onValueChange={(next) =>
            void onPatch({ petRoamingPausePolicy: next as 'conservative' | 'standard' })
          }
        >
          <option value="conservative">{t('voiceRoaming.pauseConservative')}</option>
          <option value="standard">{t('voiceRoaming.pauseStandard')}</option>
        </SimpleSelect>
        <p className="text-xs text-muted-foreground">{t('voiceRoaming.pauseScenes')}</p>
        <p className="text-xs text-muted-foreground">{t('voiceRoaming.unknownNote')}</p>
      </div>
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs text-muted-foreground">{t('voiceRoaming.stopHint')}</p>
        <button
          type="button"
          data-testid="pet-roaming-stop-home"
          className="shrink-0 rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-accent disabled:opacity-50"
          disabled={!enabled || homePending}
          onClick={stopAndReturn}
        >
          {t('voiceRoaming.stopLabel')}
        </button>
      </div>
    </div>
  );
}
