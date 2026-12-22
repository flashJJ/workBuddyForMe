'use client';

import * as React from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import {
  AUDIT_EVENT_KINDS,
  type AuditEventView,
  type AuditVerifyResult,
} from '@wbfm/shared/schemas';
import { Button } from '@/components/ui/button';
import { SimpleSelect } from '@/components/ui/simple-select';
import { PageHeader, PageShell } from '@/components/layout/page-header';
import { EmptyState, ErrorState, Spinner } from '@/components/common/state';
import { useI18n } from '@/lib/i18n/use-i18n';
import { apiGet, apiPost } from '@/lib/api/client';
import { API, QUERY_KEYS } from '@/lib/api/endpoints';
import { AuditArchiveActions } from './audit-archive-actions';
import { AuditExportButton } from './audit-export-button';
import { AUDIT_KIND_KEYS } from './audit-kind-keys';
import { EventRow } from './audit-event-row';

/**
 * v2.13 M3 审计页：链状态 + 过滤 + 详情 + JSONL 导出。
 * 账本只读，页面不提供任何删除 / 修改入口。
 */

interface Filters {
  kind: string;
  runId: string;
  from: string;
  to: string;
}

const EMPTY_FILTERS: Filters = { kind: '', runId: '', from: '', to: '' };

/** v2.14：runId 过滤与地址栏同步（清空即移除参数） */
function syncRunIdParam(runId: string): void {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams(window.location.search);
  if (runId.trim()) params.set('runId', runId.trim());
  else params.delete('runId');
  const query = params.toString();
  window.history.replaceState(null, '', `/audit${query ? `?${query}` : ''}`);
}

function buildPath(filters: Filters): string {
  const params = new URLSearchParams({ limit: '100' });
  if (filters.kind) params.set('kind', filters.kind);
  if (filters.runId.trim()) params.set('runId', filters.runId.trim());
  if (filters.from) params.set('from', new Date(filters.from).toISOString());
  if (filters.to) params.set('to', new Date(filters.to).toISOString());
  return `${API.auditEvents}?${params.toString()}`;
}


export function AuditPage() {
  const { t } = useI18n();
  const searchParams = useSearchParams();
  const initialRunId = searchParams.get('runId') ?? '';
  const [draft, setDraft] = React.useState<Filters>({ ...EMPTY_FILTERS, runId: initialRunId });
  const [filters, setFilters] = React.useState<Filters>({ ...EMPTY_FILTERS, runId: initialRunId });
  const queryKey = QUERY_KEYS.audit({ ...filters });

  const events = useQuery({
    queryKey,
    queryFn: () => apiGet<{ events: AuditEventView[]; nextCursor: number | null }>(buildPath(filters)),
  });

  const verify = useQuery({
    queryKey: ['audit', 'verify'],
    queryFn: () => apiPost<AuditVerifyResult>(API.auditVerify),
    staleTime: 30_000,
  });

  const apply = () => {
    setFilters(draft);
    syncRunIdParam(draft.runId);
  };
  const reset = () => {
    setDraft(EMPTY_FILTERS);
    setFilters(EMPTY_FILTERS);
    syncRunIdParam('');
  };

  const patch = (next: Partial<Filters>) => setDraft((current) => ({ ...current, ...next }));

  return (
    <PageShell
      data-testid="audit-page"
      bodyClassName="space-y-4"
      header={
        <PageHeader
          title={t('audit.title')}
          description={t('audit.description')}
          actions={
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => void events.refetch()}>
                {t('audit.refresh')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void verify.refetch()}
                disabled={verify.isFetching}
              >
                {verify.isFetching ? t('audit.verifying') : t('audit.verify')}
              </Button>
              <AuditExportButton />
              <AuditArchiveActions from={filters.from} to={filters.to} />
            </div>
          }
        />
      }
    >
      {verify.data && (
        <div
          className={`rounded-lg border p-3 text-sm ${
            verify.data.ok
              ? 'border-success/30 bg-success-background text-success'
              : 'border-destructive/40 bg-destructive/10 text-destructive'
          }`}
          data-testid="audit-chain-status"
        >
          {verify.data.ok
            ? t('audit.chainOk', { count: String(verify.data.checked) })
            : t('audit.chainBroken', { seq: String(verify.data.firstBrokenSeq) })}
        </div>
      )}

      <div className="grid gap-2 rounded-lg border bg-ui-card p-3 sm:grid-cols-2 lg:grid-cols-5">
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {t('audit.filters.kind')}
          <SimpleSelect value={draft.kind} onValueChange={(value) => patch({ kind: value })}>
            <option value="">{t('audit.filters.allKinds')}</option>
            {AUDIT_EVENT_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {t(AUDIT_KIND_KEYS[kind])}
              </option>
            ))}
          </SimpleSelect>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {t('audit.filters.runId')}
          <input
            className="h-9 w-full rounded-md border bg-ui-control px-2 text-sm"
            value={draft.runId}
            placeholder={t('audit.filters.runPlaceholder')}
            onChange={(event) => patch({ runId: event.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {t('audit.filters.from')}
          <input
            type="datetime-local"
            className="h-9 w-full rounded-md border bg-ui-control px-2 text-sm"
            value={draft.from}
            onChange={(event) => patch({ from: event.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {t('audit.filters.to')}
          <input
            type="datetime-local"
            className="h-9 w-full rounded-md border bg-ui-control px-2 text-sm"
            value={draft.to}
            onChange={(event) => patch({ to: event.target.value })}
          />
        </label>
        <div className="flex items-end gap-2">
          <Button size="sm" onClick={apply}>
            {t('audit.filters.apply')}
          </Button>
          <Button size="sm" variant="outline" onClick={reset}>
            {t('audit.filters.reset')}
          </Button>
        </div>
      </div>

      {events.isLoading ? (
        <Spinner />
      ) : events.isError ? (
        <ErrorState message={t('audit.error')} onRetry={() => void events.refetch()} />
      ) : (events.data?.events ?? []).length === 0 ? (
        <EmptyState title={filters.runId ? t('audit.emptyRun') : t('audit.empty')} />
      ) : (
        <ul className="space-y-3">
          {(events.data?.events ?? []).map((event) => (
            <EventRow key={event.id} event={event} />
          ))}
        </ul>
      )}
    </PageShell>
  );
}
