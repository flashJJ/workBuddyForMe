'use client';

import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { WorkApproval } from '@wbfm/shared';
import { apiGet } from '@/lib/api/client';
import { API, QUERY_KEYS } from '@/lib/api/endpoints';
import { useWorkSignals } from './use-work-signals';

/** 待审批数量轮询间隔（侧栏提醒 / 命令面板共用；审批解决后同缓存失效即时刷新） */
export const PENDING_APPROVALS_REFETCH_MS = 15_000;

interface ApprovalsPayload {
  approvals: WorkApproval[];
}

export interface PendingApprovalsState {
  approvals: WorkApproval[];
  count: number;
}

function sameApprovalIds(a: WorkApproval[], b: WorkApproval[]): boolean {
  return a.length === b.length && a.every((item, index) => item.id === b[index]?.id);
}

/**
 * 全局待审批列表：与审批中心共用 `QUERY_KEYS.approvals` 缓存。
 * - 审批中心允许/拒绝后 invalidate 同一 query key，侧栏与命令面板即时更新；
 * - 2027-01-02：订阅共享工作信号 SSE（`useWorkSignals`，全窗口单连接）——审批创建/解决后
 *   服务端推送快照，立即写入同一 query 缓存，侧栏徽标与命令面板无需等待轮询；
 * - 15s 轮询仍保留作 SSE 断线/重连期间的兜底；
 * - 查询失败时返回空列表（count=0），不影响导航/页面渲染。
 */
export function usePendingApprovals(): PendingApprovalsState {
  const queryClient = useQueryClient();
  const { snapshot } = useWorkSignals(true);
  const query = useQuery({
    queryKey: QUERY_KEYS.approvals,
    queryFn: () => apiGet<ApprovalsPayload>(API.approvals),
    refetchInterval: PENDING_APPROVALS_REFETCH_MS,
    staleTime: 5_000,
  });

  React.useEffect(() => {
    if (!snapshot) return;
    queryClient.setQueryData<ApprovalsPayload>(QUERY_KEYS.approvals, (previous) => {
      if (previous && sameApprovalIds(previous.approvals, snapshot.approvals)) return previous;
      return { approvals: snapshot.approvals };
    });
  }, [snapshot, queryClient]);

  const approvals = query.data?.approvals ?? snapshot?.approvals ?? [];
  return { approvals, count: approvals.length };
}
