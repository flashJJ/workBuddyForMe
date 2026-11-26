'use client';

import * as React from 'react';
import { Button } from '@/components/ui/button';
import { SimpleSelect } from '@/components/ui/simple-select';
import { EmptyState, Spinner } from '@/components/common/state';
import { useToast } from '@/components/common/toast';
import {
  exportWorkspaceMarkdown,
  useAssistants,
  useWorkspaceMutations,
} from '@/lib/hooks/assistant';
import { useI18n } from '@/lib/i18n/use-i18n';
import { WorkspaceTree } from './workspace-tree';
import { WorkspaceSettingsCard } from './workspace-settings-card';
import { WorkspaceEditor } from './workspace-editor';
import { WorkspaceReviews } from './workspace-reviews';
import { WorkspaceDigest } from './workspace-digest';
import { WorkspaceT2Dialog } from './workspace-t2-dialog';
import { WorkspaceImportDialog } from './workspace-import-dialog';
import { MemoryChangesList } from './memory-changes-list';

/** v5.3 设置页：虚拟记忆工作区（目录/编辑/复核/摘要/撤销/导出） */
export function WorkspacePanel() {
  const { t } = useI18n();
  const toast = useToast();
  const { data: assistants, isLoading } = useAssistants();
  const mutations = useWorkspaceMutations();
  const [assistantId, setAssistantId] = React.useState<string | null>(null);
  const [path, setPath] = React.useState<string | null>(null);
  const [t2Mode, setT2Mode] = React.useState<'bulk' | 'import' | null>(null);
  const [importOpen, setImportOpen] = React.useState(false);
  // 查询态在 SSR 与客户端首帧不一致，据此切结构会水合失配
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);

  React.useEffect(() => {
    if (assistantId && assistants?.some((item) => item.id === assistantId)) return;
    setAssistantId(assistants?.[0]?.id ?? null);
    setPath(null);
  }, [assistants, assistantId]);

  const runDream = async () => {
    try {
      const summary = await mutations.dream.mutateAsync();
      toast.success(
        t('memory.workspace.dreamDone', {
          actions: summary.actions,
          reviews: summary.pendingReviews,
        }),
      );
    } catch {
      toast.error(t('memory.workspace.dreamFailed'));
    }
  };
  const runExport = async () => {
    if (!assistantId) return;
    try {
      await exportWorkspaceMarkdown(assistantId);
    } catch {
      toast.error(t('memory.workspace.exportFailed'));
    }
  };

  return (
    <section className="space-y-3 rounded-lg border bg-ui-card p-4" data-testid="workspace-panel">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">{t('memory.workspace.title')}</h2>
          <p className="max-w-2xl text-sm text-muted-foreground">
            {t('memory.workspace.description')}
          </p>
          <p className="max-w-2xl text-xs text-muted-foreground">
            {t('memory.workspace.privacyNote')}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!assistantId || mutations.dream.isPending}
            onClick={() => void runDream()}
          >
            {mutations.dream.isPending
              ? t('memory.workspace.dreaming')
              : t('memory.workspace.dream')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!assistantId}
            onClick={() => setImportOpen(true)}
          >
            {t('memory.workspace.import')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!assistantId}
            onClick={() => void runExport()}
          >
            {t('memory.workspace.export')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!assistantId}
            onClick={() => setT2Mode('bulk')}
          >
            {t('memory.workspace.bulkMerge')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!assistantId || (assistants?.length ?? 0) < 2}
            onClick={() => setT2Mode('import')}
          >
            {t('memory.workspace.crossImport')}
          </Button>
        </div>
      </div>

      {mounted && isLoading && <Spinner />}
      {mounted && !isLoading && !assistants?.length && (
        <EmptyState title={t('memory.workspace.noAssistant')} />
      )}
      {mounted && assistants && assistants.length > 0 && (
        <>
          <SimpleSelect
            aria-label={t('memory.workspace.assistantAria')}
            className="h-9 w-56"
            value={assistantId ?? ''}
            onValueChange={(value) => {
              setAssistantId(value || null);
              setPath(null);
            }}
          >
            {assistants.map((assistant) => (
              <option key={assistant.id} value={assistant.id}>
                {assistant.name}
              </option>
            ))}
          </SimpleSelect>
          <WorkspaceSettingsCard />
        </>
      )}

      {mounted && assistantId && (
        <>
          <div className="grid gap-3 lg:grid-cols-[240px_minmax(0,1fr)]">
            <WorkspaceTree
              assistantId={assistantId}
              selectedPath={path}
              onSelect={setPath}
            />
            <WorkspaceEditor assistantId={assistantId} path={path} />
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            <WorkspaceReviews assistantId={assistantId} />
            <WorkspaceDigest assistantId={assistantId} />
          </div>
          <MemoryChangesList assistantId={assistantId} onOpenPath={setPath} />
          <WorkspaceT2Dialog
            mode={t2Mode ?? 'bulk'}
            open={t2Mode !== null}
            onOpenChange={(open) => {
              if (!open) setT2Mode(null);
            }}
            assistantId={assistantId}
            assistants={assistants ?? []}
          />
          <WorkspaceImportDialog
            assistantId={assistantId}
            open={importOpen}
            onOpenChange={setImportOpen}
          />
        </>
      )}
    </section>
  );
}
