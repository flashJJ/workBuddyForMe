'use client';

import * as React from 'react';
import { Label } from '@/components/ui/label';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useSettings } from '@/lib/hooks/provider';
import { SwitchRow, useSimpleSave } from './controls';

type InitiativeLevel = 'quiet' | 'normal' | 'lively';

/** 普通模式卡 5：记忆与主动（结果型开关 + 主动程度映射内部多开关） */
export function MemoryCard() {
  const { t } = useI18n();
  const { data: settings } = useSettings();
  const { saveApp, saveVoice, pending, voiceSettings } = useSimpleSave();

  const initiative: InitiativeLevel =
    !settings?.selfInitiativeEnabled && voiceSettings?.proactiveEnabled !== true
      ? 'quiet'
      : settings?.selfInitiativeEnabled &&
          voiceSettings?.proactiveEnabled === true &&
          settings?.eventFrequencyTier === 'high'
        ? 'lively'
        : 'normal';

  const setInitiative = (next: InitiativeLevel) => {
    if (next === 'quiet') {
      void saveApp({ selfInitiativeEnabled: false, eventFrequencyTier: 'low' });
      void saveVoice({ proactiveEnabled: false });
      return;
    }
    const tier = next === 'lively' ? 'high' : 'standard';
    void saveApp({ selfInitiativeEnabled: true, eventFrequencyTier: tier });
    void saveVoice({ proactiveEnabled: true });
  };

  return (
    <section className="space-y-2 rounded-lg border bg-ui-card p-4" data-testid="simple-card-memory">
      <div>
        <h3 className="text-sm font-semibold">{t('settingsSimple.cards.memory.title')}</h3>
        <p className="text-xs text-muted-foreground">{t('settingsSimple.cards.memory.desc')}</p>
      </div>
      <SwitchRow
        label={t('settingsSimple.cards.memory.remember')}
        checked={settings?.selfMemoryEnabled !== false}
        disabled={pending}
        testId="simple-memory-remember"
        onChange={(next) => void saveApp({ selfMemoryEnabled: next })}
      />
      <SwitchRow
        label={t('settingsSimple.cards.memory.reflect')}
        checked={settings?.selfReflectEnabled !== false}
        disabled={pending}
        testId="simple-memory-reflect"
        onChange={(next) => void saveApp({ selfReflectEnabled: next })}
      />
      <SwitchRow
        label={t('settingsSimple.cards.memory.idle')}
        checked={settings?.selfIdleExpressionEnabled !== false}
        disabled={pending}
        testId="simple-memory-idle"
        onChange={(next) => void saveApp({ selfIdleExpressionEnabled: next })}
      />
      <SwitchRow
        label={t('settingsSimple.cards.memory.workspace')}
        checked={settings?.memoryWorkspaceEnabled !== false}
        disabled={pending}
        testId="simple-memory-workspace"
        onChange={(next) => void saveApp({ memoryWorkspaceEnabled: next })}
      />
      <SwitchRow
        label={t('settingsSimple.cards.memory.script')}
        hint={t('settingsSimple.cards.memory.scriptHint')}
        checked={settings?.eventsEnabled !== false}
        disabled={pending}
        testId="simple-memory-script"
        onChange={(next) => void saveApp({ eventsEnabled: next })}
      />
      <div className="space-y-1 rounded-md border bg-ui-row px-3 py-2 text-xs">
        <Label htmlFor="simple-initiative" className="text-xs">
          {t('settingsSimple.cards.memory.initiative')}
        </Label>
        <select
          id="simple-initiative"
          value={initiative}
          disabled={pending}
          data-testid="simple-initiative"
          onChange={(event) => setInitiative(event.target.value as InitiativeLevel)}
          className="flex h-8 w-full rounded-md border border-input bg-ui-control px-2 text-xs"
        >
          <option value="quiet">{t('settingsSimple.cards.memory.initiativeQuiet')}</option>
          <option value="normal">{t('settingsSimple.cards.memory.initiativeNormal')}</option>
          <option value="lively">{t('settingsSimple.cards.memory.initiativeLively')}</option>
        </select>
      </div>
    </section>
  );
}
