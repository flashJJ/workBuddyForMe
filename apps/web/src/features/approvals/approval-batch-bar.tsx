'use client';

import * as React from 'react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';

/** 审批批量操作条（2027-01-02）：全选当前结果、已选计数、清除选择、批量允许/拒绝 */
export function ApprovalBatchBar({
  selectedCount,
  allSelected,
  someSelected,
  busy,
  onToggleAll,
  onBatch,
  onClear,
}: {
  selectedCount: number;
  allSelected: boolean;
  someSelected: boolean;
  busy: boolean;
  onToggleAll: () => void;
  onBatch: (action: 'allow' | 'deny') => void;
  onClear: () => void;
}) {
  const { t } = useI18n();
  const selectAllRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someSelected && !allSelected;
    }
  }, [someSelected, allSelected]);

  return (
    <div
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border bg-ui-card px-3 py-2"
      data-testid="approval-batch-bar"
      aria-busy={busy || undefined}
    >
      <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
        <input
          ref={selectAllRef}
          type="checkbox"
          checked={allSelected}
          onChange={onToggleAll}
          disabled={busy}
          data-testid="approval-select-all"
          aria-label={t('approvals.selectAll')}
          className="h-4 w-4 rounded border-input accent-primary"
        />
        {t('approvals.selectAll')}
      </label>
      <span
        className="text-xs tabular-nums text-muted-foreground"
        data-testid="approval-selected-count"
        aria-live="polite"
      >
        {t('approvals.selectedCount', { count: selectedCount })}
      </span>
      <div className="ml-auto flex flex-wrap items-center gap-1.5">
        {selectedCount > 0 && (
          <button
            type="button"
            onClick={onClear}
            disabled={busy}
            data-testid="approval-clear-selection"
            className="text-xs text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline disabled:cursor-not-allowed disabled:opacity-50"
          >
            {t('approvals.clearSelection')}
          </button>
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={selectedCount === 0 || busy}
          onClick={() => onBatch('allow')}
          data-testid="approval-batch-allow"
        >
          {t('approvals.batchAllow')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="destructive"
          disabled={selectedCount === 0 || busy}
          onClick={() => onBatch('deny')}
          data-testid="approval-batch-deny"
        >
          {t('approvals.batchDeny')}
        </Button>
      </div>
    </div>
  );
}
