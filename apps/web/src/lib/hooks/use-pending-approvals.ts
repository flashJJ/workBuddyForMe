'use client';

import { useQuery } from '@tanstack/react-query';
import type { WorkApproval } from '@wbfm/shared';
import { apiGet } from '@/lib/api/client';
import { API, QUERY_KEYS } from '@/lib/api/endpoints';

/** 待审批数量轮询间隔（侧栏提醒 / 命令面板共用；审批解决后同缓存失效即时刷新） */
export const PENDING_APPROVALS_REFETCH_MS = 15_000;

interface ApprovalsPayload {
  approvals: WorkApproval[];
}

export interface PendingApprovalsState {
  approvals: WorkApproval[];
  count: number;
}

/**
 * 全局待审批列表：与审批中心共用 `QUERY_KEYS.approvals` 缓存。
 * - 审批中心允许/拒绝后 invalidate 同一 query key，侧栏与命令面板即时更新；
 * - 后台按 15s 轮询兜底覆盖桌宠/外部写入等非本页变更；
 * - 查询失败时返回空列表（count=0），不影响导航/页面渲染。
 */
export function usePendingApprovals(): PendingApprovalsState {
  const query = useQuery({
    queryKey: QUERY_KEYS.approvals,
    queryFn: () => apiGet<ApprovalsPayload>(API.approvals),
    refetchInterval: PENDING_APPROVALS_REFETCH_MS,
    staleTime: 5_000,
  });
  const approvals = query.data?.approvals ?? [];
  return { approvals, count: approvals.length };
}
