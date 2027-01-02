'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { WorkApproval } from '@wbfm/shared';
import type { MessageKey } from '@wbfm/shared/i18n';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PageHeader, PageShell } from '@/components/layout/page-header';
import { EmptyState, ErrorState, Spinner } from '@/components/common/state';
import { useI18n } from '@/lib/i18n/use-i18n';
import { apiGet, apiPost } from '@/lib/api/client';
import { API, QUERY_KEYS } from '@/lib/api/endpoints';
import { useRouter } from 'next/navigation';
import {
  ApprovalSourceFilter,
  type ApprovalSourceFilterOption,
  type ApprovalSourceFilterValue,
} from './approval-source-filter';

type ApprovalSource = WorkApproval['source'];

const SOURCE_OPTIONS: Array<{ id: ApprovalSource; labelKey: MessageKey }> = [
  { id: 'tool', labelKey: 'approvals.sourceTool' },
  { id: 'flow', labelKey: 'approvals.sourceFlow' },
  { id: 'desktop', labelKey: 'approvals.sourceDesktop' },
  { id: 'subagent', labelKey: 'approvals.sourceSubagent' },
];

/**
 * v2.7 审批中心：聚合工具确认与 Flow 人工节点。
 * 只提供一次性允许/拒绝；remember 策略仍在原对话框处理。
 * 2027-01-02：页头显示待审批计数，来源筛选（全部 / 工具 / 流程 / 桌面 / 外部代理）仅在存在对应来源时出现；
 * 审批列表通过共享工作信号 SSE 与查询缓存实时更新，选中来源清空后自动回到「全部」。
 */
export function ApprovalsPage() {
  const { t } = useI18n();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [resolvingId, setResolvingId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [sourceFilter, setSourceFilter] = React.useState<ApprovalSourceFilterValue>('all');

  const query = useQuery({
    queryKey: QUERY_KEYS.approvals,
    queryFn: () => apiGet<{ approvals: WorkApproval[] }>(API.approvals),
  });

  const resolve = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'allow' | 'deny' }) =>
      apiPost<{ ok: boolean }>(API.approvalResolve(id), { action }),
    onSuccess: () => {
      setError(null);
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.approvals });
    },
    onError: () => setError(t('approvals.error')),
  });

  const handle = async (approval: WorkApproval, action: 'allow' | 'deny') => {
    setResolvingId(approval.id);
    try {
      await resolve.mutateAsync({ id: approval.id, action });
    } finally {
      setResolvingId(null);
    }
  };

  const approvals = React.useMemo(() => query.data?.approvals ?? [], [query.data]);
  const sourceCounts = React.useMemo(() => {
    const counts: Record<string, number> = {};
    for (const approval of approvals) {
      counts[approval.source] = (counts[approval.source] ?? 0) + 1;
    }
    return counts;
  }, [approvals]);
  const filterOptions = React.useMemo<ApprovalSourceFilterOption[]>(
    () => [
      { id: 'all' as const, label: t('approvals.filterAll'), count: approvals.length },
      ...SOURCE_OPTIONS.filter((option) => (sourceCounts[option.id] ?? 0) > 0).map((option) => ({
        id: option.id,
        label: t(option.labelKey),
        count: sourceCounts[option.id] ?? 0,
      })),
    ],
    [approvals.length, sourceCounts, t],
  );
  const visibleApprovals = React.useMemo(
    () =>
      sourceFilter === 'all'
        ? approvals
        : approvals.filter((approval) => approval.source === sourceFilter),
    [approvals, sourceFilter],
  );

  React.useEffect(() => {
    if (sourceFilter !== 'all' && !sourceCounts[sourceFilter]) setSourceFilter('all');
  }, [sourceCounts, sourceFilter]);

  return (
    <PageShell
      data-testid="approvals-page"
      bodyClassName="space-y-4"
      header={
        <PageHeader
          title={t('approvals.title')}
          description={t('approvals.description')}
          actions={
            <div className="flex items-center gap-2">
              {query.data && (
                <Badge variant="warning" data-testid="approvals-count">
                  {t('approvals.count', { count: approvals.length })}
                </Badge>
              )}
              <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
                {t('approvals.refresh')}
              </Button>
            </div>
          }
        />
      }
    >
      {error && <p className="text-sm text-destructive">{error}</p>}
      {query.isLoading ? (
        <Spinner />
      ) : query.isError ? (
        <ErrorState message={t('approvals.error')} onRetry={() => void query.refetch()} />
      ) : approvals.length === 0 ? (
        <EmptyState title={t('approvals.empty')} />
      ) : (
        <>
          <ApprovalSourceFilter
            options={filterOptions}
            value={sourceFilter}
            onChange={setSourceFilter}
            label={t('approvals.filterLabel')}
          />
          <ul className="space-y-3">
          {visibleApprovals.map((approval) => (
            <li
              key={approval.id}
              className="space-y-2 rounded-lg border bg-ui-card p-4"
              data-testid={`approval-${approval.id}`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={approval.source === 'flow' ? 'info' : 'warning'}>
                  {approval.source === 'flow'
                    ? t('approvals.sourceFlow')
                    : approval.source === 'desktop'
                      ? t('approvals.sourceDesktop')
                      : approval.source === 'subagent'
                        ? t('approvals.sourceSubagent')
                        : t('approvals.sourceTool')}
                </Badge>
                <span className="text-sm font-medium">{approval.title}</span>
                {approval.permission && (
                  <Badge variant="outline">{approval.permission}</Badge>
                )}
              </div>
              {approval.argsSummary && (
                <p className="line-clamp-2 text-xs text-muted-foreground">
                  {approval.argsSummary}
                </p>
              )}
              {approval.bindingSummary && (
                <p className="line-clamp-2 text-xs text-muted-foreground">
                  {t('approvals.binding')}：{approval.bindingSummary}
                </p>
              )}
              {approval.policyReason && (
                <p className="text-xs text-muted-foreground">
                  {t('approvals.policyReason')}：{approval.policyReason}
                </p>
              )}
              {approval.actionSummary && (
                <p className="text-xs text-muted-foreground">
                  {t('approvals.action')}：{approval.actionSummary}
                </p>
              )}
              {approval.targetSummary && (
                <p className="text-xs text-muted-foreground">
                  {t('approvals.target')}：{approval.targetSummary}
                </p>
              )}
              {approval.scopeSummary && (
                <p className="text-xs text-muted-foreground">
                  {t('approvals.scope')}：{approval.scopeSummary}
                </p>
              )}
              {approval.expiresAt && (
                <p className="text-xs text-muted-foreground">
                  {t('approvals.expiresAt')}：{approval.expiresAt}
                </p>
              )}
              {approval.irreversibleHint && (
                <p className="text-xs text-destructive">
                  {t('approvals.irreversible')}：{approval.irreversibleHint}
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                {approval.runId ? (
                  <span className="inline-flex items-center gap-1">
                    {t('approvals.run')}:
                    <a
                      href={`/timeline?scope=task&id=${encodeURIComponent(approval.runId)}`}
                      className="text-primary underline-offset-2 hover:underline"
                      data-testid={`approval-view-task-${approval.id}`}
                    >
                      {approval.runId}
                    </a>
                  </span>
                ) : (
                  t('approvals.noContext')
                )}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  onClick={() => void handle(approval, 'allow')}
                  disabled={resolvingId === approval.id}
                >
                  {resolvingId === approval.id ? t('approvals.processing') : t('approvals.allow')}
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => void handle(approval, 'deny')}
                  disabled={resolvingId === approval.id}
                >
                  {t('approvals.deny')}
                </Button>
                {approval.deepLink && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => router.push(approval.deepLink)}
                  >
                    {t('approvals.open')}
                  </Button>
                )}
              </div>
            </li>
          ))}
          </ul>
        </>
      )}
    </PageShell>
  );
}
