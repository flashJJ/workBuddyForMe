'use client';

import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { WorkApproval } from '@wbfm/shared';
import { Button } from '@/components/ui/button';
import { PageHeader, PageShell } from '@/components/layout/page-header';
import { EmptyState, ErrorState, Spinner } from '@/components/common/state';
import { useConfirm } from '@/components/common/confirm-dialog';
import { useI18n } from '@/lib/i18n/use-i18n';
import { apiGet, apiPost } from '@/lib/api/client';
import { API, QUERY_KEYS } from '@/lib/api/endpoints';
import { countApprovalExpiries, describeApprovalExpiry, type ApprovalExpiryFilter } from './approval-expiry';
import { ApprovalBatchBar } from './approval-batch-bar';
import { ApprovalItem } from './approval-item';
import {
  APPROVAL_SOURCE_LABEL_KEYS,
  countApprovalSources,
  filterAndSortApprovals,
  type ApprovalSort,
  type ApprovalSourceFilterValue,
} from './approval-list-model';
import { ApprovalListToolbar } from './approval-list-toolbar';
import { useApprovalSelection } from './approval-selection';
import { ApprovalSourceFilter, type ApprovalSourceFilterOption } from './approval-source-filter';
import { ApprovalHeaderActions } from './header/approval-header-actions';

const SOURCE_OPTIONS = (['tool', 'flow', 'desktop', 'subagent'] as const).map((id) => ({
  id,
  labelKey: APPROVAL_SOURCE_LABEL_KEYS[id],
}));

/**
 * v2.7 审批中心：聚合工具确认与 Flow 人工节点。
 * 只提供一次性允许/拒绝；remember 策略仍在原对话框处理。
 * 2027-01-02：页头显示待审批计数，来源筛选（全部 / 工具 / 流程 / 桌面 / 外部代理）仅在存在对应来源时出现；
 * 审批列表通过共享工作信号 SSE 与查询缓存实时更新，选中来源清空后自动回到「全部」。
 * 2027-01-02（本轮）：列表支持多字段搜索、即将到期/最新创建排序与结果计数；搜索与来源组合过滤，
 * 无匹配时提供清除搜索与筛选；页头待审批计数与来源计数始终基于全部待审批。
 * 2027-01-02（多选）：支持勾选/全选当前结果后批量允许或拒绝（确认后逐项处理，失败项保留选中）。
 * 2027-01-02（到期筛选）：页头「N 项已过期 / 即将到期」可点击切换筛选（再次点击取消），与来源/搜索/排序组合。
 */
export function ApprovalsPage() {
  const { t } = useI18n();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const [resolvingId, setResolvingId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [sourceFilter, setSourceFilter] = React.useState<ApprovalSourceFilterValue>('all');
  const [search, setSearch] = React.useState('');
  const [sort, setSort] = React.useState<ApprovalSort>('default');
  const [nowMs, setNowMs] = React.useState(() => Date.now());
  const [expiryFilter, setExpiryFilter] = React.useState<ApprovalExpiryFilter>('all');
  const [batchBusy, setBatchBusy] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);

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
    setNotice(null);
    setResolvingId(approval.id);
    try {
      await resolve.mutateAsync({ id: approval.id, action });
    } finally {
      setResolvingId(null);
    }
  };

  const approvals = React.useMemo(() => query.data?.approvals ?? [], [query.data]);
  const sourceCounts = React.useMemo(() => countApprovalSources(approvals), [approvals]);
  const filterOptions = React.useMemo<ApprovalSourceFilterOption[]>(
    () => [
      { id: 'all' as const, label: t('approvals.filterAll'), count: approvals.length },
      ...SOURCE_OPTIONS.filter((option) => sourceCounts[option.id] > 0).map((option) => ({
        id: option.id,
        label: t(option.labelKey),
        count: sourceCounts[option.id],
      })),
    ],
    [approvals.length, sourceCounts, t],
  );
  const visibleApprovals = React.useMemo(() => {
    const base = filterAndSortApprovals(approvals, { source: sourceFilter, query: search, sort });
    if (expiryFilter === 'all') return base;
    return base.filter(
      (approval) => describeApprovalExpiry(approval.expiresAt, nowMs).status === expiryFilter,
    );
  }, [approvals, sourceFilter, search, sort, expiryFilter, nowMs]);
  const selection = useApprovalSelection(approvals, visibleApprovals, `${sourceFilter}\u0000${search}`);

  React.useEffect(() => {
    if (sourceFilter !== 'all' && !sourceCounts[sourceFilter]) setSourceFilter('all');
  }, [sourceCounts, sourceFilter]);

  // 到期倒计时：仅当存在有效期字段时每 30 秒刷新一次 nowMs
  React.useEffect(() => {
    if (!approvals.some((approval) => approval.expiresAt)) return;
    const timer = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [approvals]);

  const expirySummary = React.useMemo(
    () => countApprovalExpiries(approvals, nowMs),
    [approvals, nowMs],
  );

  // 当前到期筛选对应的审批清零（刷新/解决/时间流逝）后自动回到全部
  React.useEffect(() => {
    if (expiryFilter === 'all') return;
    const count = expiryFilter === 'expired' ? expirySummary.expired : expirySummary.soon;
    if (count === 0) setExpiryFilter('all');
  }, [expiryFilter, expirySummary]);

  const clearFilters = () => {
    setSourceFilter('all');
    setSearch('');
    setExpiryFilter('all');
  };

  const handleBatch = async (action: 'allow' | 'deny') => {
    if (batchBusy) return;
    const ids = visibleApprovals
      .filter((approval) => selection.selectedIds.has(approval.id))
      .map((approval) => approval.id);
    if (ids.length === 0) return;
    const confirmed = await confirm({
      title: t(action === 'allow' ? 'approvals.batchAllowTitle' : 'approvals.batchDenyTitle', {
        count: ids.length,
      }),
      description: t('approvals.batchConfirmDescription', { count: ids.length }),
      confirmText: t(action === 'allow' ? 'approvals.batchAllow' : 'approvals.batchDeny'),
      danger: action === 'deny',
    });
    if (!confirmed) return;
    setBatchBusy(true);
    setError(null);
    setNotice(null);
    const results = await Promise.allSettled(
      ids.map((id) => resolve.mutateAsync({ id, action })),
    );
    const failedIds = ids.filter((_, index) => results[index]?.status === 'rejected');
    const succeededCount = ids.length - failedIds.length;
    setBatchBusy(false);
    if (succeededCount > 0) setNotice(t('approvals.batchDone', { count: succeededCount }));
    if (failedIds.length > 0) {
      selection.setSelectedIds(new Set(failedIds));
      setError(
        t('approvals.batchPartialError', { failed: failedIds.length, total: ids.length }),
      );
    } else {
      selection.setSelectedIds(new Set<string>());
    }
    await queryClient.invalidateQueries({ queryKey: QUERY_KEYS.approvals });
  };

  return (
    <PageShell
      data-testid="approvals-page"
      bodyClassName="space-y-4"
      header={
        <PageHeader
          title={t('approvals.title')}
          description={t('approvals.description')}
          actions={
            <ApprovalHeaderActions
              hasData={Boolean(query.data)}
              total={approvals.length}
              expired={expirySummary.expired}
              soon={expirySummary.soon}
              expiryFilter={expiryFilter}
              onToggleExpiry={(filter) =>
                setExpiryFilter((prev) => (prev === filter ? 'all' : filter))
              }
              onRefresh={() => void query.refetch()}
            />
          }
        />
      }
    >
      {error && <p className="text-sm text-destructive">{error}</p>}
      {notice && (
        <p role="status" className="text-sm text-muted-foreground" data-testid="approvals-notice">
          {notice}
        </p>
      )}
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
          <ApprovalListToolbar
            query={search}
            onQueryChange={setSearch}
            sort={sort}
            onSortChange={setSort}
            shown={visibleApprovals.length}
            total={approvals.length}
          />
          {visibleApprovals.length > 0 && (
            <ApprovalBatchBar
              selectedCount={selection.selectedCount}
              allSelected={selection.allSelected}
              someSelected={selection.someSelected}
              busy={batchBusy}
              onToggleAll={() => {
                setNotice(null);
                selection.toggleAll();
              }}
              onBatch={(action) => void handleBatch(action)}
              onClear={() => {
                setNotice(null);
                selection.clear();
              }}
            />
          )}
          {visibleApprovals.length === 0 ? (
            <div
              className="rounded-lg border border-dashed bg-ui-card p-6 text-center"
              data-testid="approval-filtered-empty"
            >
              <p className="text-sm text-muted-foreground">{t('approvals.noMatches')}</p>
              <Button
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={clearFilters}
                data-testid="approval-clear-filters"
              >
                {t('approvals.clearFilters')}
              </Button>
            </div>
          ) : (
            <ul className="space-y-3">
              {visibleApprovals.map((approval) => (
                <ApprovalItem
                  key={approval.id}
                  approval={approval}
                  resolving={resolvingId === approval.id}
                  nowMs={nowMs}
                  selected={selection.selectedIds.has(approval.id)}
                  busy={batchBusy}
                  onToggleSelect={() => {
                    setNotice(null);
                    selection.toggleSelect(approval.id);
                  }}
                  onResolve={handle}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </PageShell>
  );
}
