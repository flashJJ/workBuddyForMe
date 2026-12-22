'use client';

import type { Memory } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, Spinner } from '@/components/common/state';
import { useI18n } from '@/lib/i18n/use-i18n';
import { MemoryExportMenu } from '../tools/memory-export-menu';
import { MemoryRow } from '../memory-row';

export interface MemoryPanelHeaderProps {
  memories: Memory[];
  archivedCount: number;
  clearPending: boolean;
  onCreate: () => void;
  onClearArchived: () => void;
  onClearAll: () => void;
}

/** 记忆面板头部操作区（批次 18 从 memory-panel.tsx 外提，守 260 行预警） */
export function MemoryPanelHeader({
  memories,
  archivedCount,
  clearPending,
  onCreate,
  onClearArchived,
  onClearAll,
}: MemoryPanelHeaderProps) {
  const { t } = useI18n();
  return (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">{t('memory.title')}</h2>
          <p className="text-sm text-muted-foreground">
            {t('memory.description')}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <MemoryExportMenu memories={memories} />
          <Button type="button" variant="outline" size="sm" onClick={onCreate}>
            {t('memory.add')}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="memory-clear-archived"
            disabled={archivedCount === 0 || clearPending}
            title={archivedCount === 0 ? t('memory.clearArchivedNone') : undefined}
            onClick={onClearArchived}
          >
            {t('memory.clearArchived')}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="memory-clear"
            disabled={memories.length === 0}
            onClick={onClearAll}
          >
            {t('memory.clear')}
          </Button>
        </div>
      </div>
  );
}

export interface MemoryPanelListProps {
  mounted: boolean;
  isLoading: boolean;
  isError: boolean;
  memories: Memory[] | undefined;
  onRetry: () => void;
  onEdit: (memory: Memory) => void;
  onDelete: (memory: Memory) => void;
  onPin: (memory: Memory) => void;
  onWeight: (memory: Memory, direction: 'up' | 'down') => void;
  onMerge: (memory: Memory) => void;
  onVerify: (memory: Memory, status: 'confirmed' | 'refuted') => void;
  deleting: boolean;
  busy: boolean;
  assistantNames: Map<string, string>;
}

export function MemoryPanelList({
  mounted,
  isLoading,
  isError,
  memories,
  onRetry,
  onEdit,
  onDelete,
  onPin,
  onWeight,
  onMerge,
  onVerify,
  deleting,
  busy,
  assistantNames,
}: MemoryPanelListProps) {
  const { t } = useI18n();
  return (
    <>
      {mounted && isLoading && <Spinner />}
      {mounted && isError && (
        <ErrorState message={t('memory.loadError')} onRetry={onRetry} />
      )}
      {mounted && !isLoading && !isError && memories && (
        <div className="space-y-2" data-testid="memory-list">
          {memories.length === 0 ? (
            <EmptyState
              title={t('memory.empty.title')}
              description={t('memory.empty.description')}
            />
          ) : (
            memories.map((memory) => (
              <MemoryRow
                key={memory.id}
                memory={memory}
                onEdit={() => onEdit(memory)}
                onDelete={() => onDelete(memory)}
                onPin={() => onPin(memory)}
                onWeight={(direction) => onWeight(memory, direction)}
                onMerge={() => onMerge(memory)}
                onVerify={(status) => onVerify(memory, status)}
                deleting={deleting}
                busy={busy}
                assistantNames={assistantNames}
              />
            ))
          )}
        </div>
      )}
    </>
  );
}
