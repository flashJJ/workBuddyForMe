'use client';

import * as React from 'react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useSettings } from '@/lib/hooks/provider';
import { getPetBridge } from '@/features/pet/bridge';
import { SwitchRow, useSimpleSave } from './controls';

/** 普通模式卡 4：桌宠与交互（合并 petEnabled+avatarEnabled 为“在桌面陪着我”） */
export function PetCard() {
  const { t } = useI18n();
  const { data: settings } = useSettings();
  const { saveApp, saveVoice, pending, voiceSettings } = useSimpleSave();
  const [hasBridge, setHasBridge] = React.useState(false);
  React.useEffect(() => setHasBridge(Boolean(getPetBridge())), []);

  const companionOn = voiceSettings?.petEnabled === true || voiceSettings?.avatarEnabled === true;
  const dndOn = settings?.doNotDisturbEnabled !== false;

  return (
    <section className="space-y-2 rounded-lg border bg-ui-card p-4" data-testid="simple-card-pet">
      <div>
        <h3 className="text-sm font-semibold">{t('settingsSimple.cards.pet.title')}</h3>
        <p className="text-xs text-muted-foreground">{t('settingsSimple.cards.pet.desc')}</p>
      </div>
      <SwitchRow
        label={t('settingsSimple.cards.pet.companion')}
        hint={t('settingsSimple.cards.pet.companionHint')}
        checked={companionOn}
        disabled={pending}
        testId="simple-pet-companion"
        onChange={(next) => void saveVoice({ petEnabled: next, avatarEnabled: next })}
      />
      <SwitchRow
        label={t('settingsSimple.cards.pet.roam')}
        checked={voiceSettings?.petRoamingEnabled === true}
        disabled={pending}
        testId="simple-pet-roam"
        onChange={(next) => void saveVoice({ petRoamingEnabled: next })}
      />
      <SwitchRow
        label={t('settingsSimple.cards.pet.clickThrough')}
        checked={voiceSettings?.petClickThrough === true}
        disabled={pending}
        testId="simple-pet-click-through"
        onChange={(next) => void saveVoice({ petClickThrough: next })}
      />
      <SwitchRow
        label={t('settingsSimple.cards.pet.dnd')}
        hint={t('settingsSimple.cards.pet.dndHint')}
        checked={dndOn}
        disabled={pending}
        testId="simple-pet-dnd"
        onChange={(next) => void saveApp({ doNotDisturbEnabled: next })}
      />
      {hasBridge && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="simple-pet-open"
          onClick={() => void getPetBridge()?.open()}
        >
          {t('settingsSimple.cards.pet.openPet')}
        </Button>
      )}
    </section>
  );
}
