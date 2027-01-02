'use client';

import type { ApprovalSourceFilterValue } from './approval-list-model';

export type { ApprovalSourceFilterValue } from './approval-list-model';

export interface ApprovalSourceFilterOption {
  id: ApprovalSourceFilterValue;
  label: string;
  count: number;
}

/** 审批中心来源筛选条（2027-01-02）：只展示当前存在待审批的来源，含「全部」计数。 */
export function ApprovalSourceFilter({
  options,
  value,
  onChange,
  label,
}: {
  options: ApprovalSourceFilterOption[];
  value: ApprovalSourceFilterValue;
  onChange: (value: ApprovalSourceFilterValue) => void;
  label: string;
}) {
  return (
    <div
      className="flex flex-wrap items-center gap-1.5"
      role="group"
      aria-label={label}
      data-testid="approval-source-filter"
    >
      {options.map((option) => {
        const active = value === option.id;
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={active}
            data-testid={`approval-filter-${option.id}`}
            onClick={() => onChange(option.id)}
            className={
              active
                ? 'rounded-full border border-primary bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground'
                : 'rounded-full border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground'
            }
          >
            {option.label}
            <span className="ml-1 tabular-nums opacity-80">{option.count}</span>
          </button>
        );
      })}
    </div>
  );
}
