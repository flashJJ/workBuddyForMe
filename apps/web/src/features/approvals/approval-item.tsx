'use client';

import type { WorkApproval } from '@wbfm/shared';
import { useRouter } from 'next/navigation';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import {
  APPROVAL_EXPIRY_RELATIVE_KEYS,
  describeApprovalExpiry,
  formatApprovalExpiryTime,
} from './approval-expiry';
import { APPROVAL_SOURCE_LABEL_KEYS } from './approval-list-model';

/** 单条待审批卡片（2027-01-02 自 approvals-page 拆出，保持页面与工具栏精简） */
export function ApprovalItem({
  approval,
  resolving,
  nowMs,
  selected,
  busy = false,
  onToggleSelect,
  onResolve,
}: {
  approval: WorkApproval;
  resolving: boolean;
  nowMs: number;
  selected: boolean;
  busy?: boolean;
  onToggleSelect: () => void;
  onResolve: (approval: WorkApproval, action: 'allow' | 'deny') => void | Promise<void>;
}) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const blocked = resolving || busy;
  const expiry = describeApprovalExpiry(approval.expiresAt, nowMs);
  const expiryRelative = expiry.relative
    ? t(
        APPROVAL_EXPIRY_RELATIVE_KEYS[expiry.relative.expired ? 'ago' : 'remaining'][
          expiry.relative.unit
        ],
        { count: expiry.relative.count },
      )
    : null;
  return (
    <li
      className="space-y-2 rounded-lg border bg-ui-card p-4"
      data-testid={`approval-${approval.id}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="checkbox"
          checked={selected}
          onChange={onToggleSelect}
          disabled={blocked}
          aria-label={t('approvals.selectAria', { title: approval.title })}
          data-testid={`approval-select-${approval.id}`}
          className="h-4 w-4 shrink-0 rounded border-input accent-primary"
        />
        <Badge variant={approval.source === 'flow' ? 'info' : 'warning'}>
          {t(APPROVAL_SOURCE_LABEL_KEYS[approval.source])}
        </Badge>
        <span className="text-sm font-medium">{approval.title}</span>
        {approval.permission && <Badge variant="outline">{approval.permission}</Badge>}
      </div>
      {approval.argsSummary && (
        <p className="line-clamp-2 text-xs text-muted-foreground">{approval.argsSummary}</p>
      )}
      {approval.bindingSummary && (
        <p className="line-clamp-2 text-xs text-muted-foreground">
          {t('approvals.binding')}：{approval.bindingSummary}
        </p>
      )}
      {approval.policyReason && (
        <p className="text-xs text-muted-foreground">
          {t('approvals.policyReason')}：{approval.policyReason}
        </p>
      )}
      {approval.actionSummary && (
        <p className="text-xs text-muted-foreground">
          {t('approvals.action')}：{approval.actionSummary}
        </p>
      )}
      {approval.targetSummary && (
        <p className="text-xs text-muted-foreground">
          {t('approvals.target')}：{approval.targetSummary}
        </p>
      )}
      {approval.scopeSummary && (
        <p className="text-xs text-muted-foreground">
          {t('approvals.scope')}：{approval.scopeSummary}
        </p>
      )}
      {expiry.status !== 'none' && (
        <p
          className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground"
          data-testid={`approval-expiry-${approval.id}`}
        >
          <span>
            {t('approvals.expiresAt')}：
            {expiry.absoluteMs != null
              ? formatApprovalExpiryTime(expiry.absoluteMs, locale)
              : approval.expiresAt}
          </span>
          {expiryRelative && <span className="text-[11px]">{expiryRelative}</span>}
          {expiry.status === 'soon' && (
            <Badge variant="warning" size="sm" data-testid={`approval-expiring-badge-${approval.id}`}>
              {t('approvals.expiringSoon')}
            </Badge>
          )}
          {expiry.status === 'expired' && (
            <Badge variant="danger" size="sm" data-testid={`approval-expired-badge-${approval.id}`}>
              {t('approvals.expired')}
            </Badge>
          )}
        </p>
      )}
      {approval.irreversibleHint && (
        <p className="text-xs text-destructive">
          {t('approvals.irreversible')}：{approval.irreversibleHint}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        {approval.runId ? (
          <span className="inline-flex items-center gap-1">
            {t('approvals.run')}:
            <a
              href={`/timeline?scope=task&id=${encodeURIComponent(approval.runId)}`}
              className="text-primary underline-offset-2 hover:underline"
              data-testid={`approval-view-task-${approval.id}`}
            >
              {approval.runId}
            </a>
          </span>
        ) : (
          t('approvals.noContext')
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => void onResolve(approval, 'allow')} disabled={blocked}>
          {resolving ? t('approvals.processing') : t('approvals.allow')}
        </Button>
        <Button
          size="sm"
          variant="destructive"
          onClick={() => void onResolve(approval, 'deny')}
          disabled={blocked}
        >
          {t('approvals.deny')}
        </Button>
        {approval.deepLink && (
          <Button size="sm" variant="outline" onClick={() => router.push(approval.deepLink)}>
            {t('approvals.open')}
          </Button>
        )}
      </div>
    </li>
  );
}
