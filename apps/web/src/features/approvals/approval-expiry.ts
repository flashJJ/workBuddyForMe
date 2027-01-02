import type { WorkApproval } from '@wbfm/shared';
import type { Language } from '@wbfm/shared/constants';
import type { MessageKey } from '@wbfm/shared/i18n';

/** 即将到期窗口：1 小时内 */
export const EXPIRY_SOON_WINDOW_MS = 60 * 60 * 1000;

export type ApprovalExpiryStatus = 'none' | 'invalid' | 'expired' | 'soon' | 'normal';
export type ApprovalExpiryFilter = 'all' | 'expired' | 'soon';
export type ApprovalExpiryUnit = 'minute' | 'hour' | 'day';

export interface ApprovalExpiryRelative {
  expired: boolean;
  unit: ApprovalExpiryUnit;
  count: number;
}

export interface ApprovalExpiry {
  status: ApprovalExpiryStatus;
  absoluteMs: number | null;
  remainingMs: number | null;
  relative: ApprovalExpiryRelative | null;
}

export const APPROVAL_EXPIRY_RELATIVE_KEYS: Record<
  'remaining' | 'ago',
  Record<ApprovalExpiryUnit, MessageKey>
> = {
  remaining: {
    minute: 'approvals.expiryRemainingMinutes',
    hour: 'approvals.expiryRemainingHours',
    day: 'approvals.expiryRemainingDays',
  },
  ago: {
    minute: 'approvals.expiryAgoMinutes',
    hour: 'approvals.expiryAgoHours',
    day: 'approvals.expiryAgoDays',
  },
};

function relativeOf(remainingMs: number): ApprovalExpiryRelative {
  const expired = remainingMs <= 0;
  const abs = Math.abs(remainingMs);
  if (abs < 60_000) return { expired, unit: 'minute', count: 1 };
  if (abs < 3_600_000) return { expired, unit: 'minute', count: Math.floor(abs / 60_000) };
  if (abs < 86_400_000) return { expired, unit: 'hour', count: Math.floor(abs / 3_600_000) };
  return { expired, unit: 'day', count: Math.floor(abs / 86_400_000) };
}

/**
 * 到期状态与相对时长：
 * - 缺失 → none；非法时间 → invalid（页面回退原始文本，不显示徽标）；
 * - 已过期（<= now）→ expired；1 小时内 → soon；其余 → normal；
 * - 相对时长按绝对值向下取整（不足 1 分钟按 1 分钟），便于稳定展示。
 */
export function describeApprovalExpiry(expiresAt: string | null, nowMs: number): ApprovalExpiry {
  if (!expiresAt) {
    return { status: 'none', absoluteMs: null, remainingMs: null, relative: null };
  }
  const absoluteMs = Date.parse(expiresAt);
  if (Number.isNaN(absoluteMs)) {
    return { status: 'invalid', absoluteMs: null, remainingMs: null, relative: null };
  }
  const remainingMs = absoluteMs - nowMs;
  const status: ApprovalExpiryStatus =
    remainingMs <= 0 ? 'expired' : remainingMs <= EXPIRY_SOON_WINDOW_MS ? 'soon' : 'normal';
  return { status, absoluteMs, remainingMs, relative: relativeOf(remainingMs) };
}

/** 页头汇总：仅统计即将到期与已过期数量（invalid/normal/none 不计） */
export function countApprovalExpiries(
  approvals: WorkApproval[],
  nowMs: number,
): { soon: number; expired: number } {
  let soon = 0;
  let expired = 0;
  for (const approval of approvals) {
    const { status } = describeApprovalExpiry(approval.expiresAt, nowMs);
    if (status === 'soon') soon += 1;
    else if (status === 'expired') expired += 1;
  }
  return { soon, expired };
}

/** 本地化绝对时间（如 2027年1月2日 20:30 / Jan 2, 2027, 8:30 PM）；Intl 异常时回退 ISO */
export function formatApprovalExpiryTime(absoluteMs: number, locale: Language): string {
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(absoluteMs));
  } catch {
    return new Date(absoluteMs).toISOString();
  }
}
