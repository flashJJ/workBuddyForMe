'use client';

import type { MessageKey } from '@wbfm/shared/i18n';
import type { AuditActor, AuditDecision, AuditEventView } from '@wbfm/shared/schemas';
import { Badge } from '@/components/ui/badge';
import { useI18n } from '@/lib/i18n/use-i18n';
import { AUDIT_KIND_KEYS } from './audit-kind-keys';

const ACTOR_KEYS: Record<AuditActor, MessageKey> = {
  user: 'audit.actors.user',
  agent: 'audit.actors.agent',
  system: 'audit.actors.system',
};

const DECISION_KEYS: Record<AuditDecision, MessageKey> = {
  allow: 'audit.decisions.allow',
  deny: 'audit.decisions.deny',
  ask: 'audit.decisions.ask',
};

const DECISION_VARIANT: Record<AuditDecision, 'success' | 'danger' | 'warning'> = {
  allow: 'success',
  deny: 'danger',
  ask: 'warning',
};

export function EventRow({ event }: { event: AuditEventView }) {
  const { t } = useI18n();
  return (
    <li className="space-y-2 rounded-lg border bg-ui-card p-4" data-testid={`audit-event-${event.seq}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline">#{event.seq}</Badge>
        <Badge variant={event.actor === 'system' ? 'default' : 'info'}>
          {t(ACTOR_KEYS[event.actor])}
        </Badge>
        <span className="text-sm font-medium">{t(AUDIT_KIND_KEYS[event.kind])}</span>
        {event.decision && (
          <Badge variant={DECISION_VARIANT[event.decision]}>
            {t(DECISION_KEYS[event.decision])}
          </Badge>
        )}
        {event.tool && <Badge variant="outline">{event.tool}</Badge>}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>{new Date(event.createdAt).toLocaleString()}</span>
        {event.runId ? (
          <span className="inline-flex items-center gap-1">
            run: {event.runId}
            <a
              href={`/timeline?scope=task&id=${encodeURIComponent(event.runId)}`}
              className="text-primary underline-offset-2 hover:underline"
              data-testid={`audit-view-task-${event.seq}`}
            >
              {t('audit.viewTask')}
            </a>
          </span>
        ) : null}
        {!event.runId && <span>{t('audit.noContext')}</span>}
        {event.reasonCode && (
          <span>
            {t('audit.reason')}: {event.reasonCode}
          </span>
        )}
      </div>
      {event.outcome && <p className="text-xs text-muted-foreground">{event.outcome}</p>}
      {(event.binding || event.policyHash || event.hash) && (
        <details className="rounded-md border bg-muted/30 p-2 text-xs">
          <summary className="cursor-pointer text-muted-foreground">{t('audit.detail')}</summary>
          <div className="mt-2 space-y-1 break-all">
            {event.policyHash && (
              <p>
                {t('audit.policyHash')}: {event.policyHash}
              </p>
            )}
            {event.binding && (
              <p>
                {t('audit.binding')}: {JSON.stringify(event.binding)}
              </p>
            )}
            <p>
              {t('audit.hash')}: {event.hash}
            </p>
            <p>
              {t('audit.prevHash')}: {event.prevHash}
            </p>
          </div>
        </details>
      )}
    </li>
  );
}
