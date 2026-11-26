'use client';

import Link from 'next/link';
import type { Language } from '@wbfm/shared/constants';
import type { MemoryChangeEntry } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { EmptyState, Spinner } from '@/components/common/state';
import { useMemoryChanges } from '@/lib/hooks/assistant';
import { useI18n } from '@/lib/i18n/use-i18n';
import { formatMemoryDate, memoryAuditActionKey } from '../memory-labels';
import { workspaceActionLabel, workspaceActorLabel } from './workspace-labels';

/** v5.5：记忆与工作区变更追溯（只读；点击回到来源消息或页面） */
export function MemoryChangesList({
  assistantId,
  onOpenPath,
}: {
  assistantId: string;
  onOpenPath: (path: string) => void;
}) {
  const { t, locale } = useI18n();
  const { data, isLoading, isError } = useMemoryChanges(assistantId, { limit: 50 });
  const entries = data ?? [];

  return (
    <section className="space-y-2 rounded-lg border bg-muted/20 p-3" data-testid="memory-changes">
      <h3 className="text-sm font-medium">{t('memory.changes.title')}</h3>
      {isLoading && <Spinner />}
      {isError && <p className="text-xs text-destructive">{t('memory.changes.loadFailed')}</p>}
      {!isLoading && !isError && entries.length === 0 && (
        <EmptyState title={t('memory.changes.empty')} />
      )}
      {entries.length > 0 && (
        <ul className="max-h-56 space-y-1 overflow-auto">
          {entries.map((entry, index) => (
            <ChangeRow
              key={`${entry.source}-${entry.memoryId ?? entry.path ?? 'x'}-${entry.at}-${index}`}
              entry={entry}
              locale={locale}
              onOpenPath={onOpenPath}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function ChangeRow({
  entry,
  locale,
  onOpenPath,
}: {
  entry: MemoryChangeEntry;
  locale: Language;
  onOpenPath: (path: string) => void;
}) {
  const { t } = useI18n();
  const href = entry.conversationId
    ? `/chat?${new URLSearchParams({
        conversation: entry.conversationId,
        ...(entry.messageId ? { message: entry.messageId } : {}),
      }).toString()}`
    : null;
  const actionKey =
    entry.source === 'memory' ? memoryAuditActionKey(entry.action) : workspaceActionLabel(entry.action);

  return (
    <li className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
      <span className="min-w-0 truncate">
        {t(actionKey)} · {t(workspaceActorLabel(entry.actor))} ·{' '}
        {formatMemoryDate(entry.at, locale)} ·{' '}
        {t(entry.source === 'memory' ? 'memory.changes.sourceMemory' : 'memory.changes.sourceWorkspace')}{' '}
        · {entry.summary}
      </span>
      {href ? (
        <Link
          href={href}
          className="shrink-0 text-teal-600 hover:underline dark:text-teal-400"
          data-testid="memory-change-link"
        >
          {t('memory.changes.openMessage')}
        </Link>
      ) : entry.source === 'workspace' && entry.path ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-6 shrink-0 px-2 text-xs"
          onClick={() => onOpenPath(entry.path!)}
        >
          {t('memory.changes.openPage')}
        </Button>
      ) : null}
    </li>
  );
}
