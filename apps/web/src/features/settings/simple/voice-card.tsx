'use client';

import * as React from 'react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import type { SettingsPanelId } from '@/lib/settings/catalog';
import { VoiceQuickStart } from '@/features/voice';
import { OfflineVoiceCard } from '@/features/capability-center';

/** 普通模式卡 3：声音（一键语音对话 + 离线语音包 + 高级音色入口） */
export function SimpleVoiceCard({
  onOpenAdvanced,
}: {
  onOpenAdvanced: (id: SettingsPanelId) => void;
}) {
  const { t } = useI18n();
  return (
    <section className="space-y-3 rounded-lg border bg-ui-card p-4" data-testid="simple-card-voice">
      <div>
        <h3 className="text-sm font-semibold">{t('settingsSimple.cards.voice.title')}</h3>
        <p className="text-xs text-muted-foreground">{t('settingsSimple.cards.voice.desc')}</p>
      </div>
      <VoiceQuickStart />
      <OfflineVoiceCard compact />
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => onOpenAdvanced('voice-preference')}
        data-testid="simple-voice-more"
      >
        {t('settingsSimple.cards.voice.more')}
      </Button>
    </section>
  );
}
