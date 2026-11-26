'use client';

import type { MemoryWorkspaceReview, MemoryWorkspaceReviewAction } from '@wbfm/shared/types';
import type { MessageKey } from '@wbfm/shared/i18n';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState, Spinner } from '@/components/common/state';
import { useToast } from '@/components/common/toast';
import { useConfirm } from '@/components/common/confirm-dialog';
import { useWorkspaceMutations, useWorkspaceReviews } from '@/lib/hooks/assistant';
import { useI18n } from '@/lib/i18n/use-i18n';
import { formatMemoryDate } from '../memory-labels';

function confidenceOf(payload: Record<string, unknown>): number | null {
  const value = payload.confidence;
  return typeof value === 'number' ? value : null;
}

function pathCount(payload: Record<string, unknown>): number {
  const paths = payload.paths;
  return Array.isArray(paths) ? paths.length : 0;
}

/** v5.4：T2 动作永不自动，审批前必须二次确认 */
function isT2(review: MemoryWorkspaceReview): boolean {
  return review.action === 'bulk' || review.action === 'import';
}

const REVIEW_LABELS: Partial<Record<MemoryWorkspaceReviewAction, MessageKey>> = {
  correct: 'memory.workspace.reviewActionCorrect',
  promote: 'memory.workspace.reviewActionPromote',
  refute: 'memory.workspace.reviewActionRefute',
  bulk: 'memory.workspace.reviewActionBulk',
  import: 'memory.workspace.reviewActionImport',
};

/** v5.3 复核队列：T1 低置信与 T2 动作由用户通过/拒绝 */
export function WorkspaceReviews({ assistantId }: { assistantId: string }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const { data: reviews, isLoading, isError } = useWorkspaceReviews(assistantId);
  const mutations = useWorkspaceMutations();

  const resolve = async (id: string, status: 'approved' | 'rejected') => {
    try {
      await mutations.resolveReview.mutateAsync({ id, status });
      toast.success(
        t(status === 'approved' ? 'memory.workspace.reviewApproved' : 'memory.workspace.reviewRejected'),
      );
    } catch {
      toast.error(t('memory.workspace.reviewFailed'));
    }
  };

  const approve = async (review: MemoryWorkspaceReview) => {
    if (isT2(review)) {
      const count = pathCount(review.payload);
      const confirmed = await confirm({
        title: t('memory.workspace.t2ConfirmTitle'),
        description:
          review.action === 'bulk'
            ? t('memory.workspace.t2ConfirmBulk', {
                count,
                target: review.path ?? '',
              })
            : t('memory.workspace.t2ConfirmImport', { count }),
        confirmText: t('memory.workspace.reviewApprove'),
        danger: true,
      });
      if (!confirmed) return;
    }
    await resolve(review.id, 'approved');
  };

  return (
    <section className="space-y-2 rounded-lg border bg-muted/20 p-3" data-testid="workspace-reviews">
      <h3 className="text-sm font-medium">{t('memory.workspace.reviews')}</h3>
      {isLoading && <Spinner />}
      {isError && <p className="text-xs text-destructive">{t('memory.workspace.loadFailed')}</p>}
      {!isLoading && !isError && (reviews ?? []).length === 0 && (
        <EmptyState title={t('memory.workspace.reviewsEmpty')} />
      )}
      <ul className="space-y-2">
        {(reviews ?? []).map((review) => {
          const confidence = confidenceOf(review.payload);
          return (
            <li key={review.id} className="space-y-1 rounded border bg-ui-row p-2">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span className="flex items-center gap-1 text-xs font-medium">
                  {isT2(review) && (
                    <Badge variant="warning" size="sm" data-testid="workspace-review-t2">
                      {t('memory.workspace.reviewT2')}
                    </Badge>
                  )}
                  {t(REVIEW_LABELS[review.action] ?? 'memory.workspace.reviewActionPromote')}
                </span>
                <span className="text-[11px] text-muted-foreground">
                  {confidence !== null
                    ? t('memory.workspace.reviewConfidence', { value: confidence.toFixed(2) })
                    : null}
                  {review.expiresAt
                    ? ` · ${formatMemoryDate(review.expiresAt, locale)}`
                    : null}
                </span>
              </div>
              {review.path ? (
                <p className="truncate text-[11px] text-muted-foreground">{review.path}</p>
              ) : null}
              <div className="flex gap-1">
                <Button
                  type="button"
                  size="sm"
                  disabled={mutations.resolveReview.isPending}
                  onClick={() => void approve(review)}
                >
                  {t('memory.workspace.reviewApprove')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={mutations.resolveReview.isPending}
                  onClick={() => void resolve(review.id, 'rejected')}
                >
                  {t('memory.workspace.reviewReject')}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
