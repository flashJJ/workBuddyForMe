import type { WorkApproval } from '@wbfm/shared';
import type { MessageKey } from '@wbfm/shared/i18n';

export type ApprovalSource = WorkApproval['source'];
export type ApprovalSourceFilterValue = 'all' | ApprovalSource;
export type ApprovalSort = 'default' | 'expiry' | 'newest';

export const APPROVAL_SOURCE_LABEL_KEYS: Record<ApprovalSource, MessageKey> = {
  tool: 'approvals.sourceTool',
  flow: 'approvals.sourceFlow',
  desktop: 'approvals.sourceDesktop',
  subagent: 'approvals.sourceSubagent',
};

export interface ApprovalListQuery {
  source: ApprovalSourceFilterValue;
  query: string;
  sort: ApprovalSort;
}

const SEARCH_FIELDS: ReadonlyArray<keyof WorkApproval> = [
  'id',
  'source',
  'title',
  'tool',
  'permission',
  'argsSummary',
  'bindingSummary',
  'policyReason',
  'actionSummary',
  'targetSummary',
  'scopeSummary',
  'runId',
  'conversationId',
  'irreversibleHint',
];

function searchText(approval: WorkApproval): string {
  return SEARCH_FIELDS.map((field) => approval[field])
    .filter((value): value is string => typeof value === 'string' && value.length > 0)
    .join('\n')
    .toLowerCase();
}

/** 多词 AND 搜索（大小写不敏感）：每个词都需命中标题/工具/参数/绑定/策略/动作/目标/范围/运行与对话 ID 等字段 */
export function matchesApprovalQuery(approval: WorkApproval, query: string): boolean {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  const text = searchText(approval);
  return tokens.every((token) => text.includes(token));
}

function timestampOf(value: string | null): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function compareTimes(a: number | null, b: number | null, newest: boolean): number {
  if (a === null || b === null) {
    if (a === b) return 0;
    return a === null ? 1 : -1;
  }
  return newest ? b - a : a - b;
}

/** 排序：default 保持服务端顺序；expiry 最快到期优先（无有效期/非法时间置后）；newest 最新创建优先（非法时间置后） */
export function sortApprovals(approvals: WorkApproval[], sort: ApprovalSort): WorkApproval[] {
  if (sort === 'default') return approvals;
  const list = [...approvals];
  if (sort === 'expiry') {
    list.sort((a, b) =>
      compareTimes(timestampOf(a.expiresAt), timestampOf(b.expiresAt), false),
    );
  } else {
    list.sort((a, b) => compareTimes(timestampOf(a.createdAt), timestampOf(b.createdAt), true));
  }
  return list;
}

export function countApprovalSources(
  approvals: WorkApproval[],
): Record<ApprovalSource, number> {
  const counts: Record<ApprovalSource, number> = { tool: 0, flow: 0, desktop: 0, subagent: 0 };
  for (const approval of approvals) counts[approval.source] += 1;
  return counts;
}

/** 来源 + 搜索 + 排序组合视图（列表派生，不改变页头待审批总数） */
export function filterAndSortApprovals(
  approvals: WorkApproval[],
  { source, query, sort }: ApprovalListQuery,
): WorkApproval[] {
  const visible = approvals.filter(
    (approval) =>
      (source === 'all' || approval.source === source) && matchesApprovalQuery(approval, query),
  );
  return sortApprovals(visible, sort);
}
