'use client';

import { useI18n } from '@/lib/i18n/use-i18n';
import { SETTINGS_SECTIONS, type SettingsSectionId } from '@/lib/settings/catalog';

/** 桌面端设置分组导航；窄屏沿用原有的隐藏策略。 */
export function SettingsSectionNav({ onJump }: { onJump: (id: SettingsSectionId) => void }) {
  const { t } = useI18n();
  return (
    <nav
      aria-label={t('settings.title')}
      className="sticky top-0 hidden h-fit w-48 shrink-0 space-y-1 lg:block"
    >
      {SETTINGS_SECTIONS.map((section) => (
        <button
          key={section.id}
          type="button"
          onClick={() => onJump(section.id)}
          className="block w-full rounded px-2 py-1.5 text-left text-sm text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"
        >
          {t(section.labelKey)}
        </button>
      ))}
    </nav>
  );
}
