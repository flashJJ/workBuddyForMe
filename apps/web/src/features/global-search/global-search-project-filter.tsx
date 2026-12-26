'use client';

import type { ProjectSummary } from '@wbfm/shared/types';
import { SimpleSelect } from '@/components/ui/simple-select';
import { useI18n } from '@/lib/i18n/use-i18n';

interface Props {
  value: string;
  projects: ProjectSummary[];
  onChange: (value: string) => void;
}

/** v7.41：全局检索项目筛选下拉（全部项目 / 未分组 / 各项目） */
export function GlobalSearchProjectFilter({ value, projects, onChange }: Props) {
  const { t } = useI18n();
  if (projects.length === 0) return null;
  return (
    <div className="flex items-center gap-2">
      <label htmlFor="global-search-project" className="text-xs text-muted-foreground">
        {t('chatMessages.search.projectFilterLabel')}
      </label>
      <SimpleSelect
        id="global-search-project"
        data-testid="global-search-project-filter"
        className="h-8 w-48"
        value={value}
        onValueChange={onChange}
      >
        <option value="">{t('chatMessages.search.projectFilterAll')}</option>
        <option value="none">{t('chatMessages.search.projectFilterNone')}</option>
        {projects.map((project) => (
          <option key={project.id} value={project.id}>
            {project.emoji ? `${project.emoji} ` : ''}
            {project.name}
          </option>
        ))}
      </SimpleSelect>
    </div>
  );
}
