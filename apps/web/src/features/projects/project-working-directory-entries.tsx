'use client';

import * as React from 'react';
import type { MessageKey } from '@wbfm/shared/i18n';
import {
  ALLOWED_DOC_EXTENSIONS,
  ALLOWED_TEXT_PREVIEW_EXTENSIONS,
  MAX_WORKING_DIRECTORY_IMPORT_BYTES,
  MAX_WORKING_DIRECTORY_PREVIEW_BYTES,
} from '@wbfm/shared/constants';
import type {
  ProjectWorkingDirectoryEntry,
  ProjectWorkingDirectoryEntryType,
} from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useProjectWorkingDirectoryEntries } from './use-projects';
import {
  ProjectWorkingDirectoryImportPanel,
  type KnowledgeBaseOption,
} from './working-directory/project-working-directory-import-panel';
import { ProjectWorkingDirectoryPreviewPanel } from './working-directory/project-working-directory-preview-panel';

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

/** v7.49：仅顶层普通文件、受支持文档类型且大小 1B–20MB 可显式勾选导入 */
function isSelectableEntry(entry: ProjectWorkingDirectoryEntry): boolean {
  if (entry.type !== 'file' || entry.size === null) return false;
  if (entry.size <= 0 || entry.size > MAX_WORKING_DIRECTORY_IMPORT_BYTES) return false;
  const lower = entry.name.toLowerCase();
  return ALLOWED_DOC_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/** v7.50：仅顶层普通文本文件且 ≤128KB 可显式点击只读预览 */
function isPreviewableEntry(entry: ProjectWorkingDirectoryEntry): boolean {
  if (entry.type !== 'file' || entry.size === null) return false;
  if (entry.size > MAX_WORKING_DIRECTORY_PREVIEW_BYTES) return false;
  const lower = entry.name.toLowerCase();
  return ALLOWED_TEXT_PREVIEW_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

interface Props {
  projectId: string;
  enabled: boolean;
  knowledgeBases: KnowledgeBaseOption[];
}

/**
 * v7.46/v7.49：工作目录顶层条目预览（默认收起；点击才查询）。
 * 预览本身只读；仅显式勾选顶层普通文件并提交时才导入项目已绑定知识库。
 */
export function ProjectWorkingDirectoryEntries({ projectId, enabled, knowledgeBases }: Props) {
  const { t } = useI18n();
  const [expanded, setExpanded] = React.useState(false);
  const [selected, setSelected] = React.useState<string[]>([]);
  const [previewName, setPreviewName] = React.useState<string | null>(null);
  React.useEffect(() => {
    setExpanded(false);
    setSelected([]);
    setPreviewName(null);
  }, [projectId, enabled]);
  const entriesQuery = useProjectWorkingDirectoryEntries(projectId, enabled && expanded);
  const data = entriesQuery.data;
  const canImport = knowledgeBases.length > 0;
  const selectedNames =
    data && canImport
      ? data.entries
          .filter((entry) => selected.includes(entry.name) && isSelectableEntry(entry))
          .map((entry) => entry.name)
      : [];

  const toggleSelected = (name: string) => {
    setSelected((prev) =>
      prev.includes(name) ? prev.filter((item) => item !== name) : [...prev, name],
    );
  };
  const handleToggle = () => {
    if (expanded) {
      setSelected([]);
      setPreviewName(null);
    }
    setExpanded((value) => !value);
  };

  return (
    <div className="space-y-1" data-testid="project-overview-working-dir-entries-section">
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-testid="project-overview-working-dir-preview"
        onClick={handleToggle}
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
            <>
              <p className="text-muted-foreground" data-testid="project-overview-working-dir-entries-empty">
                {t('project.workingDirectoryEntries.empty')}
              </p>
              <ProjectWorkingDirectoryImportPanel
                projectId={projectId}
                knowledgeBases={knowledgeBases}
                selectedNames={selectedNames}
                onImported={() => setSelected([])}
              />
            </>
          ) : data ? (
            <>
              <ul className="space-y-0.5">
                {data.entries.map((entry) => {
                  const selectable = canImport && isSelectableEntry(entry);
                  const previewable = isPreviewableEntry(entry);
                  return (
                    <li
                      key={entry.name}
                      className="flex items-center justify-between gap-2"
                      title={
                        canImport && !selectable
                          ? t('project.workingDirectoryEntries.import.notSelectable')
                          : undefined
                      }
                      data-testid={`project-overview-working-dir-entry-${entry.name}`}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        {selectable ? (
                          <input
                            type="checkbox"
                            className="h-3 w-3 shrink-0"
                            aria-label={t('project.workingDirectoryEntries.import.selectFile', {
                              name: entry.name,
                            })}
                            data-testid={`project-overview-working-dir-select-${entry.name}`}
                            checked={selected.includes(entry.name)}
                            onChange={() => toggleSelected(entry.name)}
                          />
                        ) : null}
                        <span className="truncate">{entry.name}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1">
                        {previewable ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-5 px-1 text-[10px]"
                            data-testid={`project-overview-working-dir-preview-file-${entry.name}`}
                            onClick={() =>
                              setPreviewName((current) =>
                                current === entry.name ? null : entry.name,
                              )
                            }
                          >
                            {previewName === entry.name
                              ? t('project.workingDirectoryEntries.preview.hide')
                              : t('project.workingDirectoryEntries.preview.show')}
                          </Button>
                        ) : null}
                        <span className="text-muted-foreground">
                          {t(TYPE_KEYS[entry.type])} · {formatSize(entry.size)}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ul>
              {data.truncated ? (
                <p
                  className="text-muted-foreground"
                  data-testid="project-overview-working-dir-entries-truncated"
                >
                  {t('project.workingDirectoryEntries.truncated', { count: data.entries.length })}
                </p>
              ) : null}
              {previewName ? (
                <ProjectWorkingDirectoryPreviewPanel
                  projectId={projectId}
                  name={previewName}
                  onClose={() => setPreviewName(null)}
                />
              ) : null}
              <ProjectWorkingDirectoryImportPanel
                projectId={projectId}
                knowledgeBases={knowledgeBases}
                selectedNames={selectedNames}
                onImported={() => setSelected([])}
              />
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
