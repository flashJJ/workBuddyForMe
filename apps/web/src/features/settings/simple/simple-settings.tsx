'use client';

import * as React from 'react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import { SETTINGS_PANELS, type SettingsPanelId } from '@/lib/settings/catalog';
import { CapabilityHealthCard } from '@/features/capability-center';
import { AiConnectionCard } from './ai-connection-card';
import { IdentityCard } from './identity-card';
import { SimpleVoiceCard } from './voice-card';
import { PetCard } from './pet-card';
import { MemoryCard } from './memory-card';
import { DataCard } from './data-card';

interface Props {
  onOpenAdvanced: (id: SettingsPanelId) => void;
  onSwitchToAdvanced: () => void;
}

/** v7.14 普通模式设置页：体检卡 + 6 张结果卡 + 高级设置入口（全部旧面板保留） */
export function SimpleSettings({ onOpenAdvanced, onSwitchToAdvanced }: Props) {
  const { t } = useI18n();
  return (
    <div className="space-y-4" data-testid="settings-simple">
      <CapabilityHealthCard />
      <div>
        <h2 className="text-sm font-semibold">{t('settingsSimple.title')}</h2>
        <p className="text-xs text-muted-foreground">{t('settingsSimple.subtitle')}</p>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <AiConnectionCard onOpenAdvanced={onOpenAdvanced} />
        <IdentityCard onOpenAdvanced={onOpenAdvanced} />
        <SimpleVoiceCard onOpenAdvanced={onOpenAdvanced} />
        <PetCard />
        <MemoryCard />
        <DataCard onOpenAdvanced={onOpenAdvanced} />
      </div>
      <Button
        type="button"
        variant="outline"
        className="w-full"
        onClick={onSwitchToAdvanced}
        data-testid="settings-switch-advanced"
      >
        {t('settingsSimple.advancedToggle', { count: SETTINGS_PANELS.length })}
      </Button>
      <p className="text-center text-[11px] text-muted-foreground">
        {t('settingsSimple.advancedHint')}
      </p>
    </div>
  );
}
