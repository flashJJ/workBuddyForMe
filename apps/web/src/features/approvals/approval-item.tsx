'use client';

import type { WorkApproval } from '@wbfm/shared';
import { useRouter } from 'next/navigation';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import { APPROVAL_SOURCE_LABEL_KEYS } from './approval-list-model';

/** 单条待审批卡片（2027-01-02 自 approvals-page 拆出，保持页面与工具栏精简） */
export function ApprovalItem({
  approval,
  resolving,
  onResolve,
}: {
  approval: WorkApproval;
  resolving: boolean;
  onResolve: (approval: WorkApproval, action: 'allow' | 'deny') => void | Promise<void>;
}) {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <li
      className="space-y-2 rounded-lg border bg-ui-card p-4"
      data-testid={`approval-${approval.id}`}
    >
      <div className="flex flex-wrap items-center gap-2">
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
      {approval.expiresAt && (
        <p className="text-xs text-muted-foreground">
          {t('approvals.expiresAt')}：{approval.expiresAt}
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
        <Button size="sm" onClick={() => void onResolve(approval, 'allow')} disabled={resolving}>
          {resolving ? t('approvals.processing') : t('approvals.allow')}
        </Button>
        <Button
          size="sm"
          variant="destructive"
          onClick={() => void onResolve(approval, 'deny')}
          disabled={resolving}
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
