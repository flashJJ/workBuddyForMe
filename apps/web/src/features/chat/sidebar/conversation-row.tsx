'use client';

import * as React from 'react';
import { MoreHorizontal, Pin } from 'lucide-react';
import type { Conversation } from '@wbfm/shared/types';
import { useI18n } from '@/lib/i18n/use-i18n';
import type { ConversationActivity } from './activity';

/** v7.40：会话行操作（缺省项不渲染，兼容只传改名/删除的旧调用） */
export interface ConversationRowActions {
  onSelect: (id: string) => void;
  onRename?: (conversation: Conversation) => void;
  onMove?: (conversation: Conversation) => void;
  /** v7.43：AI 建议归类（仅未归档、未分组工作会话渲染） */
  onSuggestProject?: (conversation: Conversation) => void;
  onTogglePin?: (conversation: Conversation) => void;
  onToggleArchive?: (conversation: Conversation) => void;
  onDelete?: (conversation: Conversation) => void;
}

interface RowMenuItemProps {
  label: string;
  testId?: string;
  danger?: boolean;
  onClick: () => void;
}

/** 侧栏行/分组共用的菜单项（带 role=menuitem） */
export function SidebarMenuItem({ label, testId, danger, onClick }: RowMenuItemProps) {
  return (
    <button
      type="button"
      role="menuitem"
      data-testid={testId}
      onClick={onClick}
      className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs transition-colors hover:bg-muted ${
        danger ? 'text-destructive' : ''
      }`}
    >
      {label}
    </button>
  );
}

interface Props {
  conversation: Conversation;
  active: boolean;
  assistantLabel?: string | null;
  /** 搜索结果里标注所属项目 */
  projectLabel?: string | null;
  /** v7.41：运行中 / 待审批状态点 */
  activity?: ConversationActivity | null;
  /** v7.41：可拖拽到项目 / 未分组（由容器提供放置处理） */
  draggable?: boolean;
  actions: ConversationRowActions;
}

/** v7.40：侧栏会话行（标题、助手徽标、选中态、置顶/归档标记与操作菜单；v7.41 状态点 + 拖拽） */
export function ConversationRow({
  conversation,
  active,
  assistantLabel,
  projectLabel,
  activity,
  draggable,
  actions,
}: Props) {
  const { t } = useI18n();
  const [menuOpen, setMenuOpen] = React.useState(false);
  const menuRef = React.useRef<HTMLDivElement | null>(null);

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

  const run = (handler?: (conversation: Conversation) => void) => {
    setMenuOpen(false);
    handler?.(conversation);
  };

  const handleDragStart = (event: React.DragEvent<HTMLDivElement>) => {
    if (!draggable) return;
    event.dataTransfer?.setData('application/x-wbfm-conversation', conversation.id);
    event.dataTransfer?.setData('text/plain', conversation.id);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  };
  const activityLabel = activity
    ? t(activity === 'approval' ? 'chat.sidebar.statusApproval' : 'chat.sidebar.statusRunning')
    : '';
  const canSuggestProject =
    Boolean(actions.onSuggestProject) &&
    !conversation.projectId &&
    !conversation.archivedAt &&
    (conversation.kind ?? 'work') === 'work';

  return (
    <div
      className={`group flex items-center rounded-md px-2 py-1.5 text-sm ${
        active ? 'bg-accent' : 'hover:bg-accent/50'
      } ${draggable ? 'cursor-grab' : ''}`}
      data-testid={`conversation-row-${conversation.id}`}
      draggable={draggable || undefined}
      onDragStart={handleDragStart}
    >
      {activity ? (
        <span
          className={`mr-1.5 h-2 w-2 shrink-0 rounded-full ${
            activity === 'approval' ? 'bg-warning' : 'bg-primary'
          }`}
          role="img"
          aria-label={activityLabel}
          title={activityLabel}
          data-testid={`conversation-row-status-${conversation.id}`}
          data-status={activity}
        />
      ) : null}
      <button
        type="button"
        className="flex min-w-0 flex-1 items-center gap-1 truncate text-left"
        onClick={() => actions.onSelect(conversation.id)}
        aria-current={active ? 'true' : undefined}
        title={conversation.title}
      >
        {conversation.pinned ? (
          <Pin
            className="h-3 w-3 shrink-0 text-muted-foreground"
            aria-label={t('chat.sidebar.pinnedBadge')}
          />
        ) : null}
        <span className="truncate">{conversation.title}</span>
      </button>
      {projectLabel ? (
        <span
          className="ml-1 max-w-[4.5rem] shrink-0 truncate text-[10px] text-muted-foreground"
          title={projectLabel}
          data-testid={`conversation-row-project-${conversation.id}`}
        >
          {projectLabel}
        </span>
      ) : null}
      {assistantLabel ? (
        <span
          className="ml-1 max-w-[3.5rem] shrink-0 truncate text-[10px] text-muted-foreground"
          title={assistantLabel}
          data-testid={`conversation-row-assistant-${conversation.id}`}
        >
          {assistantLabel}
        </span>
      ) : null}
      {conversation.archivedAt ? (
        <span className="ml-1 shrink-0 rounded bg-muted px-1 text-[10px] text-muted-foreground">
          {t('chat.sidebar.archivedBadge')}
        </span>
      ) : null}
      <div className="relative ml-1 shrink-0" ref={menuRef}>
        <button
          type="button"
          className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
          aria-label={t('chat.sidebar.moreAria', { title: conversation.title })}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          data-testid={`conversation-row-more-${conversation.id}`}
          onClick={() => setMenuOpen((open) => !open)}
        >
          <MoreHorizontal className="h-3.5 w-3.5" />
        </button>
        {menuOpen ? (
          <div
            role="menu"
            aria-label={t('chat.sidebar.moreAria', { title: conversation.title })}
            className="absolute right-0 top-full z-40 mt-1 w-36 rounded-md border bg-ui-overlay p-1 text-popover-foreground shadow-md"
          >
            {actions.onRename ? (
              <SidebarMenuItem
                label={t('common.actions.rename')}
                testId={`conversation-row-rename-${conversation.id}`}
                onClick={() => run(actions.onRename)}
              />
            ) : null}
            {actions.onMove ? (
              <SidebarMenuItem
                label={t('project.moveAction')}
                testId={`conversation-row-move-${conversation.id}`}
                onClick={() => run(actions.onMove)}
              />
            ) : null}
            {canSuggestProject ? (
              <SidebarMenuItem
                label={t('project.suggest.menuAction')}
                testId={`conversation-row-suggest-project-${conversation.id}`}
                onClick={() => run(actions.onSuggestProject)}
              />
            ) : null}
            {actions.onTogglePin ? (
              <SidebarMenuItem
                label={conversation.pinned ? t('project.unpin') : t('project.pinned')}
                testId={`conversation-row-pin-${conversation.id}`}
                onClick={() => run(actions.onTogglePin)}
              />
            ) : null}
            {actions.onToggleArchive ? (
              <SidebarMenuItem
                label={conversation.archivedAt ? t('project.unarchive') : t('project.archive')}
                testId={`conversation-row-archive-${conversation.id}`}
                onClick={() => run(actions.onToggleArchive)}
              />
            ) : null}
            {actions.onDelete ? (
              <SidebarMenuItem
                label={t('common.actions.delete')}
                testId={`conversation-row-delete-${conversation.id}`}
                danger
                onClick={() => run(actions.onDelete)}
              />
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
