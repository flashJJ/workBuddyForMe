'use client';

import * as React from 'react';
import type { Assistant, Conversation } from '@wbfm/shared/types';
import {
  AssignHistoryDialog,
  BatchSuggestProjectDialog,
  MoveToProjectDialog,
  ProjectDialog,
  ProjectOverviewDialog,
  SuggestProjectDialog,
} from '@/features/projects';
import { PetDirectorDialog } from '@/features/pet/director';
import { ConversationRenameDialog } from '../../sidebar/conversation-rename-dialog';
import { ConversationShareDialog } from '../../sidebar/conversation-share-dialog';
import { ConversationSummaryDialog } from '../../sidebar/conversation-summary-dialog';
import { ConversationBudgetHost } from '../../sidebar/conversation-budget-host';
import type { ChatWorkspaceActions } from './use-chat-workspace-actions';

interface Props {
  actions: ChatWorkspaceActions;
  assistants: Assistant[];
  conversationId: string | null;
  currentConversation: Conversation | null;
  /** v7.52：当前助手（项目概览派生有效知识库） */
  currentAssistant?: Assistant | null;
}

/**
 * v7.40：对话页弹窗宿主（重命名 / 分享 / 摘要 / 预算 / 导演台 + 项目编辑 / 移动会话）。
 * 从 chat-page 外迁，控制页面行数并集中管理弹窗状态（状态由 workspace actions 持有）。
 */
export function ChatPageDialogs({
  actions,
  assistants,
  conversationId,
  currentConversation,
  currentAssistant = null,
}: Props) {
  return (
    <>
      <ConversationRenameDialog
        conversation={actions.renaming}
        onOpenChange={(open) => {
          if (!open) actions.setRenaming(null);
        }}
        onSubmit={actions.submitRename}
      />
      <ConversationShareDialog
        conversationId={conversationId}
        open={actions.modals.share}
        onOpenChange={(open) => actions.setModal('share', open)}
      />
      <ConversationSummaryDialog
        conversation={currentConversation}
        open={actions.modals.summary}
        onOpenChange={(open) => actions.setModal('summary', open)}
      />
      <ConversationBudgetHost
        conversation={currentConversation}
        open={actions.modals.budget}
        onOpenChange={(open) => actions.setModal('budget', open)}
      />
      <PetDirectorDialog
        open={actions.modals.director}
        onOpenChange={(open) => actions.setModal('director', open)}
      />
      <ProjectDialog
        open={actions.projectDialog.open}
        project={actions.projectDialog.project}
        assistants={assistants}
        knowledgeBases={actions.knowledgeBases}
        onOpenChange={(open) => {
          if (!open) actions.closeProjectDialog();
        }}
        onDeleted={actions.handleProjectDeleted}
      />
      <MoveToProjectDialog
        open={actions.moveDialog.open}
        conversationTitle={actions.moveDialog.conversationTitle}
        currentProjectId={actions.moveDialog.currentProjectId}
        projects={actions.projects}
        onOpenChange={(open) => {
          if (!open) actions.closeMove();
        }}
        onConfirm={actions.submitMove}
      />
      <AssignHistoryDialog
        open={actions.assignHistoryDialog.open}
        project={actions.assignHistoryDialog.project}
        assistants={assistants}
        onOpenChange={(open) => {
          if (!open) actions.closeAssignHistory();
        }}
      />
      <SuggestProjectDialog
        open={actions.suggestionDialog.open}
        conversationId={actions.suggestionDialog.conversationId}
        conversationTitle={actions.suggestionDialog.conversationTitle}
        onOpenChange={(open) => {
          if (!open) actions.closeSuggest();
        }}
        onAdoptExisting={actions.adoptExisting}
        onCreateAndAdopt={actions.createAndAdopt}
      />
      <BatchSuggestProjectDialog
        open={actions.batchSuggestionDialog.open}
        onOpenChange={(open) => {
          if (!open) actions.closeSuggestBatch();
        }}
        onAdoptExisting={actions.adoptExisting}
        onCreateAndAdopt={actions.createAndAdopt}
      />
      <ProjectOverviewDialog
        open={actions.projectOverviewDialog.open}
        project={actions.projectOverviewDialog.project}
        conversations={actions.sidebarProps.conversations}
        assistants={assistants}
        knowledgeBases={actions.knowledgeBases}
        assistant={currentAssistant}
        globalDefaultKnowledgeBaseIds={actions.globalDefaultKnowledgeBaseIds}
        onOpenChange={(open) => {
          if (!open) actions.closeProjectOverview();
        }}
        onEditProject={actions.openProjectDialog}
        onSelectConversation={(id) => {
          actions.closeProjectOverview();
          actions.selectConversation(id);
        }}
      />
    </>
  );
}
