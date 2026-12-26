'use client';

import * as React from 'react';
import type { Assistant, KnowledgeBase, ProjectSummary } from '@wbfm/shared/types';
import { PROJECT_INSTRUCTIONS_MAX } from '@wbfm/shared/schemas';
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
import { useConfirm } from '@/components/common/confirm-dialog';
import { useToast } from '@/components/common/toast';
import { errorText } from '@/lib/i18n/resolve-error';
import { useI18n } from '@/lib/i18n/use-i18n';
import {
  PROJECT_TEMPLATES,
  buildTemplateFormPatch,
  findProjectTemplate,
} from './project-templates';
import { useProjectMutations } from './use-projects';
import {
  EMPTY_PROJECT_FORM,
  ProjectDialogFields,
  projectFormValuesFrom,
  type ProjectFormValues,
} from './project-dialog-fields';

interface Props {
  open: boolean;
  /** null = 新建项目 */
  project: ProjectSummary | null;
  assistants: Assistant[];
  knowledgeBases: KnowledgeBase[];
  onOpenChange: (open: boolean) => void;
  onDeleted?: (id: string) => void;
}

/** v7.40：项目新建 / 编辑（含归档 / 取消归档、二次确认删除：会话移入未分组不删除） */
export function ProjectDialog({
  open,
  project,
  assistants,
  knowledgeBases,
  onOpenChange,
  onDeleted,
}: Props) {
  const { t } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const mutations = useProjectMutations();
  const [values, setValues] = React.useState<ProjectFormValues>(EMPTY_PROJECT_FORM);
  const [archived, setArchived] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [templateId, setTemplateId] = React.useState('');

  React.useEffect(() => {
    if (!open) return;
    setValues(projectFormValuesFrom(project));
    setArchived(Boolean(project?.archivedAt));
    setTemplateId('');
  }, [open, project]);

  const setField = <K extends keyof ProjectFormValues>(key: K, value: ProjectFormValues[K]) =>
    setValues((prev) => ({ ...prev, [key]: value }));

  const handleTemplateChange = (id: string) => {
    setTemplateId(id);
    const template = findProjectTemplate(id);
    if (!template) return;
    setValues((prev) => ({ ...prev, ...buildTemplateFormPatch(template, t) }));
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = values.name.trim();
    if (!name || submitting) return;
    setSubmitting(true);
    const payload = {
      name,
      emoji: values.emoji.trim() || null,
      color: values.color.trim() || null,
      description: values.description.trim(),
      instructions: values.instructions.trim(),
      defaultAssistantId: values.defaultAssistantId || null,
      knowledgeBaseIds: values.knowledgeBaseIds,
      workingDirectory: values.workingDirectory.trim() || null,
      pinned: values.pinned,
    };
    try {
      if (project) {
        await mutations.update.mutateAsync({ id: project.id, patch: payload });
        toast.success(t('project.updated'));
      } else {
        await mutations.create.mutateAsync(payload);
        toast.success(t('project.created'));
      }
      onOpenChange(false);
    } catch (error) {
      toast.error(errorText(error, t, { fallback: 'project.saveFailed' }));
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleArchive = async () => {
    if (!project || submitting) return;
    setSubmitting(true);
    try {
      await mutations.update.mutateAsync({
        id: project.id,
        patch: { archivedAt: archived ? null : new Date().toISOString() },
      });
      setArchived((prev) => !prev);
    } catch (error) {
      toast.error(errorText(error, t, { fallback: 'project.archiveFailed' }));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!project || submitting) return;
    const ok = await confirm({
      title: t('project.deleteTitle'),
      description: t('project.deleteConfirm', { name: project.name }),
      confirmText: t('common.actions.delete'),
      cancelText: t('common.actions.cancel'),
      danger: true,
    });
    if (!ok) return;
    setSubmitting(true);
    try {
      await mutations.remove.mutateAsync(project.id);
      toast.success(t('project.deleted'));
      onDeleted?.(project.id);
      onOpenChange(false);
    } catch (error) {
      toast.error(errorText(error, t, { fallback: 'project.deleteFailed' }));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg" data-testid="project-dialog">
        <DialogHeader>
          <DialogTitle>{project ? t('project.editTitle') : t('project.createTitle')}</DialogTitle>
          <DialogDescription>
            {t('project.instructionsHint', { max: PROJECT_INSTRUCTIONS_MAX })}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-3">
          {!project ? (
            <div className="space-y-1.5">
              <Label htmlFor="project-template">{t('project.templates.label')}</Label>
              <SimpleSelect
                id="project-template"
                data-testid="project-template-select"
                className="h-9 w-full"
                value={templateId}
                onValueChange={handleTemplateChange}
              >
                <option value="">{t('project.templates.none')}</option>
                {PROJECT_TEMPLATES.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.emoji} {t(template.nameKey)}
                  </option>
                ))}
              </SimpleSelect>
              <p className="text-xs text-muted-foreground">{t('project.templates.hint')}</p>
            </div>
          ) : null}
          <ProjectDialogFields
            values={values}
            onChange={setField}
            assistants={assistants}
            knowledgeBases={knowledgeBases}
          />
          <DialogFooter className="gap-2 sm:justify-between">
            <div className="flex flex-wrap gap-2">
              {project ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={submitting}
                    onClick={() => void handleToggleArchive()}
                    data-testid="project-archive-toggle"
                  >
                    {archived ? t('project.unarchive') : t('project.archive')}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={submitting}
                    onClick={() => void handleDelete()}
                    data-testid="project-delete"
                  >
                    {t('project.delete')}
                  </Button>
                </>
              ) : null}
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                {t('common.actions.cancel')}
              </Button>
              <Button type="submit" disabled={submitting || !values.name.trim()}>
                {submitting ? t('common.actions.saving') : t('common.actions.save')}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
