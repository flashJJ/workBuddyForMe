'use client';

import * as React from 'react';
import type { ProjectSummary } from '@wbfm/shared/types';
import { useToast } from '@/components/common/toast';
import { errorText } from '@/lib/i18n/resolve-error';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useProjectMutations } from '@/features/projects';
import type { ChatWorkspaceData } from './use-chat-workspace-data';

/**
 * v7.41：对话页项目弹窗与置顶 / 归档 / 归入历史会话动作（从 workspace actions 外提，守 260 行预警）。
 */
export function useChatProjectActions(workspace: ChatWorkspaceData) {
  const toast = useToast();
  const { t } = useI18n();
  const projectMutations = useProjectMutations();
  const [projectDialog, setProjectDialog] = React.useState<{ project: ProjectSummary | null } | null>(null);
  const [assignHistoryTarget, setAssignHistoryTarget] = React.useState<ProjectSummary | null>(null);
  const [overviewProject, setOverviewProject] = React.useState<ProjectSummary | null>(null);

  const openProjectDialog = (project: ProjectSummary | null) => setProjectDialog({ project });

  const toggleProjectPin = async (project: ProjectSummary) => {
    try {
      await projectMutations.update.mutateAsync({ id: project.id, patch: { pinned: !project.pinned } });
    } catch (error) {
      toast.error(errorText(error, t, { fallback: 'project.pinFailed' }));
    }
  };

  const toggleProjectArchive = async (project: ProjectSummary) => {
    const archiving = !project.archivedAt;
    try {
      await projectMutations.update.mutateAsync({
        id: project.id,
        patch: { archivedAt: archiving ? new Date().toISOString() : null },
      });
      if (archiving) workspace.setPendingProjectId((prev) => (prev === project.id ? null : prev));
    } catch (error) {
      toast.error(errorText(error, t, { fallback: 'project.archiveFailed' }));
    }
  };

  return {
    projectDialog: { open: Boolean(projectDialog), project: projectDialog?.project ?? null },
    openProjectDialog,
    closeProjectDialog: () => setProjectDialog(null),
    handleProjectDeleted: (id: string) =>
      workspace.setPendingProjectId((prev) => (prev === id ? null : prev)),
    toggleProjectPin,
    toggleProjectArchive,
    assignHistoryDialog: { open: Boolean(assignHistoryTarget), project: assignHistoryTarget },
    openAssignHistory: (project: ProjectSummary) => setAssignHistoryTarget(project),
    closeAssignHistory: () => setAssignHistoryTarget(null),
    projectOverviewDialog: { open: Boolean(overviewProject), project: overviewProject },
    openProjectOverview: (project: ProjectSummary) => setOverviewProject(project),
    closeProjectOverview: () => setOverviewProject(null),
  };
}
