'use client';

import * as React from 'react';
import type { WorkApproval } from '@wbfm/shared';

export interface ApprovalSelection {
  selectedIds: Set<string>;
  selectedCount: number;
  allSelected: boolean;
  someSelected: boolean;
  setSelectedIds: React.Dispatch<React.SetStateAction<Set<string>>>;
  toggleSelect: (id: string) => void;
  toggleAll: () => void;
  clear: () => void;
}

/**
 * 审批多选状态（2027-01-02）：
 * - 来源/搜索变化时清空选择，避免批量操作作用到不可见的旧选择；
 * - 审批列表刷新后自动剔除已不存在的 ID；
 * - `allSelected`/`someSelected` 以当前可见结果为准（排序不改变集合）。
 */
export function useApprovalSelection(
  approvals: WorkApproval[],
  visibleApprovals: WorkApproval[],
  resetKey: string,
): ApprovalSelection {
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(new Set());

  React.useEffect(() => {
    setSelectedIds((prev) => (prev.size > 0 ? new Set<string>() : prev));
  }, [resetKey]);

  React.useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set([...prev].filter((id) => approvals.some((item) => item.id === id)));
      return next.size === prev.size ? prev : next;
    });
  }, [approvals]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    setSelectedIds((prev) => {
      const all = visibleApprovals.length > 0 && visibleApprovals.every((item) => prev.has(item.id));
      return all ? new Set<string>() : new Set(visibleApprovals.map((item) => item.id));
    });
  };

  const clear = () => setSelectedIds(new Set<string>());

  return {
    selectedIds,
    selectedCount: selectedIds.size,
    allSelected:
      visibleApprovals.length > 0 &&
      visibleApprovals.every((item) => selectedIds.has(item.id)),
    someSelected: visibleApprovals.some((item) => selectedIds.has(item.id)),
    setSelectedIds,
    toggleSelect,
    toggleAll,
    clear,
  };
}
