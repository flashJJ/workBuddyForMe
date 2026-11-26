'use client';

import * as React from 'react';
import { ChevronDown, ChevronUp, ShieldCheck } from 'lucide-react';
import type { MemoryWorkspaceReviewAction } from '@wbfm/shared/types';
import type { MessageKey } from '@wbfm/shared/i18n';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/common/toast';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useMemoryMutations, usePendingMemory, useWorkspaceMutations } from '@/lib/hooks/assistant';
import { CHAT_CONTENT_MAX_WIDTH } from '../../chat-layout';

const REVIEW_LABELS: Partial<Record<MemoryWorkspaceReviewAction, MessageKey>> = {
  delete: 'memory.workspace.reviewActionDelete',
  correct: 'memory.workspace.reviewActionCorrect',
  promote: 'memory.workspace.reviewActionPromote',
  refute: 'memory.workspace.reviewActionRefute',
};

/**
 * v5.5：对话级「待确认记忆」折叠条。
 * 只承接未验证规则与 T1 复核；T2 高风险动作仍只在复核队列确认。
 */
export function MemoryConfirmBar({
  conversationId,
  streaming,
}: {
  conversationId: string | null;
  streaming: boolean;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [open, setOpen] = React.useState(false);
  const { data, refetch } = usePendingMemory(conversationId, streaming);
  const memory = useMemoryMutations();
  const workspace = useWorkspaceMutations();

  const rules = data?.rules ?? [];
  const reviews = data?.reviews ?? [];
  const total = rules.length + reviews.length;
  if (!conversationId || total === 0) return null;

  const busy = memory.verify.isPending || workspace.resolveReview.isPending;
  const failed = () => toast.error(t('memory.confirm.failed'));

  const verifyRule = async (id: string, status: 'confirmed' | 'refuted') => {
    try {
      await memory.verify.mutateAsync({ id, status });
      await refetch();
    } catch {
      failed();
    }
  };

  const resolveReview = async (id: string, status: 'approved' | 'rejected') => {
    try {
      await workspace.resolveReview.mutateAsync({ assistantId: data!.assistantId, id, status });
      await refetch();
    } catch {
      failed();
    }
  };

  return (
    <div
      data-testid="memory-confirm-bar"
      className={`mx-auto mb-1 w-full ${CHAT_CONTENT_MAX_WIDTH} rounded-lg border bg-muted/40 text-xs`}
    >
      <button
        type="button"
        className="flex w-full items-center gap-1.5 px-3 py-1 text-muted-foreground"
        aria-expanded={open}
        data-testid="memory-confirm-toggle"
        onClick={() => setOpen((value) => !value)}
      >
        <ShieldCheck className="h-3 w-3" />
        {t('memory.confirm.title', { count: total })}
        {open ? (
          <ChevronUp className="ml-auto h-3 w-3" />
        ) : (
          <ChevronDown className="ml-auto h-3 w-3" />
        )}
      </button>
      {open && (
        <ul className="space-y-2 border-t px-3 py-2">
          {rules.map((rule) => (
            <li key={`rule-${rule.id}`} className="space-y-1" data-testid="memory-confirm-rule">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="warning" size="sm">
                  {t('memory.confirm.ruleBadge')}
                </Badge>
                <span className="text-muted-foreground">
                  {t('memory.confirm.confidence', { value: rule.confidence.toFixed(2) })}
                </span>
              </div>
              <p className="break-words">{rule.content}</p>
              {rule.evidence.length > 0 && (
                <p className="break-words text-[11px] text-muted-foreground">
                  {rule.evidence
                    .slice(0, 2)
                    .map((item) => item.excerpt ?? item.refId)
                    .join(' / ')}
                </p>
              )}
              <div className="flex gap-1">
                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  onClick={() => void verifyRule(rule.id, 'confirmed')}
                >
                  {t('memory.confirm.confirmRule')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void verifyRule(rule.id, 'refuted')}
                >
                  {t('memory.confirm.refuteRule')}
                </Button>
              </div>
            </li>
          ))}
          {reviews.map((review) => (
            <li key={`review-${review.id}`} className="space-y-1" data-testid="memory-confirm-review">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="outline" size="sm">
                  {t(REVIEW_LABELS[review.action] ?? 'memory.workspace.reviews')}
                </Badge>
                {review.path ? (
                  <span className="truncate text-[11px] text-muted-foreground">{review.path}</span>
                ) : null}
              </div>
              <p className="break-words text-muted-foreground">{review.summary}</p>
              <div className="flex gap-1">
                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  onClick={() => void resolveReview(review.id, 'approved')}
                >
                  {t('memory.confirm.approve')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void resolveReview(review.id, 'rejected')}
                >
                  {t('memory.confirm.reject')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
