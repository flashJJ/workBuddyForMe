'use client';

import type { MessageKey } from '@wbfm/shared/i18n';
import type { SelfEventActor } from '@wbfm/shared/types';
import { EmptyState } from '@/components/common/state';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useSelfEvents } from './use-self';

const ACTOR_KEYS: Record<SelfEventActor, MessageKey> = {
  self: 'self.audit.actors.self',
  user: 'self.audit.actors.user',
  system: 'self.audit.actors.system',
};

function timeText(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}`;
}

/** 审计最近 20 条：只含摘要，不含消息正文 */
export function SelfAuditList() {
  const { t } = useI18n();
  const { data, isLoading } = useSelfEvents();
  const events = (data?.events ?? []).slice(0, 20);

  return (
    <div className="space-y-3 rounded-lg border bg-ui-control/40 p-3" data-testid="self-audit-list">
      <p className="text-sm font-medium">{t('self.audit.title')}</p>
      {isLoading ? null : events.length === 0 ? (
        <EmptyState title={t('self.audit.empty')} description={t('self.audit.title')} />
      ) : (
        <ul className="max-h-72 space-y-1 overflow-y-auto text-xs">
          {events.map((event) => (
            <li key={event.id} className="flex flex-wrap gap-2" data-testid="self-audit-row">
              <span className="text-muted-foreground">{timeText(event.createdAt)}</span>
              <span className="rounded bg-muted px-1.5 py-0.5">{t(ACTOR_KEYS[event.actor])}</span>
              <span className="text-muted-foreground">{event.action}</span>
              {event.summary && <span className="min-w-0 flex-1 break-words">{event.summary}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
