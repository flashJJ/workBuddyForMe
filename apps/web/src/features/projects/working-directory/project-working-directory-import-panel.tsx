'use client';

import * as React from 'react';
import type { MessageKey } from '@wbfm/shared/i18n';
import type {
  ProjectWorkingDirectoryImportFailureCode,
  ProjectWorkingDirectoryImportResult,
} from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useProjectWorkingDirectoryImport } from '../use-projects';

const FAILURE_KEYS: Record<ProjectWorkingDirectoryImportFailureCode, MessageKey> = {
  not_found: 'project.workingDirectoryEntries.import.failures.not_found',
  not_file: 'project.workingDirectoryEntries.import.failures.not_file',
  symlink: 'project.workingDirectoryEntries.import.failures.symlink',
  unsupported_type: 'project.workingDirectoryEntries.import.failures.unsupported_type',
  empty: 'project.workingDirectoryEntries.import.failures.empty',
  too_large: 'project.workingDirectoryEntries.import.failures.too_large',
  duplicate: 'project.workingDirectoryEntries.import.failures.duplicate',
  failed: 'project.workingDirectoryEntries.import.failures.failed',
};

export interface KnowledgeBaseOption {
  id: string;
  name: string;
}

interface Props {
  projectId: string;
  knowledgeBases: KnowledgeBaseOption[];
  selectedNames: string[];
  onImported: () => void;
}

/**
 * v7.49：工作目录显式勾选导入知识库面板（仅项目已绑定知识库时可提交；只发送显式文件名）。
 */
export function ProjectWorkingDirectoryImportPanel({
  projectId,
  knowledgeBases,
  selectedNames,
  onImported,
}: Props) {
  const { t } = useI18n();
  const [targetKbId, setTargetKbId] = React.useState(knowledgeBases[0]?.id ?? '');
  const [result, setResult] = React.useState<ProjectWorkingDirectoryImportResult | null>(null);
  const mutation = useProjectWorkingDirectoryImport(projectId);
  const activeKbId = knowledgeBases.some((kb) => kb.id === targetKbId)
    ? targetKbId
    : (knowledgeBases[0]?.id ?? '');

  React.useEffect(() => {
    setResult(null);
  }, [projectId]);

  if (knowledgeBases.length === 0) {
    return (
      <div
        className="space-y-1 rounded-md border border-dashed p-2 text-xs"
        data-testid="project-overview-working-dir-import"
      >
        <p className="font-medium">{t('project.workingDirectoryEntries.import.title')}</p>
        <p
          className="text-muted-foreground"
          data-testid="project-overview-working-dir-import-no-kb"
        >
          {t('project.workingDirectoryEntries.import.noKnowledgeBase')}
        </p>
      </div>
    );
  }

  const single = knowledgeBases.length === 1 ? knowledgeBases[0]! : null;
  const handleSubmit = () => {
    if (!activeKbId || selectedNames.length === 0 || mutation.isPending) return;
    mutation.mutate(
      { knowledgeBaseId: activeKbId, names: selectedNames },
      {
        onSuccess: (data) => {
          setResult(data);
          onImported();
        },
      },
    );
  };

  return (
    <div
      className="space-y-1 rounded-md border p-2 text-xs"
      data-testid="project-overview-working-dir-import"
    >
      <p className="font-medium">{t('project.workingDirectoryEntries.import.title')}</p>
      <p className="text-muted-foreground">{t('project.workingDirectoryEntries.import.note')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-muted-foreground">
          {t('project.workingDirectoryEntries.import.targetLabel')}
        </label>
        {single ? (
          <span data-testid="project-overview-working-dir-import-kb">{single.name}</span>
        ) : (
          <select
            className="rounded border bg-transparent px-1 py-0.5"
            data-testid="project-overview-working-dir-import-kb"
            value={activeKbId}
            onChange={(event) => setTargetKbId(event.target.value)}
          >
            {knowledgeBases.map((kb) => (
              <option key={kb.id} value={kb.id}>
                {kb.name}
              </option>
            ))}
          </select>
        )}
        <Button
          type="button"
          size="sm"
          data-testid="project-overview-working-dir-import-submit"
          disabled={selectedNames.length === 0 || mutation.isPending}
          onClick={handleSubmit}
        >
          {mutation.isPending
            ? t('project.workingDirectoryEntries.import.submitting')
            : t('project.workingDirectoryEntries.import.submit', { count: selectedNames.length })}
        </Button>
      </div>
      {mutation.isError ? (
        <p className="text-warning" data-testid="project-overview-working-dir-import-error">
          {t('project.workingDirectoryEntries.import.error')}
        </p>
      ) : null}
      {result ? (
        <div className="space-y-0.5" data-testid="project-overview-working-dir-import-result">
          <p className="text-muted-foreground">
            {t('project.workingDirectoryEntries.import.resultTitle')}
          </p>
          <ul className="space-y-0.5">
            {result.items.map((item) => (
              <li
                key={item.name}
                className="flex items-center justify-between gap-2"
                data-testid={`project-overview-working-dir-import-result-${item.name}`}
              >
                <span className="truncate">{item.name}</span>
                <span
                  className={
                    item.status === 'queued'
                      ? 'shrink-0 text-muted-foreground'
                      : 'shrink-0 text-warning'
                  }
                >
                  {item.status === 'queued'
                    ? t('project.workingDirectoryEntries.import.success')
                    : item.code
                      ? t(FAILURE_KEYS[item.code])
                      : (item.reason ?? t('project.workingDirectoryEntries.import.failures.failed'))}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
