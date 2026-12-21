'use client';

import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import type { SettingsPanelId } from '@/lib/settings/catalog';

/** 普通模式卡 6：数据与备份（直达旧面板，能力零删减） */
export function DataCard({ onOpenAdvanced }: { onOpenAdvanced: (id: SettingsPanelId) => void }) {
  const { t } = useI18n();
  return (
    <section className="space-y-3 rounded-lg border bg-ui-card p-4" data-testid="simple-card-data">
      <div>
        <h3 className="text-sm font-semibold">{t('settingsSimple.cards.data.title')}</h3>
        <p className="text-xs text-muted-foreground">{t('settingsSimple.cards.data.desc')}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="simple-data-backup"
          onClick={() => onOpenAdvanced('backup')}
        >
          {t('settingsSimple.cards.data.backup')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="simple-data-cleanup"
          onClick={() => onOpenAdvanced('storage-cleanup')}
        >
          {t('settingsSimple.cards.data.cleanup')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="simple-data-about"
          onClick={() => onOpenAdvanced('about')}
        >
          {t('settingsSimple.cards.data.about')}
        </Button>
      </div>
    </section>
  );
}
