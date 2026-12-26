'use client';

import * as React from 'react';
import type { MessageKey } from '@wbfm/shared/i18n';
import type { ProjectWorkingDirectoryEntryType } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useProjectWorkingDirectoryEntries } from './use-projects';

const TYPE_KEYS: Record<ProjectWorkingDirectoryEntryType, MessageKey> = {
  directory: 'project.workingDirectoryEntries.types.directory',
  file: 'project.workingDirectoryEntries.types.file',
  symlink: 'project.workingDirectoryEntries.types.symlink',
  other: 'project.workingDirectoryEntries.types.other',
};

const SIZE_UNITS = ['B', 'KB', 'MB', 'GB'] as const;

function formatSize(size: number | null): string {
  if (size === null || Number.isNaN(size)) return '—';
  if (size < 1024) return `${size} B`;
  let value = size;
  let unit = 0;
  while (value >= 1024 && unit < SIZE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(1)} ${SIZE_UNITS[unit]}`;
}

interface Props {
  projectId: string;
  enabled: boolean;
}

/**
 * v7.46：工作目录顶层条目只读预览（默认收起；点击才查询；不递归 / 不读文件内容 / 不索引 / 不授权）。
 */
export function ProjectWorkingDirectoryEntries({ projectId, enabled }: Props) {
  const { t } = useI18n();
  const [expanded, setExpanded] = React.useState(false);
  React.useEffect(() => {
    setExpanded(false);
  }, [projectId, enabled]);
  const entriesQuery = useProjectWorkingDirectoryEntries(projectId, enabled && expanded);
  const data = entriesQuery.data;

  return (
    <div className="space-y-1" data-testid="project-overview-working-dir-entries-section">
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-testid="project-overview-working-dir-preview"
        onClick={() => setExpanded((value) => !value)}
      >
        {expanded
          ? t('project.workingDirectoryEntries.hide')
          : t('project.workingDirectoryEntries.show')}
      </Button>
      {expanded ? (
        <div
          className="space-y-1 rounded-md border p-2 text-xs"
          data-testid="project-overview-working-dir-entries"
        >
          <p className="text-muted-foreground">{t('project.workingDirectoryEntries.note')}</p>
          {entriesQuery.isLoading ? (
            <p className="text-muted-foreground">{t('project.workingDirectoryEntries.loading')}</p>
          ) : entriesQuery.isError ? (
            <p className="text-warning" data-testid="project-overview-working-dir-entries-error">
              {t('project.workingDirectoryEntries.error')}
            </p>
          ) : data && !data.available ? (
            <p className="text-warning" data-testid="project-overview-working-dir-entries-unavailable">
              {t('project.workingDirectoryEntries.unavailable')}
            </p>
          ) : data && data.entries.length === 0 ? (
            <p className="text-muted-foreground" data-testid="project-overview-working-dir-entries-empty">
              {t('project.workingDirectoryEntries.empty')}
            </p>
          ) : data ? (
            <>
              <ul className="space-y-0.5">
                {data.entries.map((entry) => (
                  <li
                    key={entry.name}
                    className="flex items-center justify-between gap-2"
                    data-testid={`project-overview-working-dir-entry-${entry.name}`}
                  >
                    <span className="truncate">{entry.name}</span>
                    <span className="shrink-0 text-muted-foreground">
                      {t(TYPE_KEYS[entry.type])} · {formatSize(entry.size)}
                    </span>
                  </li>
                ))}
              </ul>
              {data.truncated ? (
                <p
                  className="text-muted-foreground"
                  data-testid="project-overview-working-dir-entries-truncated"
                >
                  {t('project.workingDirectoryEntries.truncated', { count: data.entries.length })}
                </p>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
