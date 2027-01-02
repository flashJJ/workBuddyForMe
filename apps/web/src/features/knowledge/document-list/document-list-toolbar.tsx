'use client';

import * as React from 'react';
import { X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/lib/i18n/use-i18n';
import {
  DOCUMENT_STATUS_FILTER_KEYS,
  DOCUMENT_STATUS_FILTERS,
  type DocumentStatusFilter,
} from './document-list-filter';

/** 文档列表工具栏（2027-01-02）：多字段搜索、状态/待重建筛选、结果计数与一键清除搜索 */
export function DocumentListToolbar({
  query,
  onQueryChange,
  status,
  onStatusChange,
  statusCounts,
  shown,
  total,
}: {
  query: string;
  onQueryChange: (value: string) => void;
  status: DocumentStatusFilter;
  onStatusChange: (value: DocumentStatusFilter) => void;
  statusCounts: Record<DocumentStatusFilter, number>;
  shown: number;
  total: number;
}) {
  const { t } = useI18n();
  const options = DOCUMENT_STATUS_FILTERS.filter(
    (value) => value === 'all' || statusCounts[value] > 0,
  );
  return (
    <div className="mb-2 flex flex-wrap items-center gap-2" data-testid="document-list-toolbar">
      <div className="relative min-w-[12rem] flex-1">
        <Input
          type="text"
          inputMode="search"
          autoComplete="off"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder={t('knowledge.documents.searchPlaceholder')}
          aria-label={t('knowledge.documents.searchLabel')}
          data-testid="document-search"
          className="h-9 pr-8"
        />
        {query && (
          <button
            type="button"
            onClick={() => onQueryChange('')}
            aria-label={t('knowledge.documents.clearSearch')}
            data-testid="document-search-clear"
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>
      <select
        value={status}
        onChange={(event) => onStatusChange(event.target.value as DocumentStatusFilter)}
        aria-label={t('knowledge.documents.statusLabel')}
        data-testid="document-status-filter"
        className="h-9 rounded-md border border-input bg-ui-control px-2 text-sm shadow-1 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      >
        {options.map((value) => (
          <option key={value} value={value}>
            {`${t(DOCUMENT_STATUS_FILTER_KEYS[value])} (${statusCounts[value]})`}
          </option>
        ))}
      </select>
      <span
        className="text-xs tabular-nums text-muted-foreground"
        data-testid="document-result-count"
        aria-live="polite"
      >
        {t('knowledge.documents.results', { shown, total })}
      </span>
    </div>
  );
}
