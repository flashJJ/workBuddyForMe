'use client';

import * as React from 'react';
import type { MessageKey } from '@wbfm/shared/i18n';
import type { ProjectSummary, ProjectWorkingDirectoryReason } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import { maskWorkspacePath } from '@/lib/utils/path-mask';
import {
  useProjectWorkingDirectoryStatus,
  type ProjectContextSummary,
} from '@/features/projects';

interface Props {
  project: ProjectSummary | null;
  context: ProjectContextSummary;
  onEditProject: () => void;
  onMove: () => void;
}

const DIR_REASON_KEYS: Record<
  Exclude<ProjectWorkingDirectoryReason, 'unbound'>,
  MessageKey
> = {
  missing: 'project.context.workingDirectoryReasons.missing',
  not_directory: 'project.context.workingDirectoryReasons.not_directory',
  unreadable: 'project.context.workingDirectoryReasons.unreadable',
};

/**
 * v7.40：聊天头部项目区 + 上下文条。
 * 当前项目（可点击编辑）或未分组 + 有效知识库 / 默认助手 / 项目约定标记 + 移动（归入）项目入口。
 */
export function ProjectContextBar({ project, context, onEditProject, onMove }: Props) {
  const { t } = useI18n();
  // v7.42 M3：仅当项目已绑定工作目录时查询可用性（只读 stat，不扫描目录）
  const dirStatus = useProjectWorkingDirectoryStatus(
    project?.id ?? null,
    Boolean(project?.workingDirectory),
  );
  const dirReason =
    project?.workingDirectory &&
    dirStatus.data &&
    dirStatus.data.workingDirectory === project.workingDirectory &&
    !dirStatus.data.available &&
    dirStatus.data.reason &&
    dirStatus.data.reason !== 'unbound'
      ? dirStatus.data.reason
      : null;
  const label = project
    ? `${project.emoji ? `${project.emoji} ` : ''}${project.name}`
    : t('project.ungrouped');
  return (
    <div
      className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pb-2 text-[11px] text-muted-foreground"
      data-testid="chat-project-bar"
    >
      {project ? (
        <button
          type="button"
          className="inline-flex max-w-[12rem] items-center truncate font-medium text-foreground hover:underline"
          title={t('project.editTitle')}
          data-testid="chat-project-open"
          onClick={onEditProject}
        >
          <span className="truncate">{label}</span>
        </button>
      ) : (
        <span className="font-medium text-foreground" data-testid="chat-project-ungrouped">
          {label}
        </span>
      )}
      {project?.archivedAt ? <span>{t('project.archivedBadge')}</span> : null}
      {context.workingDirectory ? (
        <span
          className="max-w-[14rem] truncate"
          title={context.workingDirectory}
          data-testid="project-context-working-dir"
        >
          {t('project.context.workingDirectory', {
            path: maskWorkspacePath(context.workingDirectory),
          })}
        </span>
      ) : null}
      {dirReason ? (
        <span className="text-warning" data-testid="project-context-working-dir-warning">
          {t('project.context.workingDirectoryUnavailableDetail', {
            reason: t(DIR_REASON_KEYS[dirReason]),
          })}
        </span>
      ) : null}
      <span data-testid="project-context-kb">
        {context.knowledgeBaseNames.length > 0
          ? t('project.context.knowledgeBases', {
              names: context.knowledgeBaseNames.join(t('project.listSeparator')),
            })
          : t('project.context.noKnowledgeBases')}
      </span>
      {context.defaultAssistantName ? (
        <span data-testid="project-context-assistant">
          {t('project.context.defaultAssistant', { name: context.defaultAssistantName })}
        </span>
      ) : null}
      {context.hasInstructions ? (
        <span data-testid="project-context-instructions">{t('project.context.instructionsSet')}</span>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="ml-auto h-6 px-2 text-[11px]"
        data-testid="chat-project-move"
        onClick={onMove}
      >
        {project ? t('project.moveAction') : t('project.assignAction')}
      </Button>
    </div>
  );
}
