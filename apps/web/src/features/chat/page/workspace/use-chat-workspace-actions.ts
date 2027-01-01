'use client';

import * as React from 'react';
import { resolveProjectDefaultAssistantId } from '@wbfm/shared/chat-context';
import type { Assistant, Conversation, ProjectSummary } from '@wbfm/shared/types';
import { useToast } from '@/components/common/toast';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useKnowledgeBases } from '@/lib/hooks/knowledge';
import { buildProjectContextSummary } from '@/features/projects';
import { useChatDeepLink } from '../../hooks/use-chat-deep-link';
import { useConversationActions } from '../use-conversation-actions';
import { buildSidebarProps } from './sidebar-props';
import type { ChatWorkspaceData } from './use-chat-workspace-data';
import { useChatMoveDialog } from './use-chat-move-dialog';
import { useChatProjectActions } from './use-chat-project-actions';
import { useChatSuggestionDialog } from './use-chat-suggestion-dialog';
import { useChatSidebarShortcuts } from './use-chat-sidebar-shortcuts';

export type ChatModalKey = 'share' | 'summary' | 'budget' | 'director';

/** 缺省全局默认知识库空集合（模块级稳定引用，避免 useMemo 依赖每次渲染变化） */
const EMPTY_KNOWLEDGE_BASE_IDS: readonly string[] = [];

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
  /** v7.52：全局默认知识库（settings KV；缺省空集合） */
  globalDefaultKnowledgeBaseIds?: readonly string[];
  /** v7.41：工作区快捷键开关（私聊模式关闭） */
  enabled?: boolean;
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
  const shortcutsEnabled = args.enabled ?? true;
  const toast = useToast();
  const { t } = useI18n();
  const { data: knowledgeBases } = useKnowledgeBases();
  const globalDefaultKnowledgeBaseIds = args.globalDefaultKnowledgeBaseIds ?? EMPTY_KNOWLEDGE_BASE_IDS;
  const {
    projectDialog, openProjectDialog, closeProjectDialog, handleProjectDeleted,
    toggleProjectPin, toggleProjectArchive,
    assignHistoryDialog, openAssignHistory, closeAssignHistory,
    projectOverviewDialog, openProjectOverview, closeProjectOverview,
  } = useChatProjectActions(workspace);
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
    const assistantExists = (id: string) => assistants.some((item) => item.id === id);
    const next = resolveProjectDefaultAssistantId({ project, assistantExists, fallbackAssistantId: assistantId });
    if (next !== assistantId) setAssistantId(next);
  };

  // v7.41：侧栏快捷键（Alt+1/2 视图、Alt+↑/↓ 会话切换、Alt+Shift+N 新对话）
  useChatSidebarShortcuts({
    enabled: shortcutsEnabled,
    view: workspace.sidebarView,
    projects: workspace.projects,
    conversations: workspace.conversations,
    searchText: workspace.searchText,
    searchResults: workspace.searchResults,
    activeId: conversationId,
    setView: workspace.setSidebarView,
    onSelect: selectConversation,
    onNew: newChat,
  });

  /** v7.41：拖拽会话到项目 / 未分组；同项目或找不到会话时忽略 */
  const dropConversation = (conversationId: string, projectId: string | null): void => {
    const target =
      workspace.conversations.find((item) => item.id === conversationId) ??
      (workspace.searchResults ?? []).find((item) => item.id === conversationId);
    if (!target) return;
    if ((target.projectId ?? null) === projectId) return;
    void move({ id: target.id }, projectId);
  };

  const { moveDialog, openMove, closeMove, submitMove } = useChatMoveDialog({
    workspace,
    conversationId,
    currentConversation,
    move,
  });
  const {
    suggestionDialog, openSuggest, closeSuggest, adoptExisting, createAndAdopt,
    batchSuggestionDialog, openSuggestBatch, closeSuggestBatch,
  } = useChatSuggestionDialog({ move });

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
        globalDefaultKnowledgeBaseIds,
      }),
    [activeProject, currentAssistant, assistants, knowledgeBases, globalDefaultKnowledgeBaseIds],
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
    openSuggest,
    openSuggestBatch,
    togglePin,
    toggleArchive,
    openProjectDialog,
    toggleProjectPin,
    toggleProjectArchive,
    dropConversation, openAssignHistory, openProjectOverview,
  });

  return {
    activeProject,
    contextSummary,
    globalDefaultKnowledgeBaseIds,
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
    projectDialog,
    openProjectDialog,
    closeProjectDialog,
    handleProjectDeleted,
    assignHistoryDialog, closeAssignHistory, projectOverviewDialog, closeProjectOverview,
    knowledgeBases: knowledgeBases ?? [],
    moveDialog,
    openMove,
    closeMove,
    submitMove,
    suggestionDialog,
    closeSuggest,
    batchSuggestionDialog,
    closeSuggestBatch,
    adoptExisting,
    createAndAdopt,
    warnMissingMessage,
  };
}

export type ChatWorkspaceActions = ReturnType<typeof useChatWorkspaceActions>;
