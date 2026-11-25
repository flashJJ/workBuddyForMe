'use client';

import type { MessageKey } from '@wbfm/shared/i18n';
import type { MemoryWorkspaceEvent } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { EmptyState, Spinner } from '@/components/common/state';
import { useToast } from '@/components/common/toast';
import {
  useWorkspaceDigest,
  useWorkspaceEvents,
  useWorkspaceMutations,
  useWorkspaceStats,
} from '@/lib/hooks/assistant';
import { useI18n } from '@/lib/i18n/use-i18n';
import { formatMemoryDate } from '../memory-labels';

const ACTION_KEYS: Record<string, MessageKey> = {
  workspace_create: 'memory.workspace.action.create',
  workspace_update: 'memory.workspace.action.update',
  workspace_delete: 'memory.workspace.action.delete',
  workspace_restore: 'memory.workspace.action.restore',
  workspace_dream_update: 'memory.workspace.action.dreamUpdate',
  workspace_promote_fact: 'memory.workspace.action.promoteFact',
  workspace_review_required: 'memory.workspace.action.reviewRequired',
  workspace_review_approved: 'memory.workspace.action.reviewApproved',
  workspace_review_rejected: 'memory.workspace.action.reviewRejected',
  workspace_auto_approved: 'memory.workspace.action.autoApproved',
  workspace_rolled_back: 'memory.workspace.action.rolledBack',
};

const UNDOABLE = new Set(['workspace_create', 'workspace_update', 'workspace_delete']);

const ACTOR_KEYS: Record<string, MessageKey> = {
  agent: 'memory.workspace.actor.agent',
  dream: 'memory.workspace.actor.dream',
  user: 'memory.workspace.actor.user',
  system: 'memory.workspace.actor.system',
};

function actionLabel(action: string): MessageKey {
  return ACTION_KEYS[action] ?? 'memory.workspace.action.other';
}

/** v5.3 摘要与活动：最近 24h 计数、最近整理、可撤销变更 */
export function WorkspaceDigest({ assistantId }: { assistantId: string }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { data: digest, isLoading, isError } = useWorkspaceDigest(assistantId);
  const { data: stats } = useWorkspaceStats(assistantId);
  const { data: events } = useWorkspaceEvents(assistantId);
  const mutations = useWorkspaceMutations();

  const undo = async (event: MemoryWorkspaceEvent) => {
    try {
      await mutations.undo.mutateAsync({ eventId: event.id });
      toast.success(t('memory.workspace.undone'));
    } catch {
      toast.error(t('memory.workspace.undoFailed'));
    }
  };

  const counts = Object.entries(digest?.counts ?? {});

  return (
    <section className="space-y-2 rounded-lg border bg-muted/20 p-3" data-testid="workspace-digest">
      <h3 className="text-sm font-medium">{t('memory.workspace.digest')}</h3>
      {isLoading && <Spinner />}
      {isError && <p className="text-xs text-destructive">{t('memory.workspace.loadFailed')}</p>}
      {!isLoading && !isError && digest && (
        <div className="space-y-1 text-xs text-muted-foreground">
          {counts.length === 0 ? (
            <p>{t('memory.workspace.digestEmpty')}</p>
          ) : (
            <p className="flex flex-wrap gap-1">
              {counts.map(([action, count]) => (
                <span key={action} className="rounded bg-muted px-1.5 py-0.5">
                  {t(actionLabel(action))} {count}
                </span>
              ))}
            </p>
          )}
          <p>
            {digest.lastDream
              ? t('memory.workspace.digestDream', {
                  date: formatMemoryDate(digest.lastDream.at, locale),
                  actions: digest.lastDream.actions,
                  facts: digest.lastDream.factsPromoted,
                })
              : t('memory.workspace.digestNeverDreamed')}
          </p>
          <p>{t('memory.workspace.digestPending', { count: digest.pendingReviews.length })}</p>
          {stats ? (
            <p className="text-[11px]">
              {t('memory.workspace.statsLine', {
                files: stats.workspaceFiles ?? 0,
                bytes: stats.workspaceBytes ?? 0,
                auto: stats.workspaceAutoApproved ?? 0,
                rolled: stats.workspaceRolledBack ?? 0,
              })}
            </p>
          ) : null}
        </div>
      )}

      <h4 className="text-xs font-medium text-muted-foreground">
        {t('memory.workspace.activity')}
      </h4>
      {(events ?? []).length === 0 ? (
        <EmptyState title={t('memory.workspace.activityEmpty')} />
      ) : (
        <ul className="max-h-56 space-y-1 overflow-auto">
          {(events ?? []).map((event) => (
            <li
              key={event.id}
              className="flex items-center justify-between gap-2 text-xs text-muted-foreground"
            >
              <span className="min-w-0 truncate">
                {t(actionLabel(event.action))} ·{' '}
                {t(ACTOR_KEYS[event.actor] ?? 'memory.workspace.actor.system')} ·{' '}
                {formatMemoryDate(event.createdAt, locale)}
                {event.path ? ` · ${event.path}` : ''}
              </span>
              {UNDOABLE.has(event.action) ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={mutations.undo.isPending}
                  onClick={() => void undo(event)}
                >
                  {t('memory.workspace.undo')}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
