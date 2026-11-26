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
import { useToast } from '@/components/common/toast';
import { useConfirm } from '@/components/common/confirm-dialog';
import { useWorkspaceMutations } from '@/lib/hooks/assistant';
import { useI18n } from '@/lib/i18n/use-i18n';

/** v5.4：Markdown 导入入口（单文件或 zip；覆盖需二次确认） */
export function WorkspaceImportDialog({
  assistantId,
  open,
  onOpenChange,
}: {
  assistantId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const mutations = useWorkspaceMutations();
  const [file, setFile] = React.useState<File | null>(null);
  const [target, setTarget] = React.useState<'topics' | 'wiki'>('topics');
  const [conflict, setConflict] = React.useState<'new' | 'overwrite'>('new');
  const [inputKey, setInputKey] = React.useState(0);

  React.useEffect(() => {
    if (open) return;
    setFile(null);
    setTarget('topics');
    setConflict('new');
    setInputKey((value) => value + 1);
  }, [open]);

  const submit = async () => {
    if (!file) return;
    let confirmOverwrite = false;
    if (conflict === 'overwrite') {
      const confirmed = await confirm({
        title: t('memory.workspace.importOverwriteTitle'),
        description: t('memory.workspace.importOverwriteConfirm'),
        confirmText: t('memory.workspace.importOverwrite'),
        danger: true,
      });
      if (!confirmed) return;
      confirmOverwrite = true;
    }
    try {
      const result = await mutations.importMarkdown.mutateAsync({
        assistantId,
        file,
        target,
        conflict,
        confirmOverwrite,
      });
      toast.success(
        t('memory.workspace.importDone', {
          imported: result.imported,
          skipped: result.skipped,
        }),
      );
      onOpenChange(false);
    } catch {
      toast.error(t('memory.workspace.importFailed'));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('memory.workspace.importTitle')}</DialogTitle>
          <DialogDescription>{t('memory.workspace.importHint')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <input
            key={inputKey}
            type="file"
            accept=".md,.zip"
            aria-label={t('memory.workspace.importFile')}
            className="block w-full text-xs"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
          <label className="flex items-center gap-2 text-xs">
            <span className="w-20 text-muted-foreground">
              {t('memory.workspace.importTarget')}
            </span>
            <SimpleSelect
              aria-label={t('memory.workspace.importTarget')}
              className="h-8 w-32"
              value={target}
              onValueChange={(value) => setTarget(value as 'topics' | 'wiki')}
            >
              <option value="topics">{t('memory.workspace.group.topics')}</option>
              <option value="wiki">{t('memory.workspace.group.wiki')}</option>
            </SimpleSelect>
          </label>
          <label className="flex items-center gap-2 text-xs">
            <span className="w-20 text-muted-foreground">
              {t('memory.workspace.importConflict')}
            </span>
            <SimpleSelect
              aria-label={t('memory.workspace.importConflict')}
              className="h-8 w-32"
              value={conflict}
              onValueChange={(value) => setConflict(value as 'new' | 'overwrite')}
            >
              <option value="new">{t('memory.workspace.importConflictNew')}</option>
              <option value="overwrite">{t('memory.workspace.importConflictOverwrite')}</option>
            </SimpleSelect>
          </label>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.actions.cancel')}
          </Button>
          <Button
            type="button"
            disabled={!file || mutations.importMarkdown.isPending}
            onClick={() => void submit()}
          >
            {t('memory.workspace.importSubmit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
