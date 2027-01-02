'use client';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/use-i18n';
import type { ApprovalExpiryFilter } from '../approval-expiry';

const CHIP_CLASS =
  'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';

/**
 * 审批中心页头操作（2027-01-02 自 approvals-page 拆出）：
 * 待审批总数、可点击的「N 项已过期 / 即将到期」筛选按钮（aria-pressed；再次点击取消）、刷新。
 */
export function ApprovalHeaderActions({
  hasData,
  total,
  expired,
  soon,
  expiryFilter,
  onToggleExpiry,
  onRefresh,
}: {
  hasData: boolean;
  total: number;
  expired: number;
  soon: number;
  expiryFilter: ApprovalExpiryFilter;
  onToggleExpiry: (filter: Exclude<ApprovalExpiryFilter, 'all'>) => void;
  onRefresh: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-2">
      {hasData && (
        <Badge variant="warning" data-testid="approvals-count">
          {t('approvals.count', { count: total })}
        </Badge>
      )}
      {expired > 0 && (
        <button
          type="button"
          aria-pressed={expiryFilter === 'expired'}
          title={t('approvals.filterExpiredHint')}
          data-testid="approvals-expired-count"
          onClick={() => onToggleExpiry('expired')}
          className={cn(
            CHIP_CLASS,
            'bg-destructive/10 text-destructive hover:bg-destructive/15',
            expiryFilter === 'expired' && 'ring-2 ring-destructive/50 ring-offset-1',
          )}
        >
          {t('approvals.expiredCount', { count: expired })}
        </button>
      )}
      {soon > 0 && (
        <button
          type="button"
          aria-pressed={expiryFilter === 'soon'}
          title={t('approvals.filterExpiringHint')}
          data-testid="approvals-expiring-count"
          onClick={() => onToggleExpiry('soon')}
          className={cn(
            CHIP_CLASS,
            'bg-warning-background text-warning hover:bg-warning-background/80',
            expiryFilter === 'soon' && 'ring-2 ring-warning/50 ring-offset-1',
          )}
        >
          {t('approvals.expiringCount', { count: soon })}
        </button>
      )}
      <Button variant="outline" size="sm" onClick={onRefresh}>
        {t('approvals.refresh')}
      </Button>
    </div>
  );
}
