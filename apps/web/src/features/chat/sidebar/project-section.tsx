'use client';

import * as React from 'react';
import { ChevronDown, ChevronRight, MoreHorizontal, Pin, Plus } from 'lucide-react';
import type { Conversation, ProjectSummary } from '@wbfm/shared/types';
import { useI18n } from '@/lib/i18n/use-i18n';
import type { ConversationActivity } from './activity';
import { ConversationRow, SidebarMenuItem, type ConversationRowActions } from './conversation-row';

interface Props {
  project: ProjectSummary;
  conversations: Conversation[];
  activeId: string | null;
  rowActions: ConversationRowActions;
  assistantLabels?: Record<string, string>;
  activityByConversation?: Record<string, ConversationActivity>;
  onDropConversation?: (conversationId: string, projectId: string | null) => void;
  onNewInProject?: (project: ProjectSummary) => void;
  onEditProject?: (project: ProjectSummary) => void;
  onToggleProjectPin?: (project: ProjectSummary) => void;
  onToggleProjectArchive?: (project: ProjectSummary) => void;
  onAssignHistory?: (project: ProjectSummary) => void;
  onViewProject?: (project: ProjectSummary) => void;
}

const collapseKey = (projectId: string) => `wbfm.chat.sidebar.project.${projectId}.collapsed`;

function readCollapsed(projectId: string): boolean {
  try {
    return window.localStorage.getItem(collapseKey(projectId)) === '1';
  } catch {
    return false;
  }
}

/** v7.40：项目分组（折叠记忆本地；组内会话列表 + 新建对话 + 编辑/置顶/归档菜单） */
export function ProjectSection({
  project,
  conversations,
  activeId,
  rowActions,
  assistantLabels,
  activityByConversation,
  onDropConversation,
  onNewInProject,
  onEditProject,
  onToggleProjectPin,
  onToggleProjectArchive,
  onAssignHistory,
  onViewProject,
}: Props) {
  const { t } = useI18n();
  const [collapsed, setCollapsed] = React.useState<boolean>(() => readCollapsed(project.id));
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [dropActive, setDropActive] = React.useState(false);
  const menuRef = React.useRef<HTMLDivElement | null>(null);
  const activeHere = Boolean(activeId && conversations.some((item) => item.id === activeId));
  const prevActiveHere = React.useRef(activeHere);

  React.useEffect(() => {
    try {
      window.localStorage.setItem(collapseKey(project.id), collapsed ? '1' : '0');
    } catch {
      // 隐私模式下写不进 localStorage 时仅本会话生效
    }
  }, [project.id, collapsed]);

  // 新对话落入本项目（activeId 进入分组）时自动展开，避免新会话被折叠隐藏
  React.useEffect(() => {
    if (activeHere && !prevActiveHere.current && collapsed) setCollapsed(false);
    prevActiveHere.current = activeHere;
  }, [activeHere, collapsed]);

  React.useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as HTMLElement | null)) setMenuOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const count = Math.max(project.conversationCount, conversations.length);
  const runProjectAction = (handler?: (project: ProjectSummary) => void) => {
    setMenuOpen(false);
    handler?.(project);
  };
  const readDraggedId = (event: React.DragEvent): string =>
    event.dataTransfer?.getData('application/x-wbfm-conversation') ||
    event.dataTransfer?.getData('text/plain') ||
    '';
  const dragProps = onDropConversation
    ? {
        onDragOver: (event: React.DragEvent) => {
          event.preventDefault();
          setDropActive(true);
        },
        onDragLeave: () => setDropActive(false),
        onDrop: (event: React.DragEvent) => {
          event.preventDefault();
          setDropActive(false);
          const id = readDraggedId(event);
          if (id) onDropConversation(id, project.id);
        },
      }
    : {};

  return (
    <section
      className={`mb-1 rounded-md ${dropActive ? 'ring-1 ring-primary/50' : ''}`}
      data-testid={`project-section-${project.id}`}
      {...dragProps}
    >
      <div className="group flex items-center gap-0.5 rounded-md px-1 py-1 text-xs font-medium text-muted-foreground">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
          aria-expanded={!collapsed}
          aria-label={t('chat.sidebar.toggleProjectAria', { name: project.name })}
          data-testid={`project-toggle-${project.id}`}
          onClick={() => setCollapsed((value) => !value)}
        >
          {collapsed ? (
            <ChevronRight className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 shrink-0" />
          )}
          {project.emoji ? (
            <span className="shrink-0">{project.emoji}</span>
          ) : (
            <span
              className="h-2 w-2 shrink-0 rounded-full bg-muted-foreground/60"
              style={project.color ? { backgroundColor: project.color } : undefined}
            />
          )}
          <span className="truncate">{project.name}</span>
          {project.pinned ? (
            <Pin className="h-3 w-3 shrink-0" aria-label={t('chat.sidebar.pinnedBadge')} />
          ) : null}
          {project.archivedAt ? (
            <span className="shrink-0 rounded bg-muted px-1 text-[10px]">
              {t('chat.sidebar.archivedBadge')}
            </span>
          ) : null}
          <span className="ml-auto shrink-0 tabular-nums" data-testid={`project-count-${project.id}`}>
            {count}
          </span>
        </button>
        <button
          type="button"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
          aria-label={t('chat.sidebar.newInProjectAria', { name: project.name })}
          title={t('project.newConversationInProject')}
          data-testid={`project-new-${project.id}`}
          onClick={() => onNewInProject?.(project)}
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <div className="relative shrink-0" ref={menuRef}>
          <button
            type="button"
            className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label={t('chat.sidebar.projectMoreAria', { name: project.name })}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            data-testid={`project-more-${project.id}`}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <MoreHorizontal className="h-3.5 w-3.5" />
          </button>
          {menuOpen ? (
            <div
              role="menu"
              aria-label={t('chat.sidebar.projectMoreAria', { name: project.name })}
              className="absolute right-0 top-full z-40 mt-1 w-40 rounded-md border bg-ui-overlay p-1 text-popover-foreground shadow-md"
            >
              {onViewProject ? (
                <SidebarMenuItem
                  label={t('project.overview.menuAction')}
                  testId={`project-overview-${project.id}`}
                  onClick={() => runProjectAction(onViewProject)}
                />
              ) : null}
              <SidebarMenuItem
                label={t('project.editTitle')}
                testId={`project-edit-${project.id}`}
                onClick={() => runProjectAction(onEditProject)}
              />
              <SidebarMenuItem
                label={project.pinned ? t('project.unpin') : t('project.pinned')}
                testId={`project-pin-${project.id}`}
                onClick={() => runProjectAction(onToggleProjectPin)}
              />
              <SidebarMenuItem
                label={project.archivedAt ? t('project.unarchive') : t('project.archive')}
                testId={`project-archive-${project.id}`}
                onClick={() => runProjectAction(onToggleProjectArchive)}
              />
              {onAssignHistory ? (
                <SidebarMenuItem
                  label={t('project.assignHistoryAction')}
                  testId={`project-assign-history-${project.id}`}
                  onClick={() => runProjectAction(onAssignHistory)}
                />
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
      {!collapsed ? (
        conversations.length === 0 ? (
          <p
            className="px-2 py-1 text-xs text-muted-foreground"
            data-testid={`project-empty-${project.id}`}
          >
            {t('project.empty')}
          </p>
        ) : (
          <ul className="space-y-0.5">
            {conversations.map((conversation) => (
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
        )
      ) : null}
    </section>
  );
}
