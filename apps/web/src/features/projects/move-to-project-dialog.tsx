'use client';

import * as React from 'react';
import type { ProjectSummary } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { SimpleSelect } from '@/components/ui/simple-select';
import { useI18n } from '@/lib/i18n/use-i18n';

interface Props {
  open: boolean;
  /** 目标会话标题（仅用于说明文案）；草稿态可传空串 */
  conversationTitle: string;
  currentProjectId: string | null;
  projects: ProjectSummary[];
  submitting?: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (projectId: string | null) => void | boolean | Promise<void | boolean>;
}

/** v7.40：把会话移动到项目（或移出到未分组）；草稿态由页面用于选择新对话归属 */
export function MoveToProjectDialog({
  open,
  conversationTitle,
  currentProjectId,
  projects,
  submitting = false,
  onOpenChange,
  onConfirm,
}: Props) {
  const { t } = useI18n();
  const [selected, setSelected] = React.useState(currentProjectId ?? '');
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (open) setSelected(currentProjectId ?? '');
  }, [open, currentProjectId]);

  const options = projects.filter((project) => !project.archivedAt || project.id === currentProjectId);
  const pending = busy || submitting;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (pending) return;
    setBusy(true);
    try {
      await onConfirm(selected ? selected : null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" data-testid="move-to-project-dialog">
        <DialogHeader>
          <DialogTitle>{t('project.moveTitle')}</DialogTitle>
          <DialogDescription>
            {t('project.moveDescription', { title: conversationTitle || t('project.ungrouped') })}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="move-target-project">{t('project.moveSelectLabel')}</Label>
            <SimpleSelect
              id="move-target-project"
              data-testid="move-target-select"
              className="h-9 w-full"
              value={selected}
              onValueChange={setSelected}
            >
              <option value="">{t('project.ungrouped')}</option>
              {options.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.emoji ? `${project.emoji} ` : ''}
                  {project.name}
                </option>
              ))}
            </SimpleSelect>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t('common.actions.cancel')}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? t('common.actions.saving') : t('common.actions.confirm')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
