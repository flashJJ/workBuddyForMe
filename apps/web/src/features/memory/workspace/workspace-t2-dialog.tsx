'use client';

import * as React from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { SimpleSelect } from '@/components/ui/simple-select';
import { Spinner } from '@/components/common/state';
import { useToast } from '@/components/common/toast';
import { useWorkspaceMutations, useWorkspaceTree } from '@/lib/hooks/assistant';
import { useI18n } from '@/lib/i18n/use-i18n';

/** v5.4 T2 入口：批量合并 / 跨助手导入（提交只建复核项，确认前不落盘） */

const RESERVED_PATHS = new Set(['/memory/global.md', '/memory/wiki/index.md']);

export interface T2AssistantOption {
  id: string;
  name: string;
}

export function WorkspaceT2Dialog({
  mode,
  open,
  onOpenChange,
  assistantId,
  assistants,
}: {
  mode: 'bulk' | 'import';
  open: boolean;
  onOpenChange: (open: boolean) => void;
  assistantId: string;
  assistants: T2AssistantOption[];
}) {
  const { t } = useI18n();
  const toast = useToast();
  const mutations = useWorkspaceMutations();
  const [sourceId, setSourceId] = React.useState('');
  const [selected, setSelected] = React.useState<string[]>([]);
  const [targetPath, setTargetPath] = React.useState('');
  const firstSourceId = assistants.find((item) => item.id !== assistantId)?.id ?? '';
  const treeAssistantId = mode === 'import' ? sourceId || null : assistantId;
  const { data: tree, isLoading } = useWorkspaceTree(treeAssistantId);
  const pages = (tree ?? []).filter((item) => !RESERVED_PATHS.has(item.path));

  React.useEffect(() => {
    if (!open) return;
    setSelected([]);
    setTargetPath('');
    setSourceId(firstSourceId);
  }, [open, mode, firstSourceId]);

  React.useEffect(() => {
    if (mode !== 'bulk') return;
    if (targetPath && selected.includes(targetPath)) return;
    setTargetPath(selected[0] ?? '');
  }, [mode, selected, targetPath]);

  const toggle = (path: string) => {
    setSelected((prev) =>
      prev.includes(path) ? prev.filter((item) => item !== path) : [...prev, path],
    );
  };

  const canSubmit =
    mode === 'bulk'
      ? selected.length >= 3 && Boolean(targetPath)
      : selected.length > 0 && Boolean(sourceId);
  const pending =
    mode === 'bulk'
      ? mutations.requestBulkMerge.isPending
      : mutations.requestCrossImport.isPending;

  const submit = async () => {
    try {
      if (mode === 'bulk') {
        await mutations.requestBulkMerge.mutateAsync({
          assistantId,
          paths: selected,
          targetPath,
        });
      } else {
        await mutations.requestCrossImport.mutateAsync({
          assistantId,
          sourceAssistantId: sourceId,
          paths: selected,
        });
      }
      toast.success(t('memory.workspace.t2Submitted'));
      onOpenChange(false);
    } catch {
      toast.error(t('memory.workspace.t2SubmitFailed'));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {t(
              mode === 'bulk'
                ? 'memory.workspace.bulkMergeTitle'
                : 'memory.workspace.crossImportTitle',
            )}
          </DialogTitle>
          <DialogDescription>
            {t(
              mode === 'bulk'
                ? 'memory.workspace.bulkMergeHint'
                : 'memory.workspace.crossImportHint',
            )}
          </DialogDescription>
        </DialogHeader>

        {mode === 'import' && (
          <label className="flex items-center gap-2 text-xs">
            <span className="shrink-0 text-muted-foreground">
              {t('memory.workspace.crossImportSource')}
            </span>
            <SimpleSelect
              aria-label={t('memory.workspace.crossImportSource')}
              className="h-8 w-48"
              value={sourceId}
              onValueChange={(value) => {
                setSourceId(value);
                setSelected([]);
              }}
            >
              {assistants
                .filter((item) => item.id !== assistantId)
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
            </SimpleSelect>
          </label>
        )}

        <div className="max-h-56 space-y-1 overflow-auto rounded border p-2">
          {isLoading && <Spinner />}
          {!isLoading && pages.length === 0 && (
            <p className="text-xs text-muted-foreground">
              {t('memory.workspace.crossImportEmpty')}
            </p>
          )}
          {!isLoading &&
            pages.map((page) => (
              <label key={page.path} className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={selected.includes(page.path)}
                  onChange={() => toggle(page.path)}
                />
                <span className="min-w-0 flex-1 truncate">{page.title}</span>
                <span className="truncate text-[11px] text-muted-foreground">{page.path}</span>
              </label>
            ))}
        </div>

        {mode === 'bulk' && selected.length > 0 && (
          <label className="flex items-center gap-2 text-xs">
            <span className="shrink-0 text-muted-foreground">
              {t('memory.workspace.bulkMergeTarget')}
            </span>
            <SimpleSelect
              aria-label={t('memory.workspace.bulkMergeTarget')}
              className="h-8 w-56"
              value={targetPath}
              onValueChange={setTargetPath}
            >
              {selected.map((path) => (
                <option key={path} value={path}>
                  {path}
                </option>
              ))}
            </SimpleSelect>
          </label>
        )}

        {mode === 'bulk' && selected.length < 3 && (
          <p className="text-xs text-muted-foreground">{t('memory.workspace.bulkMergeMin')}</p>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.actions.cancel')}
          </Button>
          <Button type="button" disabled={!canSubmit || pending} onClick={() => void submit()}>
            {t(
              mode === 'bulk'
                ? 'memory.workspace.bulkMergeSubmit'
                : 'memory.workspace.crossImportSubmit',
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
