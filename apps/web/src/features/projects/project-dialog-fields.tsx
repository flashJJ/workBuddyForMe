'use client';

import { FolderOpen } from 'lucide-react';
import type { Assistant, KnowledgeBase, ProjectSummary } from '@wbfm/shared/types';
import { PROJECT_INSTRUCTIONS_MAX } from '@wbfm/shared/schemas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SimpleSelect } from '@/components/ui/simple-select';
import { Textarea } from '@/components/ui/textarea';
import { useI18n } from '@/lib/i18n/use-i18n';

export interface ProjectFormValues {
  name: string;
  emoji: string;
  color: string;
  description: string;
  instructions: string;
  workingDirectory: string;
  defaultAssistantId: string;
  knowledgeBaseIds: string[];
  pinned: boolean;
}

export const EMPTY_PROJECT_FORM: ProjectFormValues = {
  name: '',
  emoji: '',
  color: '',
  description: '',
  instructions: '',
  workingDirectory: '',
  defaultAssistantId: '',
  knowledgeBaseIds: [],
  pinned: false,
};

export function projectFormValuesFrom(project: ProjectSummary | null): ProjectFormValues {
  if (!project) return EMPTY_PROJECT_FORM;
  return {
    name: project.name,
    emoji: project.emoji ?? '',
    color: project.color ?? '',
    description: project.description ?? '',
    instructions: project.instructions ?? '',
    workingDirectory: project.workingDirectory ?? '',
    defaultAssistantId: project.defaultAssistantId ?? '',
    knowledgeBaseIds: project.knowledgeBaseIds ?? [],
    pinned: project.pinned,
  };
}

interface Props {
  values: ProjectFormValues;
  onChange: <K extends keyof ProjectFormValues>(key: K, value: ProjectFormValues[K]) => void;
  assistants: Assistant[];
  knowledgeBases: KnowledgeBase[];
}

/** v7.40：项目弹窗字段区（名称 / 图标 / 颜色 / 描述 / 项目约定计数 / 默认助手 / 绑定知识库 / 置顶） */
export function ProjectDialogFields({ values, onChange, assistants, knowledgeBases }: Props) {
  const { t } = useI18n();
  const toggleKnowledgeBase = (id: string) => {
    onChange(
      'knowledgeBaseIds',
      values.knowledgeBaseIds.includes(id)
        ? values.knowledgeBaseIds.filter((item) => item !== id)
        : [...values.knowledgeBaseIds, id],
    );
  };

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="project-name">{t('project.nameLabel')}</Label>
        <Input
          id="project-name"
          value={values.name}
          onChange={(event) => onChange('name', event.target.value)}
          placeholder={t('project.namePlaceholder')}
          maxLength={60}
          required
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="project-emoji">{t('project.emojiLabel')}</Label>
          <Input
            id="project-emoji"
            value={values.emoji}
            onChange={(event) => onChange('emoji', event.target.value)}
            placeholder={t('project.emojiPlaceholder')}
            maxLength={16}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="project-color">{t('project.colorLabel')}</Label>
          <Input
            id="project-color"
            value={values.color}
            onChange={(event) => onChange('color', event.target.value)}
            placeholder={t('project.colorPlaceholder')}
            maxLength={32}
          />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="project-description">{t('project.descriptionLabel')}</Label>
        <Textarea
          id="project-description"
          value={values.description}
          onChange={(event) => onChange('description', event.target.value)}
          placeholder={t('project.descriptionPlaceholder')}
          maxLength={500}
          className="min-h-[60px]"
        />
      </div>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label htmlFor="project-instructions">{t('project.instructionsLabel')}</Label>
          <span className="text-[11px] text-muted-foreground" data-testid="project-instructions-count">
            {t('project.instructionsCount', {
              count: values.instructions.length,
              max: PROJECT_INSTRUCTIONS_MAX,
            })}
          </span>
        </div>
        <Textarea
          id="project-instructions"
          value={values.instructions}
          onChange={(event) => onChange('instructions', event.target.value)}
          placeholder={t('project.instructionsPlaceholder')}
          maxLength={PROJECT_INSTRUCTIONS_MAX}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="project-working-directory">{t('project.workingDirectoryLabel')}</Label>
        <div className="flex gap-2">
          <Input
            id="project-working-directory"
            value={values.workingDirectory}
            onChange={(event) => onChange('workingDirectory', event.target.value)}
            placeholder={t('project.workingDirectoryPlaceholder')}
            maxLength={500}
            data-testid="project-working-directory-input"
          />
          {typeof window !== 'undefined' && window.wbfm?.dialog?.pickDirectory ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="shrink-0"
              data-testid="project-working-directory-pick"
              onClick={() => {
                void window.wbfm?.dialog?.pickDirectory?.().then((picked) => {
                  if (picked) onChange('workingDirectory', picked);
                });
              }}
            >
              <FolderOpen className="h-4 w-4" />
              {t('project.workingDirectoryPick')}
            </Button>
          ) : null}
        </div>
        <p className="text-[11px] text-muted-foreground">{t('project.workingDirectoryHint')}</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="project-default-assistant">{t('project.defaultAssistantLabel')}</Label>
        <SimpleSelect
          id="project-default-assistant"
          data-testid="project-default-assistant"
          className="h-9 w-full"
          value={values.defaultAssistantId}
          onValueChange={(value) => onChange('defaultAssistantId', value)}
        >
          <option value="">{t('project.defaultAssistantNone')}</option>
          {assistants.map((assistant) => (
            <option key={assistant.id} value={assistant.id}>
              {assistant.emoji ? `${assistant.emoji} ` : ''}
              {assistant.name}
            </option>
          ))}
        </SimpleSelect>
      </div>
      <div className="space-y-1.5">
        <Label>{t('project.knowledgeLabel')}</Label>
        {knowledgeBases.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t('project.knowledgeEmpty')}</p>
        ) : (
          <div className="max-h-28 space-y-1 overflow-y-auto rounded-md border p-2">
            {knowledgeBases.map((kb) => (
              <label key={kb.id} className="flex cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={values.knowledgeBaseIds.includes(kb.id)}
                  onChange={() => toggleKnowledgeBase(kb.id)}
                />
                <span className="truncate">{kb.name}</span>
              </label>
            ))}
          </div>
        )}
      </div>
      <label className="flex cursor-pointer items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={values.pinned}
          onChange={(event) => onChange('pinned', event.target.checked)}
        />
        {t('project.pinned')}
      </label>
    </div>
  );
}
