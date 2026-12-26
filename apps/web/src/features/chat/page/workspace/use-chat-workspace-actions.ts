'use client';

import * as React from 'react';
import type { Assistant, Conversation, ProjectSummary } from '@wbfm/shared/types';
import { useToast } from '@/components/common/toast';
import { errorText } from '@/lib/i18n/resolve-error';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useKnowledgeBases } from '@/lib/hooks/knowledge';
import { buildProjectContextSummary, useProjectMutations } from '@/features/projects';
import { useChatDeepLink } from '../../hooks/use-chat-deep-link';
import { useConversationActions } from '../use-conversation-actions';
import { buildSidebarProps } from './sidebar-props';
import type { ChatWorkspaceData } from './use-chat-workspace-data';

export type ChatModalKey = 'share' | 'summary' | 'budget' | 'director';

export interface WorkspaceActionsArgs {
  assistantId: string;
  assistants: Assistant[];
  conversationId: string | null;
  currentConversation: Conversation | null;
  workspace: ChatWorkspaceData;
  /** 清空当前流式/草稿（session.reset + 任务模式 + 输入草稿） */
  flushSession: () => void;
  setConversationId: (id: string | null) => void;
  setAssistantId: (id: string) => void;
  deepLinkConversationId: string | null;
}

/**
 * v7.40：对话页工作区动作（项目归属 / 新对话 / 助手切换语义 / 会话与项目操作 / 弹窗状态）。
 * 核心语义：会话列不按助手过滤；切换助手不重置项目；新对话继承当前会话项目否则未分组。
 */
export function useChatWorkspaceActions(args: WorkspaceActionsArgs) {
  const {
    assistantId,
    assistants,
    conversationId,
    currentConversation,
    workspace,
    flushSession,
    setConversationId,
    setAssistantId,
    deepLinkConversationId,
  } = args;
  const toast = useToast();
  const { t } = useI18n();
  const { data: knowledgeBases } = useKnowledgeBases();
  const projectMutations = useProjectMutations();
  const { submitRename, remove, move, togglePin, toggleArchive } = useConversationActions(
    conversationId,
    () => setConversationId(null),
  );
  const [renaming, setRenaming] = React.useState<Conversation | null>(null);
  const [modals, setModals] = React.useState<Record<ChatModalKey, boolean>>({
    share: false,
    summary: false,
    budget: false,
    director: false,
  });
  const [projectDialog, setProjectDialog] = React.useState<{ project: ProjectSummary | null } | null>(null);
  const [moveTarget, setMoveTarget] = React.useState<{ id: string | null; title: string; projectId: string | null } | null>(null);
  const setModal = (key: ChatModalKey, open: boolean) => setModals((prev) => ({ ...prev, [key]: open }));

  React.useEffect(() => {
    if (!assistantId && assistants.length > 0) setAssistantId(assistants[0]!.id);
  }, [assistantId, assistants, setAssistantId]);

  const selectConversation = (id: string) => {
    flushSession();
    setConversationId(id);
    workspace.setPendingProjectId(null);
    const target = workspace.conversations.find((item) => item.id === id);
    if (target?.assistantId && assistants.some((item) => item.id === target.assistantId)) {
      setAssistantId(target.assistantId);
    }
  };

  // v2.6 M4：记忆来源深链（/chat?conversation=&message=）
  useChatDeepLink({
    conversationId: deepLinkConversationId,
    onConversation: (conversation) => {
      setAssistantId(conversation.assistantId);
      selectConversation(conversation.id);
    },
  });

  const newChat = () => {
    // D-6：顶部「新对话」沿用当前会话所属项目，否则未分组
    const projectId = currentConversation ? currentConversation.projectId ?? null : null;
    flushSession();
    setConversationId(null);
    workspace.setPendingProjectId(projectId);
  };

  const switchAssistant = (id: string) => {
    // D-5：切换助手不改项目、不清空侧栏范围；原会话助手归属不变
    const projectId = currentConversation
      ? currentConversation.projectId ?? null
      : workspace.pendingProjectId;
    flushSession();
    setAssistantId(id);
    setConversationId(null);
    workspace.setPendingProjectId(projectId);
  };

  const newChatInProject = (project: ProjectSummary) => {
    flushSession();
    setConversationId(null);
    workspace.setPendingProjectId(project.id);
    if (project.defaultAssistantId && assistants.some((item) => item.id === project.defaultAssistantId)) {
      setAssistantId(project.defaultAssistantId);
    }
  };

  const openMove = (conversation: Conversation | null) => {
    if (conversation) {
      setMoveTarget({ id: conversation.id, title: conversation.title, projectId: conversation.projectId ?? null });
      return;
    }
    if (conversationId) {
      setMoveTarget({
        id: conversationId,
        title: currentConversation?.title ?? '',
        projectId: currentConversation?.projectId ?? null,
      });
      return;
    }
    setMoveTarget({ id: null, title: '', projectId: workspace.pendingProjectId });
  };

  const submitMove = async (projectId: string | null): Promise<boolean> => {
    const target = moveTarget;
    if (!target) return true;
    if (!target.id) {
      workspace.setPendingProjectId(projectId);
      setMoveTarget(null);
      return true;
    }
    const ok = await move({ id: target.id }, projectId);
    if (ok) setMoveTarget(null);
    return ok;
  };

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

  const activeProjectId = currentConversation
    ? currentConversation.projectId ?? null
    : workspace.pendingProjectId;
  const activeProject = activeProjectId
    ? workspace.projects.find((project) => project.id === activeProjectId) ?? null
    : null;
  const currentAssistant = assistants.find((item) => item.id === assistantId) ?? null;
  const contextSummary = React.useMemo(
    () =>
      buildProjectContextSummary({
        project: activeProject,
        assistant: currentAssistant,
        assistants,
        knowledgeBases: knowledgeBases ?? [],
      }),
    [activeProject, currentAssistant, assistants, knowledgeBases],
  );
  const assistantLabels = React.useMemo(
    () => Object.fromEntries(assistants.map((item) => [item.id, item.emoji || item.name])),
    [assistants],
  );
  const warnMissingMessage = React.useCallback(
    () => toast.error(t('memory.sourceMessageMissing')),
    [toast, t],
  );

  const sidebarProps = buildSidebarProps({
    workspace,
    assistantLabels,
    selectConversation,
    newChat,
    newChatInProject,
    setRenaming,
    remove,
    openMove,
    togglePin,
    toggleArchive,
    openProjectDialog,
    toggleProjectPin,
    toggleProjectArchive,
  });

  return {
    activeProject,
    contextSummary,
    projectHeader: {
      project: activeProject,
      projectContext: contextSummary,
      onEditProject: () => openProjectDialog(activeProject),
      onMoveProject: () => openMove(currentConversation),
    },
    headerActions: {
      onShowSummary: () => setModal('summary', true),
      onShare: () => setModal('share', true),
      onShowBudget: () => setModal('budget', true),
      onOpenDirector: () => setModal('director', true),
    },
    sidebarProps,
    projects: workspace.projects,
    selectConversation,
    newChat,
    newChatInProject,
    switchAssistant,
    submitRename,
    remove,
    renaming,
    setRenaming,
    modals,
    setModal,
    projectDialog: { open: Boolean(projectDialog), project: projectDialog?.project ?? null },
    openProjectDialog,
    closeProjectDialog: () => setProjectDialog(null),
    handleProjectDeleted: (id: string) =>
      workspace.setPendingProjectId((prev) => (prev === id ? null : prev)),
    knowledgeBases: knowledgeBases ?? [],
    moveDialog: {
      open: Boolean(moveTarget),
      conversationTitle: moveTarget?.title ?? '',
      currentProjectId: moveTarget?.projectId ?? null,
    },
    openMove,
    closeMove: () => setMoveTarget(null),
    submitMove,
    warnMissingMessage,
  };
}

export type ChatWorkspaceActions = ReturnType<typeof useChatWorkspaceActions>;
