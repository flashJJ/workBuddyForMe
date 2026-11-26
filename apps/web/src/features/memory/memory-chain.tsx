'use client';

import { Badge } from '@/components/ui/badge';
import { EmptyState, Spinner } from '@/components/common/state';
import { useMemoryChain } from '@/lib/hooks/assistant';
import { useI18n } from '@/lib/i18n/use-i18n';
import { MEMORY_STATUS_LABELS, formatMemoryDate } from './memory-labels';

const STATUS_BADGE = {
  active: 'success',
  archived: 'warning',
  superseded: 'outline',
} as const;

/** v5.5：同 subjectKey 的版本链（当前 active 高亮，superseded 标注被谁取代） */
export function MemoryChain({ memoryId }: { memoryId: string }) {
  const { t, locale } = useI18n();
  const { data, isLoading, isError } = useMemoryChain(memoryId);
  const entries = data ?? [];

  return (
    <div className="rounded border bg-muted/20 p-2" data-testid="memory-chain">
      <p className="mb-1 text-xs font-medium">{t('memory.chain.title')}</p>
      {isLoading && <Spinner />}
      {isError && <p className="text-xs text-destructive">{t('memory.chain.loadFailed')}</p>}
      {!isLoading && !isError && entries.length === 0 && (
        <EmptyState title={t('memory.chain.empty')} />
      )}
      {entries.length > 0 && (
        <ol className="space-y-1">
          {entries.map((entry) => (
            <li
              key={entry.id}
              data-testid="memory-chain-item"
              data-active={entry.status === 'active' ? 'true' : undefined}
              className={
                entry.status === 'active'
                  ? 'rounded bg-teal-500/10 p-1.5'
                  : 'rounded p-1.5'
              }
            >
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                <span>v{entry.version}</span>
                <Badge variant={STATUS_BADGE[entry.status]} size="sm">
                  {t(MEMORY_STATUS_LABELS[entry.status])}
                </Badge>
                {entry.status === 'active' && (
                  <span className="text-teal-600 dark:text-teal-400">{t('memory.chain.active')}</span>
                )}
                <span>
                  {formatMemoryDate(entry.validFrom, locale)} →{' '}
                  {entry.validTo ? formatMemoryDate(entry.validTo, locale) : '—'}
                </span>
                {entry.supersededBy && (
                  <span>{t('memory.chain.supersededBy', { id: entry.supersededBy })}</span>
                )}
              </div>
              <p className="break-words text-xs">{entry.content}</p>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
