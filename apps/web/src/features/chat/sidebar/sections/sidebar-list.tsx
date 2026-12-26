'use client';

import * as React from 'react';
import type { Conversation, ProjectSummary } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/common/state';
import { useI18n } from '@/lib/i18n/use-i18n';
import { groupConversationsByProject } from '@/features/projects';
import type { ConversationActivity } from '../activity';
import { ConversationRow, type ConversationRowActions } from '../conversation-row';
import { ProjectSection } from '../project-section';

interface Props {
  projects: ProjectSummary[];
  conversations: Conversation[];
  activeId: string | null;
  searching: boolean;
  searchResults: Conversation[] | null;
  hasMore: boolean;
  viewMode: 'projects' | 'recent';
  assistantLabels?: Record<string, string>;
  activityByConversation?: Record<string, ConversationActivity>;
  rowActions: ConversationRowActions;
  onDropConversation?: (conversationId: string, projectId: string | null) => void;
  onNewInProject?: (project: ProjectSummary) => void;
  onEditProject?: (project: ProjectSummary) => void;
  onToggleProjectPin?: (project: ProjectSummary) => void;
  onToggleProjectArchive?: (project: ProjectSummary) => void;
  onAssignHistory?: (project: ProjectSummary) => void;
  onViewProject?: (project: ProjectSummary) => void;
  /** v7.47：未分组会话批量 AI 建议入口 */
  onSuggestUngrouped?: () => void;
  onLoadMore?: () => void;
}

/** v7.40：侧栏主体（项目分组 → 未分组；搜索激活时显示跨项目标题匹配 + 所属项目标注） */
export function SidebarList({
  projects,
  conversations,
  activeId,
  searching,
  searchResults,
  hasMore,
  viewMode,
  assistantLabels,
  activityByConversation,
  rowActions,
  onDropConversation,
  onNewInProject,
  onEditProject,
  onToggleProjectPin,
  onToggleProjectArchive,
  onAssignHistory,
  onViewProject,
  onSuggestUngrouped,
  onLoadMore,
}: Props) {
  const { t } = useI18n();
  const projectLabel = (projectId: string | null | undefined): string => {
    if (!projectId) return t('project.ungrouped');
    return (
      projects.find((project) => project.id === projectId)?.name ?? t('chat.sidebar.archivedBadge')
    );
  };
  const readDraggedId = (event: React.DragEvent): string =>
    event.dataTransfer?.getData('application/x-wbfm-conversation') ||
    event.dataTransfer?.getData('text/plain') ||
    '';
  const loadMoreButton = hasMore ? (
    <div className="px-2 pt-2">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="w-full"
        data-testid="conversation-load-more"
        onClick={onLoadMore}
      >
        {t('chat.sidebar.loadMore')}
      </Button>
    </div>
  ) : null;

  if (searching) {
    if (searchResults === null) {
      return <p className="px-2 py-1 text-xs text-muted-foreground">{t('common.actions.loading')}</p>;
    }
    if (searchResults.length === 0) return <EmptyState title={t('chat.sidebar.searchEmpty')} />;
    return (
      <ul className="space-y-0.5" data-testid="conversation-search-results">
        {searchResults.map((conversation) => (
          <li key={conversation.id}>
            <ConversationRow
              conversation={conversation}
              active={conversation.id === activeId}
              assistantLabel={assistantLabels?.[conversation.assistantId]}
              projectLabel={projectLabel(conversation.projectId)}
              activity={activityByConversation?.[conversation.id] ?? null}
              draggable={Boolean(onDropConversation)}
              actions={rowActions}
            />
          </li>
        ))}
      </ul>
    );
  }

  if (projects.length === 0 && conversations.length === 0) {
    return (
      <EmptyState title={t('chat.sidebar.emptyTitle')} description={t('chat.sidebar.emptyDescription')} />
    );
  }

  if (viewMode === 'recent') {
    return (
      <section data-testid="sidebar-recent">
        <div className="flex items-center gap-2 px-2 py-1 text-xs font-medium text-muted-foreground">
          <span className="truncate">{t('chat.sidebar.viewRecent')}</span>
          <span className="ml-auto tabular-nums" data-testid="recent-count">
            {conversations.length}
          </span>
        </div>
        {conversations.length === 0 ? (
          <p className="px-2 py-1 text-xs text-muted-foreground">{t('project.empty')}</p>
        ) : (
          <ul className="space-y-0.5">
            {conversations.map((conversation) => (
              <li key={conversation.id}>
                <ConversationRow
                  conversation={conversation}
                  active={conversation.id === activeId}
                  assistantLabel={assistantLabels?.[conversation.assistantId]}
                  projectLabel={projectLabel(conversation.projectId)}
                  activity={activityByConversation?.[conversation.id] ?? null}
                  draggable={Boolean(onDropConversation)}
                  actions={rowActions}
                />
              </li>
            ))}
          </ul>
        )}
        {loadMoreButton}
      </section>
    );
  }

  const groups = groupConversationsByProject(projects, conversations);
  const showUngrouped = groups.ungrouped.length > 0 || groups.projectGroups.length === 0;
  const ungroupedDropProps = onDropConversation
    ? {
        onDragOver: (event: React.DragEvent) => {
          event.preventDefault();
        },
        onDrop: (event: React.DragEvent) => {
          event.preventDefault();
          const id = readDraggedId(event);
          if (id) onDropConversation(id, null);
        },
      }
    : {};

  return (
    <>
      {groups.projectGroups.map(({ project, conversations: list }) => (
        <ProjectSection
          key={project.id}
          project={project}
          conversations={list}
          activeId={activeId}
          rowActions={rowActions}
          assistantLabels={assistantLabels}
          activityByConversation={activityByConversation}
          onDropConversation={onDropConversation}
          onNewInProject={onNewInProject}
          onEditProject={onEditProject}
          onToggleProjectPin={onToggleProjectPin}
          onToggleProjectArchive={onToggleProjectArchive}
          onAssignHistory={onAssignHistory}
          onViewProject={onViewProject}
        />
      ))}
      {showUngrouped ? (
        <section data-testid="sidebar-ungrouped" {...ungroupedDropProps}>
          <div className="flex items-center gap-2 px-2 py-1 text-xs font-medium text-muted-foreground">
            <span className="truncate">{t('project.ungrouped')}</span>
            <span className="ml-auto tabular-nums" data-testid="ungrouped-count">
              {groups.ungrouped.length}
            </span>
            {onSuggestUngrouped && groups.ungrouped.length > 0 ? (
              <button
                type="button"
                className="shrink-0 rounded px-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                data-testid="ungrouped-suggest-batch"
                onClick={onSuggestUngrouped}
              >
                {t('project.batchSuggest.action')}
              </button>
            ) : null}
          </div>
          {groups.ungrouped.length === 0 ? (
            <p className="px-2 py-1 text-xs text-muted-foreground">{t('project.empty')}</p>
          ) : (
            <ul className="space-y-0.5">
              {groups.ungrouped.map((conversation) => (
                <li key={conversation.id}>
                  <ConversationRow
                    conversation={conversation}
                    active={conversation.id === activeId}
                    assistantLabel={assistantLabels?.[conversation.assistantId]}
                    activity={activityByConversation?.[conversation.id] ?? null}
                    draggable={Boolean(onDropConversation)}
                    actions={rowActions}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
      {loadMoreButton}
    </>
  );
}
