'use client';

import { Button } from '@/components/ui/button';
import { EmptyState, Spinner } from '@/components/common/state';
import { useToast } from '@/components/common/toast';
import { useWorkspaceMutations, useWorkspaceReviews } from '@/lib/hooks/assistant';
import { useI18n } from '@/lib/i18n/use-i18n';
import { formatMemoryDate } from '../memory-labels';

function confidenceOf(payload: Record<string, unknown>): number | null {
  const value = payload.confidence;
  return typeof value === 'number' ? value : null;
}

/** v5.3 复核队列：T1 低置信与 T2 动作由用户通过/拒绝 */
export function WorkspaceReviews({ assistantId }: { assistantId: string }) {
  const { t, locale } = useI18n();
  const toast = useToast();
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
                <span className="text-xs font-medium">
                  {t(
                    review.action === 'correct'
                      ? 'memory.workspace.reviewActionCorrect'
                      : 'memory.workspace.reviewActionPromote',
                  )}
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
                  onClick={() => void resolve(review.id, 'approved')}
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
