'use client';

import { NotebookPen } from 'lucide-react';
import type { PetScriptJournalDay, PetScriptJournalItem } from '@wbfm/shared/schemas';
import type { Language } from '@wbfm/shared/constants';
import { EmptyState } from '@/components/common/state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';

function formatTime(ms: number, locale: Language): string {
  return new Date(ms).toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function JournalRow({
  item,
  locale,
  onReplay,
  onDelete,
}: {
  item: PetScriptJournalItem;
  locale: Language;
  onReplay: (item: PetScriptJournalItem) => void;
  onDelete: (item: PetScriptJournalItem) => void;
}) {
  const { t } = useI18n();
  return (
    <li className="rounded-xl border bg-ui-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{item.title}</p>
          <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
            {item.theme || t('pet.journal.noTheme')}
          </p>
        </div>
        <Badge variant="outline">
          {item.source === 'auto' ? t('pet.journal.sourceAuto') : t('pet.journal.sourceManual')}
        </Badge>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>{t('pet.journal.generatedAt', { time: formatTime(item.generatedAt, locale) })}</span>
        <span>
          {item.playCount > 0
            ? t('pet.journal.playTimes', { count: item.playCount })
            : t('pet.journal.neverPlayed')}
        </span>
        {item.playedAt ? (
          <span>{t('pet.journal.playedAt', { time: formatTime(item.playedAt, locale) })}</span>
        ) : null}
      </div>
      <div className="mt-3 flex justify-end gap-1">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!item.replayable}
          title={item.replayable ? undefined : t('pet.journal.replayUnavailable')}
          onClick={() => onReplay(item)}
        >
          {t('pet.journal.replay')}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => onDelete(item)}>
          {t('pet.journal.delete')}
        </Button>
      </div>
    </li>
  );
}

export function JournalDay({
  day,
  locale,
  onReplay,
  onDelete,
}: {
  day: PetScriptJournalDay;
  locale: Language;
  onReplay: (item: PetScriptJournalItem) => void;
  onDelete: (item: PetScriptJournalItem) => void;
}) {
  const { t } = useI18n();
  if (day.items.length === 0) {
    return (
      <EmptyState
        title={t('pet.journal.emptyTitle')}
        description={t('pet.journal.emptyHint')}
        icon={<NotebookPen className="h-5 w-5" />}
      />
    );
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="info">{t('pet.journal.generatedCount', { count: day.generated })}</Badge>
        <Badge variant="success">{t('pet.journal.playedCount', { count: day.played })}</Badge>
      </div>
      <ul className="space-y-2">
        {day.items.map((item) => (
          <JournalRow
            key={item.sceneId}
            item={item}
            locale={locale}
            onReplay={onReplay}
            onDelete={onDelete}
          />
        ))}
      </ul>
    </>
  );
}
