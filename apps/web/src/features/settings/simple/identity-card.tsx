'use client';

import * as React from 'react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import type { SettingsPanelId } from '@/lib/settings/catalog';
import { useVoiceSettings } from '@/features/voice';

/** 普通模式卡 2：她是谁（当前形象 + 形象/角色与管理/角色声音卡入口） */
export function IdentityCard({
  onOpenAdvanced,
}: {
  onOpenAdvanced: (id: SettingsPanelId) => void;
}) {
  const { t } = useI18n();
  const { settings } = useVoiceSettings();
  const avatarId = settings?.avatarModelId ?? null;

  return (
    <section className="space-y-3 rounded-lg border bg-ui-card p-4" data-testid="simple-card-identity">
      <div>
        <h3 className="text-sm font-semibold">{t('settingsSimple.cards.identity.title')}</h3>
        <p className="text-xs text-muted-foreground">{t('settingsSimple.cards.identity.desc')}</p>
      </div>
      <div className="flex items-center justify-between gap-2 rounded-md border bg-ui-row px-3 py-2 text-xs">
        <span className="text-muted-foreground">{t('settingsSimple.cards.identity.currentAvatar')}</span>
        <span className="truncate font-medium" data-testid="simple-identity-avatar">
          {avatarId ?? t('settingsSimple.unset')}
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onOpenAdvanced('avatar-list')}
          data-testid="simple-identity-change"
        >
          {t('settingsSimple.cards.identity.changeAvatar')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onOpenAdvanced('voice-preference')}
          data-testid="simple-identity-voice-cards"
        >
          {t('settingsSimple.cards.identity.voiceCards')}
        </Button>
      </div>
    </section>
  );
}
