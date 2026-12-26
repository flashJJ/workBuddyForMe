'use client';

import * as React from 'react';
import { FolderPlus, PanelLeftClose, PanelLeftOpen, Plus, Search, X } from 'lucide-react';
import type { Conversation, ProjectSummary } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useCollapsiblePanel } from '@/lib/hooks/use-collapsible-panel';
import { ShortcutHint } from '@/features/shortcuts';
import type { ConversationRowActions } from './conversation-row';
import { SidebarList } from './sections/sidebar-list';

export interface ConversationSidebarProps {
  conversations: Conversation[];
  projects?: ProjectSummary[];
  activeId: string | null;
  disabled?: boolean;
  /** v7.40：侧栏默认隐藏已归档，可由开关切换 */
  includeArchived?: boolean;
  onToggleArchived?: () => void;
  searchText?: string;
  onSearchChange?: (value: string) => void;
  /** 搜索激活时的跨项目标题匹配结果；null=加载中 */
  searchResults?: Conversation[] | null;
  hasMore?: boolean;
  onLoadMore?: () => void;
  assistantLabels?: Record<string, string>;
  onSelect: (id: string) => void;
  onNew: () => void;
  onRename: (conversation: Conversation) => void;
  onDelete: (conversation: Conversation) => void;
  onNewInProject?: (project: ProjectSummary) => void;
  onEditProject?: (project: ProjectSummary) => void;
  onCreateProject?: () => void;
  onToggleProjectPin?: (project: ProjectSummary) => void;
  onToggleProjectArchive?: (project: ProjectSummary) => void;
  onMove?: (conversation: Conversation) => void;
  onTogglePin?: (conversation: Conversation) => void;
  onToggleArchive?: (conversation: Conversation) => void;
}

/** 会话列收起状态（localStorage 记忆，与形象栏共用 useCollapsiblePanel） */
const COLLAPSED_KEY = 'wbfm.chat.conversationSidebar.collapsed';

export function ConversationSidebar({
  conversations,
  projects = [],
  activeId,
  disabled,
  includeArchived = false,
  onToggleArchived,
  searchText = '',
  onSearchChange,
  searchResults = null,
  hasMore = false,
  onLoadMore,
  assistantLabels,
  onSelect,
  onNew,
  onRename,
  onDelete,
  onNewInProject,
  onEditProject,
  onCreateProject,
  onToggleProjectPin,
  onToggleProjectArchive,
  onMove,
  onTogglePin,
  onToggleArchive,
}: ConversationSidebarProps) {
  const { t } = useI18n();
  // v2.23：窄窗口可把 240px 会话列收成 48px 图标条，宽度让给正文
  const { collapsed, toggle } = useCollapsiblePanel(COLLAPSED_KEY);
  const [narrow, setNarrow] = React.useState(false);
  const [narrowOpen, setNarrowOpen] = React.useState(false);
  const [searchOpen, setSearchOpen] = React.useState(false);
  React.useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(max-width: 767px)');
    const update = () => setNarrow(query.matches);
    update(); query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);
  const iconOnly = collapsed || (narrow && !narrowOpen);
  const handleSelect = (id: string) => {
    onSelect(id);
    if (narrow) setNarrowOpen(false);
  };
  const openSearchFromCollapsed = () => {
    if (narrow) setNarrowOpen(true);
    if (collapsed) toggle();
    setSearchOpen(true);
  };
  const toggleSearch = () => {
    const next = !searchOpen;
    setSearchOpen(next);
    if (!next) onSearchChange?.('');
  };
  const rowActions: ConversationRowActions = {
    onSelect: handleSelect,
    onRename,
    onMove,
    onTogglePin,
    onToggleArchive,
    onDelete,
  };

  if (iconOnly) {
    return (
      <aside
        className="flex w-12 shrink-0 flex-col items-center gap-1 border-r bg-muted/30 py-3"
        data-testid="conversation-sidebar"
        data-collapsed="true"
      >
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          aria-label={t('chat.sidebar.expand')}
          title={t('chat.sidebar.expand')}
          data-testid="conversation-sidebar-toggle"
          onClick={() => narrow && !collapsed ? setNarrowOpen(true) : toggle()}
        >
          <PanelLeftOpen className="h-4 w-4" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          aria-label={t('chat.newConversationTitle')}
          title={t('chat.newConversationTitle')}
          data-testid="conversation-new"
          onClick={onNew}
          disabled={disabled}
        >
          <Plus className="h-4 w-4" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          aria-label={t('chat.sidebar.searchAria')}
          title={t('chat.sidebar.searchAria')}
          data-testid="conversation-search-collapsed"
          onClick={openSearchFromCollapsed}
        >
          <Search className="h-4 w-4" />
        </Button>
      </aside>
    );
  }

  return (
    <aside
      className="flex w-60 shrink-0 flex-col border-r bg-muted/30"
      data-testid="conversation-sidebar"
      data-collapsed="false"
    >
      <div className="flex items-center gap-1 p-3">
        <Button type="button" className="flex-1" size="sm" onClick={onNew} disabled={disabled}>
          + {t('chat.newConversationTitle')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-8 w-8 shrink-0"
          aria-label={t('chat.sidebar.searchAria')}
          title={t('chat.sidebar.searchAria')}
          data-testid="conversation-search"
          onClick={toggleSearch}
        >
          <Search className="h-4 w-4" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-8 w-8 shrink-0"
          aria-label={t('chat.sidebar.collapse')}
          title={t('chat.sidebar.collapse')}
          data-testid="conversation-sidebar-toggle"
          onClick={() => narrow ? setNarrowOpen(false) : toggle()}
        >
          <PanelLeftClose className="h-4 w-4" />
        </Button>
      </div>
      {searchOpen ? (
        <div className="flex items-center gap-1 px-2 pb-2">
          <Input
            className="h-8"
            value={searchText}
            onChange={(event) => onSearchChange?.(event.target.value)}
            placeholder={t('chat.sidebar.searchPlaceholder')}
            aria-label={t('chat.sidebar.searchAria')}
            data-testid="conversation-search-input"
            autoFocus
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8 shrink-0"
            aria-label={t('chat.sidebar.searchClear')}
            title={t('chat.sidebar.searchClear')}
            data-testid="conversation-search-clear"
            onClick={toggleSearch}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      ) : null}
      <label className="flex cursor-pointer items-center gap-1.5 px-3 pb-2 text-[11px] text-muted-foreground">
        <input
          type="checkbox"
          checked={includeArchived}
          onChange={() => onToggleArchived?.()}
          data-testid="conversation-show-archived"
        />
        {t('chat.sidebar.showArchived')}
      </label>
      <div className="flex-1 overflow-y-auto px-2 pb-3">
        <SidebarList
          projects={projects}
          conversations={conversations}
          activeId={activeId}
          searching={Boolean(searchText.trim())}
          searchResults={searchResults}
          hasMore={hasMore}
          assistantLabels={assistantLabels}
          rowActions={rowActions}
          onNewInProject={onNewInProject}
          onEditProject={onEditProject}
          onToggleProjectPin={onToggleProjectPin}
          onToggleProjectArchive={onToggleProjectArchive}
          onLoadMore={onLoadMore}
        />
      </div>
      <div className="border-t px-2 py-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="w-full justify-start gap-2"
          data-testid="project-create"
          onClick={onCreateProject}
        >
          <FolderPlus className="h-4 w-4" />
          {t('chat.sidebar.newProject')}
        </Button>
      </div>
      <ShortcutHint />
    </aside>
  );
}
