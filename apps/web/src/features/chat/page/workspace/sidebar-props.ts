import type * as React from 'react';
import type { Conversation, ProjectSummary } from '@wbfm/shared/types';
import type { ConversationSidebarProps } from '../../sidebar/conversation-sidebar';
import type { ChatWorkspaceData } from './use-chat-workspace-data';

export interface SidebarPropsSources {
  workspace: ChatWorkspaceData;
  assistantLabels: Record<string, string>;
  selectConversation: (id: string) => void;
  newChat: () => void;
  newChatInProject: (project: ProjectSummary) => void;
  setRenaming: React.Dispatch<React.SetStateAction<Conversation | null>>;
  remove: (conversation: { id: string; title: string }) => Promise<void>;
  openMove: (conversation: Conversation | null) => void;
  openSuggest: (conversation: Conversation) => void;
  openSuggestBatch: () => void;
  togglePin: (conversation: Conversation) => Promise<void>;
  toggleArchive: (conversation: Conversation) => Promise<void>;
  openProjectDialog: (project: ProjectSummary | null) => void;
  toggleProjectPin: (project: ProjectSummary) => Promise<void>;
  toggleProjectArchive: (project: ProjectSummary) => Promise<void>;
  /** v7.41：拖拽会话到项目 / 未分组与归入历史会话 */
  dropConversation: (conversationId: string, projectId: string | null) => void;
  openAssignHistory: (project: ProjectSummary) => void;
  openProjectOverview: (project: ProjectSummary) => void;
}

/** v7.40：把工作区数据与动作装配成 ConversationSidebar 属性（页面只传 activeId / disabled） */
export function buildSidebarProps(
  src: SidebarPropsSources,
): Omit<ConversationSidebarProps, 'activeId' | 'disabled'> {
  const { workspace } = src;
  return {
    conversations: workspace.conversations,
    projects: workspace.projects,
    includeArchived: workspace.includeArchived,
    onToggleArchived: workspace.toggleArchived,
    searchText: workspace.searchText,
    onSearchChange: workspace.setSearchText,
    searchResults: workspace.searchResults,
    hasMore: workspace.hasMore,
    onLoadMore: workspace.loadMore,
    viewMode: workspace.sidebarView,
    onViewModeChange: workspace.setSidebarView,
    activityByConversation: workspace.activityByConversation,
    onDropConversation: src.dropConversation,
    onAssignHistory: src.openAssignHistory,
    onViewProject: src.openProjectOverview,
    assistantLabels: src.assistantLabels,
    onSelect: src.selectConversation,
    onNew: src.newChat,
    onRename: src.setRenaming,
    onDelete: (conversation) => void src.remove(conversation),
    onNewInProject: src.newChatInProject,
    onEditProject: src.openProjectDialog,
    onCreateProject: () => src.openProjectDialog(null),
    onToggleProjectPin: (project) => void src.toggleProjectPin(project),
    onToggleProjectArchive: (project) => void src.toggleProjectArchive(project),
    onMove: src.openMove,
    onSuggestProject: src.openSuggest,
    onSuggestUngrouped: src.openSuggestBatch,
    onTogglePin: (conversation) => void src.togglePin(conversation),
    onToggleArchive: (conversation) => void src.toggleArchive(conversation),
  };
}
