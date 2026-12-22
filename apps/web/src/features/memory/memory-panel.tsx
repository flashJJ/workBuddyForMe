'use client';

import * as React from 'react';
import type { Memory, MemoryKind, MemoryVerificationStatus } from '@wbfm/shared/types';
import type { MessageKey } from '@wbfm/shared/i18n';
import { useToast } from '@/components/common/toast';
import { useConfirm } from '@/components/common/confirm-dialog';
import { useAssistants, useMemories, useMemoryMutations, useMemoryStats } from '@/lib/hooks/assistant';
import { errorText } from '@/lib/i18n/resolve-error';
import { useI18n } from '@/lib/i18n/use-i18n';
import { MemoryFilters, type MemoryStatusFilter } from './memory-filters';
import { MemoryFormDialog } from './memory-form-dialog';
import { MemoryMergeDialog } from './memory-merge-dialog';
import { MemoryStatsCard } from './memory-stats-card';
import { MemoryRecallTrace } from './tools/memory-recall-trace';
import { StoryLinePanel } from './story-line';
import { MemoryPanelHeader, MemoryPanelList } from './panel/memory-panel-parts';

/** 设置页：长期记忆库管理（搜索/筛选/增改删/清空） */
export function MemoryPanel() {
  const { t } = useI18n();
  const [search, setSearch] = React.useState('');
  const [kind, setKind] = React.useState<'' | MemoryKind>('');
  const [status, setStatus] = React.useState<MemoryStatusFilter>('');
  const [verification, setVerification] = React.useState<'' | MemoryVerificationStatus>('');
  const [from, setFrom] = React.useState('');
  const [to, setTo] = React.useState('');
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<Memory | null>(null);
  const [mergeTarget, setMergeTarget] = React.useState<Memory | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);

  const filter = {
    limit: 200,
    ...(search.trim() ? { search: search.trim() } : {}),
    ...(kind ? { kind } : {}),
    ...(status ? { status } : {}),
    ...(verification ? { verificationStatus: verification } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
  };
  const { data: memories, isLoading, isError, refetch } = useMemories(filter);
  const { data: stats } = useMemoryStats();
  const { data: assistants } = useAssistants();
  const assistantNames = React.useMemo(
    () => new Map((assistants ?? []).map((assistant) => [assistant.id, assistant.name])),
    [assistants],
  );
  const archivedCount = stats?.archived ?? 0;
  const mutations = useMemoryMutations();
  const toast = useToast();
  const confirm = useConfirm();
  // 水合门控：查询态在 SSR 与客户端首帧不一致，直接据此切结构会水合失配（React #418/#422）。
  // 筛选栏是本地状态派生（两帧一致），无需门控。
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);
  const openCreate = () => {
    setEditing(null);
    setDialogOpen(true);
  };
  const openEdit = (memory: Memory) => {
    setEditing(memory);
    setDialogOpen(true);
  };

  // v4.21：治理动作统一走 PATCH；失败内联提示，不阻断列表
  const govern = async (
    memory: Memory,
    body: { pinned?: boolean; weight?: 'up' | 'down'; mergeIds?: string[] },
    fallback: MessageKey,
    success: string,
  ) => {
    setActionError(null);
    try {
      await mutations.update.mutateAsync({ id: memory.id, body });
      toast.success(success);
      return true;
    } catch (error) {
      setActionError(errorText(error, t, { fallback, withDetail: true }));
      return false;
    }
  };

  const mergeMemories = async (ids: string[]) => {
    if (!mergeTarget) return;
    const ok = await govern(
      mergeTarget,
      { mergeIds: ids },
      'memory.mergeFailed',
      t('memory.merged', { count: ids.length }),
    );
    if (ok) setMergeTarget(null);
  };
  // v5.4：规则确认/反驳（确认后才进入系统提示与召回）
  const verifyRule = async (memory: Memory, status: 'confirmed' | 'refuted') => {
    setActionError(null);
    try {
      await mutations.verify.mutateAsync({ id: memory.id, status });
      toast.success(t(status === 'confirmed' ? 'memory.verified' : 'memory.refuted'));
    } catch (error) {
      setActionError(
        errorText(error, t, { fallback: 'memory.verifyFailed', withDetail: true }),
      );
    }
  };
  const remove = async (memory: Memory) => {
    if (
      !(await confirm({
        title: t('memory.deleteTitle'),
        description: t('memory.deleteConfirm', { content: memory.content }),
        confirmText: t('common.actions.delete'),
        danger: true,
      }))
    ) {
      return;
    }
    try {
      await mutations.remove.mutateAsync(memory.id);
      toast.success(t('memory.deleted'));
    } catch {
      toast.error(t('memory.deleteFailed'));
    }
  };
  const clearAll = async () => {
    if (
      !(await confirm({
        title: t('memory.clearTitle'),
        description: t('memory.clearConfirm'),
        confirmText: t('memory.clearConfirmText'),
        danger: true,
      }))
    ) {
      return;
    }
    try {
      const result = await mutations.clear.mutateAsync({});
      toast.success(t('memory.cleared', { count: result.removed }));
    } catch {
      toast.error(t('memory.clearFailed'));
    }
  };
  const clearArchived = async () => {
    if (
      !(await confirm({
        title: t('memory.clearArchivedTitle'),
        description: t('memory.clearArchivedConfirm'),
        confirmText: t('memory.clearArchivedConfirmText'),
        danger: true,
      }))
    ) {
      return;
    }
    try {
      const result = await mutations.clear.mutateAsync({ status: 'archived' });
      toast.success(t('memory.cleared', { count: result.removed }));
    } catch {
      toast.error(t('memory.clearFailed'));
    }
  };
  const pinMemory = (memory: Memory) => {
    void govern(
      memory,
      { pinned: !memory.pinned },
      'memory.pinFailed',
      t(memory.pinned ? 'memory.unpin' : 'memory.pin'),
    );
  };
  const weightMemory = (memory: Memory, direction: 'up' | 'down') => {
    void govern(
      memory,
      { weight: direction },
      'memory.weightFailed',
      t(direction === 'up' ? 'memory.upweight' : 'memory.downweight'),
    );
  };
  return (
    <section className="space-y-3 rounded-lg border bg-ui-card p-4" data-testid="memory-panel">
      <MemoryPanelHeader
        memories={memories ?? []}
        archivedCount={archivedCount}
        clearPending={mutations.clear.isPending}
        onCreate={openCreate}
        onClearArchived={() => void clearArchived()}
        onClearAll={() => void clearAll()}
      />

      <MemoryStatsCard />
      <MemoryRecallTrace />

      <MemoryFilters
        search={search}
        onSearch={setSearch}
        kind={kind}
        onKind={setKind}
        status={status}
        onStatus={setStatus}
        verification={verification}
        onVerification={setVerification}
        from={from}
        onFrom={setFrom}
        to={to}
        onTo={setTo}
      />

      {actionError ? (
        <p className="text-xs text-destructive" role="alert" data-testid="memory-action-error">
          {actionError}
        </p>
      ) : null}
      <MemoryPanelList
        mounted={mounted}
        isLoading={isLoading}
        isError={isError}
        memories={memories}
        onRetry={() => void refetch()}
        onEdit={openEdit}
        onDelete={(memory) => void remove(memory)}
        onPin={pinMemory}
        onWeight={weightMemory}
        onMerge={setMergeTarget}
        onVerify={(memory, status) => void verifyRule(memory, status)}
        deleting={mutations.remove.isPending}
        busy={mutations.update.isPending || mutations.verify.isPending}
        assistantNames={assistantNames}
      />

      <StoryLinePanel />

      <MemoryFormDialog open={dialogOpen} onOpenChange={setDialogOpen} memory={editing} />
      <MemoryMergeDialog
        open={mergeTarget !== null}
        onOpenChange={(open) => {
          if (!open) setMergeTarget(null);
        }}
        target={mergeTarget}
        candidates={memories ?? []}
        onConfirm={mergeMemories}
        busy={mutations.update.isPending}
      />
    </section>
  );
}
