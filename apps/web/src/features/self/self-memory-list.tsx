'use client';

import * as React from 'react';
import type { MessageKey } from '@wbfm/shared/i18n';
import type { SelfMemory, SelfMemoryKind, SelfMemoryStatus } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { EmptyState, Spinner } from '@/components/common/state';
import { useToast } from '@/components/common/toast';
import { useConfirm } from '@/components/common/confirm-dialog';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useSelfMemories, useSelfMutations } from './use-self';

const KIND_KEYS: Record<SelfMemoryKind, MessageKey> = {
  experience: 'self.memories.kinds.experience',
  feeling: 'self.memories.kinds.feeling',
  preference: 'self.memories.kinds.preference',
  promise: 'self.memories.kinds.promise',
  boundary: 'self.memories.kinds.boundary',
  belief: 'self.memories.kinds.belief',
};

const STATUS_KEYS: Record<SelfMemoryStatus, MessageKey> = {
  candidate: 'self.memories.statuses.candidate',
  active: 'self.memories.statuses.active',
  archived: 'self.memories.statuses.archived',
  superseded: 'self.memories.statuses.superseded',
};

/** 自传体记忆列表：按状态筛选，确认候选、提升、归档、彻底忘记 */
export function SelfMemoryList() {
  const { t } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const [status, setStatus] = React.useState<SelfMemoryStatus | ''>('');
  const { data, isLoading, isError, refetch } = useSelfMemories({ status, limit: 50 });
  const { memoryAction, deleteMemory } = useSelfMutations();

  const act = async (memory: SelfMemory, action: 'confirm' | 'promote' | 'archive') => {
    try {
      await memoryAction.mutateAsync({ id: memory.id, action });
      toast.success(
        t(
          action === 'archive'
            ? 'self.memories.archived'
            : action === 'promote'
              ? 'self.memories.promoted'
              : 'self.memories.confirmed',
        ),
      );
    } catch {
      toast.error(t('self.actionFailed'));
    }
  };

  const forget = async (memory: SelfMemory) => {
    const ok = await confirm({
      title: t('self.memories.deleteTitle'),
      description: t('self.memories.deleteConfirm'),
      confirmText: t('self.memories.delete'),
      danger: true,
    });
    if (!ok) return;
    try {
      await deleteMemory.mutateAsync(memory.id);
    } catch {
      toast.error(t('self.actionFailed'));
    }
  };

  const memories = data?.memories ?? [];

  return (
    <div className="space-y-3 rounded-lg border bg-ui-control/40 p-3" data-testid="self-memory-list">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">
          {t('self.memories.title')}
          {data ? <span className="ml-2 text-xs text-muted-foreground">{data.total}</span> : null}
        </p>
        <select
          value={status}
          data-testid="self-memory-filter"
          className="rounded-lg border bg-ui-control px-2 py-1 text-xs"
          onChange={(event) => setStatus(event.target.value as SelfMemoryStatus | '')}
        >
          <option value="">{t('self.memories.filterAll')}</option>
          <option value="candidate">{t('self.memories.statuses.candidate')}</option>
          <option value="active">{t('self.memories.statuses.active')}</option>
          <option value="archived">{t('self.memories.statuses.archived')}</option>
        </select>
      </div>

      {isLoading ? (
        <Spinner />
      ) : isError ? (
        <Button type="button" variant="ghost" size="sm" onClick={() => void refetch()}>
          {t('self.loadError')}
        </Button>
      ) : memories.length === 0 ? (
        <EmptyState title={t('self.memories.empty')} description={t('self.memories.emptyHint')} />
      ) : (
        <ul className="max-h-80 space-y-2 overflow-y-auto">
          {memories.map((memory) => (
            <li
              key={memory.id}
              className="space-y-1 rounded-lg border bg-ui-card p-2 text-sm"
              data-testid="self-memory-row"
            >
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span className="rounded bg-muted px-1.5 py-0.5">{t(KIND_KEYS[memory.kind])}</span>
                <span>{t(STATUS_KEYS[memory.status])}</span>
                <span>{t('self.memories.recall', { count: memory.recallCount })}</span>
              </div>
              <p className="whitespace-pre-wrap">{memory.content}</p>
              <div className="flex flex-wrap gap-1">
                {memory.status === 'candidate' && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      data-testid="self-memory-confirm"
                      disabled={memoryAction.isPending}
                      onClick={() => void act(memory, 'confirm')}
                    >
                      {t('self.memories.confirm')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      data-testid="self-memory-promote"
                      disabled={memoryAction.isPending}
                      onClick={() => void act(memory, 'promote')}
                    >
                      {t('self.memories.promote')}
                    </Button>
                  </>
                )}
                {memory.status !== 'archived' && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    data-testid="self-memory-archive"
                    disabled={memoryAction.isPending}
                    onClick={() => void act(memory, 'archive')}
                  >
                    {t('self.memories.archive')}
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-destructive"
                  data-testid="self-memory-delete"
                  disabled={deleteMemory.isPending}
                  onClick={() => void forget(memory)}
                >
                  {t('self.memories.delete')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
