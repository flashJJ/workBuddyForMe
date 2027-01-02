'use client';

import * as React from 'react';
import { X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/lib/i18n/use-i18n';
import type { ApprovalSort } from './approval-list-model';

const SORT_VALUES: ApprovalSort[] = ['default', 'expiry', 'newest'];
const SORT_LABEL_KEYS: Record<ApprovalSort, 'approvals.sortDefault' | 'approvals.sortExpiry' | 'approvals.sortNewest'> = {
  default: 'approvals.sortDefault',
  expiry: 'approvals.sortExpiry',
  newest: 'approvals.sortNewest',
};

/** 审批列表工具栏（2027-01-02）：多字段搜索、到期/最新排序、结果显示计数与一键清空搜索 */
export function ApprovalListToolbar({
  query,
  onQueryChange,
  sort,
  onSortChange,
  shown,
  total,
}: {
  query: string;
  onQueryChange: (value: string) => void;
  sort: ApprovalSort;
  onSortChange: (value: ApprovalSort) => void;
  shown: number;
  total: number;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="approval-list-toolbar">
      <div className="relative min-w-[12rem] flex-1">
        <Input
          type="text"
          inputMode="search"
          autoComplete="off"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder={t('approvals.searchPlaceholder')}
          aria-label={t('approvals.searchLabel')}
          data-testid="approval-search"
          className="pr-8"
        />
        {query && (
          <button
            type="button"
            onClick={() => onQueryChange('')}
            aria-label={t('approvals.clearSearch')}
            data-testid="approval-search-clear"
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>
      <select
        value={sort}
        onChange={(event) => onSortChange(event.target.value as ApprovalSort)}
        aria-label={t('approvals.sortLabel')}
        data-testid="approval-sort"
        className="h-9 rounded-md border border-input bg-ui-control px-2 text-sm shadow-1 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      >
        {SORT_VALUES.map((value) => (
          <option key={value} value={value}>
            {t(SORT_LABEL_KEYS[value])}
          </option>
        ))}
      </select>
      <span
        className="text-xs tabular-nums text-muted-foreground"
        data-testid="approval-result-count"
        aria-live="polite"
      >
        {t('approvals.results', { shown, total })}
      </span>
    </div>
  );
}
