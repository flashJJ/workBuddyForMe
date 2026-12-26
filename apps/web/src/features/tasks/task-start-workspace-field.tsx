'use client';

import * as React from 'react';
import { FolderOpen, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import { maskWorkspacePath } from '@/lib/utils/path-mask';

interface Props {
  workspacePath: string;
  onWorkspacePathChange: (value: string) => void;
  projectWorkingDirectory: string | null;
}

/** v7.42 M3 / v7.48：任务启动表单工作目录字段（选择 / 清除 / 项目目录快捷填入，不自动授权） */
export function TaskStartWorkspaceField({
  workspacePath,
  onWorkspacePathChange,
  projectWorkingDirectory,
}: Props) {
  const { t } = useI18n();
  const pickDirectory = () => {
    void window.wbfm?.dialog?.pickDirectory?.().then((picked) => {
      if (picked) onWorkspacePathChange(picked);
    });
  };
  return (
    <div className="flex flex-col gap-1">
      <label className="text-xs text-muted-foreground">
        {t('tasks.governance.workspaceLabel')}
      </label>
      <div className="flex gap-2">
        <input
          value={workspacePath}
          onChange={(e) => onWorkspacePathChange(e.target.value)}
          placeholder={t('tasks.governance.workspacePlaceholder')}
          className="h-9 min-w-0 flex-1 rounded-md border bg-ui-control px-3 text-xs"
          aria-label={t('tasks.governance.workspaceAria')}
        />
        {typeof window !== 'undefined' && window.wbfm?.dialog?.pickDirectory ? (
          <Button type="button" variant="outline" size="sm" onClick={pickDirectory}>
            <FolderOpen className="h-4 w-4" />
            {t('tasks.governance.pickWorkspace')}
          </Button>
        ) : null}
        {workspacePath ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => onWorkspacePathChange('')}
            aria-label={t('tasks.governance.clearWorkspace')}
          >
            <X className="h-4 w-4" />
          </Button>
        ) : null}
      </div>
      <p className="text-[11px] text-muted-foreground">{t('tasks.governance.workspaceHint')}</p>
      {projectWorkingDirectory ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="task-use-project-workspace"
            title={projectWorkingDirectory}
            onClick={() => onWorkspacePathChange(projectWorkingDirectory)}
          >
            {t('tasks.governance.useProjectWorkspace')}
          </Button>
          <span data-testid="task-project-workspace-path" title={projectWorkingDirectory}>
            {maskWorkspacePath(projectWorkingDirectory)}
          </span>
          <span>{t('tasks.governance.useProjectWorkspaceHint')}</span>
        </div>
      ) : null}
    </div>
  );
}
