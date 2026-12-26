'use client';

import type { MessageKey } from '@wbfm/shared/i18n';
import type { ProjectWorkingDirectoryPreviewFailureCode } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useProjectWorkingDirectoryPreview } from '../use-projects';

const FAILURE_KEYS: Record<ProjectWorkingDirectoryPreviewFailureCode, MessageKey> = {
  not_found: 'project.workingDirectoryEntries.preview.failures.not_found',
  not_file: 'project.workingDirectoryEntries.preview.failures.not_file',
  symlink: 'project.workingDirectoryEntries.preview.failures.symlink',
  unsupported_type: 'project.workingDirectoryEntries.preview.failures.unsupported_type',
  too_large: 'project.workingDirectoryEntries.preview.failures.too_large',
  not_text: 'project.workingDirectoryEntries.preview.failures.not_text',
  failed: 'project.workingDirectoryEntries.preview.failures.failed',
};

interface Props {
  projectId: string;
  name: string;
  onClose: () => void;
}

/**
 * v7.50：工作目录顶层文本文件只读预览面板（显式点击后请求；不修改文件 / 不写库 / 不授权）。
 */
export function ProjectWorkingDirectoryPreviewPanel({ projectId, name, onClose }: Props) {
  const { t } = useI18n();
  const previewQuery = useProjectWorkingDirectoryPreview(projectId, name, true);
  const data = previewQuery.data;

  return (
    <div
      className="space-y-1 rounded-md border p-2 text-xs"
      data-testid="project-overview-working-dir-preview-panel"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium" data-testid="project-overview-working-dir-preview-title">
          {t('project.workingDirectoryEntries.preview.title', { name })}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-testid="project-overview-working-dir-preview-close"
          onClick={onClose}
        >
          {t('project.workingDirectoryEntries.preview.hide')}
        </Button>
      </div>
      <p className="text-muted-foreground">{t('project.workingDirectoryEntries.preview.note')}</p>
      {previewQuery.isLoading ? (
        <p className="text-muted-foreground">{t('project.workingDirectoryEntries.preview.loading')}</p>
      ) : previewQuery.isError ? (
        <p className="text-warning" data-testid="project-overview-working-dir-preview-error">
          {t('project.workingDirectoryEntries.preview.error')}
        </p>
      ) : data && !data.available ? (
        <p className="text-warning" data-testid="project-overview-working-dir-preview-error">
          {data.code
            ? t(FAILURE_KEYS[data.code])
            : (data.reason ?? t('project.workingDirectoryEntries.preview.failures.failed'))}
        </p>
      ) : data ? (
        data.content ? (
          <pre
            className="max-h-60 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2 font-mono text-[11px]"
            data-testid="project-overview-working-dir-preview-content"
          >
            {data.content}
          </pre>
        ) : (
          <p
            className="text-muted-foreground"
            data-testid="project-overview-working-dir-preview-empty"
          >
            {t('project.workingDirectoryEntries.preview.empty')}
          </p>
        )
      ) : null}
    </div>
  );
}
