import type { MessageKey, MessageVars } from '@wbfm/shared/i18n';
import type { ProjectFormValues } from './project-dialog-fields';

/** v7.44：项目模板仅作表单预填，不创建项目 / 会话，不绑定助手或知识库，不授予权限 */
export type ProjectTemplateId = 'paper' | 'client' | 'content' | 'study';

export interface ProjectTemplate {
  id: ProjectTemplateId;
  emoji: string;
  nameKey: MessageKey;
  descriptionKey: MessageKey;
  instructionsKey: MessageKey;
}

export type TranslateFn = (key: MessageKey, vars?: MessageVars) => string;

export const PROJECT_TEMPLATES: readonly ProjectTemplate[] = [
  {
    id: 'paper',
    emoji: '📚',
    nameKey: 'project.templates.options.paper.name',
    descriptionKey: 'project.templates.options.paper.description',
    instructionsKey: 'project.templates.options.paper.instructions',
  },
  {
    id: 'client',
    emoji: '📦',
    nameKey: 'project.templates.options.client.name',
    descriptionKey: 'project.templates.options.client.description',
    instructionsKey: 'project.templates.options.client.instructions',
  },
  {
    id: 'content',
    emoji: '🎬',
    nameKey: 'project.templates.options.content.name',
    descriptionKey: 'project.templates.options.content.description',
    instructionsKey: 'project.templates.options.content.instructions',
  },
  {
    id: 'study',
    emoji: '🎓',
    nameKey: 'project.templates.options.study.name',
    descriptionKey: 'project.templates.options.study.description',
    instructionsKey: 'project.templates.options.study.instructions',
  },
];

export function findProjectTemplate(id: string): ProjectTemplate | undefined {
  return PROJECT_TEMPLATES.find((template) => template.id === id);
}

export function buildTemplateFormPatch(
  template: ProjectTemplate,
  t: TranslateFn,
): Pick<ProjectFormValues, 'name' | 'emoji' | 'description' | 'instructions'> {
  return {
    name: t(template.nameKey),
    emoji: template.emoji,
    description: t(template.descriptionKey),
    instructions: t(template.instructionsKey),
  };
}
