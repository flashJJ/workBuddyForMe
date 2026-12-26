'use client';

import * as React from 'react';
import type { Assistant, ProjectSummary } from '@wbfm/shared/types';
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
import { useToast } from '@/components/common/toast';
import { errorText } from '@/lib/i18n/resolve-error';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useProjectHistoryCandidates, useProjectMutations } from './use-projects';

interface Props {
  open: boolean;
  project: ProjectSummary | null;
  assistants: Assistant[];
  onOpenChange: (open: boolean) => void;
}

/**
 * v7.41：历史会话显式批量归入项目确认弹窗。
 * 仅移动未分组、未归档的工作会话，不覆盖已归属会话，不触碰私聊。
 */
export function AssignHistoryDialog({ open, project, assistants, onOpenChange }: Props) {
  const { t } = useI18n();
  const toast = useToast();
  const mutations = useProjectMutations();
  const candidates = useProjectHistoryCandidates(open && project ? project.id : null, open);
  const [assistantId, setAssistantId] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    if (open) setAssistantId('');
  }, [open, project?.id]);

  const data = candidates.data;
  const assistantName = (id: string) =>
    assistants.find((assistant) => assistant.id === id)?.name ?? id;
  const selectedCount = assistantId
    ? data?.byAssistant.find((row) => row.assistantId === assistantId)?.count ?? 0
    : data?.total ?? 0;
  const pending = submitting || candidates.isLoading;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!project || pending || selectedCount === 0) return;
    setSubmitting(true);
    try {
      const result = await mutations.assignHistory.mutateAsync({
        id: project.id,
        assistantId: assistantId || null,
      });
      toast.success(t('project.assignHistoryDone', { count: result.moved }));
      onOpenChange(false);
    } catch (error) {
      toast.error(errorText(error, t, { fallback: 'project.assignHistoryFailed' }));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" data-testid="assign-history-dialog">
        <DialogHeader>
          <DialogTitle>{t('project.assignHistoryTitle')}</DialogTitle>
          <DialogDescription>
            {t('project.assignHistoryDescription', { name: project?.name ?? '' })}
          </DialogDescription>
        </DialogHeader>
        {candidates.isError ? (
          <p className="text-xs text-destructive" data-testid="assign-history-error">
            {t('project.assignHistoryLoadFailed')}
          </p>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="assign-history-assistant">
                {t('project.assignHistoryAssistantLabel')}
              </Label>
              <SimpleSelect
                id="assign-history-assistant"
                data-testid="assign-history-assistant"
                className="h-9 w-full"
                value={assistantId}
                onValueChange={setAssistantId}
              >
                <option value="">
                  {t('project.assignHistoryAllAssistants', { count: data?.total ?? 0 })}
                </option>
                {(data?.byAssistant ?? []).map((row) => (
                  <option key={row.assistantId} value={row.assistantId}>
                    {t('project.assignHistoryOption', {
                      name: assistantName(row.assistantId),
                      count: row.count,
                    })}
                  </option>
                ))}
              </SimpleSelect>
            </div>
            <p className="text-sm text-muted-foreground" data-testid="assign-history-count">
              {data && data.total > 0
                ? t('project.assignHistoryCount', { count: selectedCount })
                : t('project.assignHistoryEmpty')}
            </p>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                {t('common.actions.cancel')}
              </Button>
              <Button
                type="submit"
                disabled={pending || selectedCount === 0}
                data-testid="assign-history-confirm"
              >
                {pending ? t('common.actions.saving') : t('project.assignHistoryConfirm')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
