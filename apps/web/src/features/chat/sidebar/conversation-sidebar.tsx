'use client';

import * as React from 'react';
import { FolderPlus, PanelLeftOpen, Plus, Search } from 'lucide-react';
import type { Conversation, ProjectSummary } from '@wbfm/shared/types';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useCollapsiblePanel } from '@/lib/hooks/use-collapsible-panel';
import { ShortcutHint } from '@/features/shortcuts';
import type { ConversationActivity } from './activity';
import type { ConversationRowActions } from './conversation-row';
import { SidebarHeader } from './sections/sidebar-header';
import { SidebarList } from './sections/sidebar-list';
import { OpsModeEntry } from './sections/ops-mode-entry';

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
  /** v7.41：项目 / 最近视图切换与运行态状态点 */
  viewMode?: 'projects' | 'recent';
  onViewModeChange?: (view: 'projects' | 'recent') => void;
  activityByConversation?: Record<string, ConversationActivity>;
  /** v7.41：拖拽会话到项目 / 未分组（projectId=null 表示未分组） */
  onDropConversation?: (conversationId: string, projectId: string | null) => void;
  onAssignHistory?: (project: ProjectSummary) => void;
  /** v7.45：只读项目概览入口 */
  onViewProject?: (project: ProjectSummary) => void;
  assistantLabels?: Record<string, string>;
  onSelect: (id: string) => void;
  onNew: () => void;
  /** v7.59：页面版桌宠指挥模式入口（打开/复用 kind=ops 会话） */
  onOpenOps?: () => void;
  opsOpening?: boolean;
  onRename: (conversation: Conversation) => void;
  onDelete: (conversation: Conversation) => void;
  onNewInProject?: (project: ProjectSummary) => void;
  onEditProject?: (project: ProjectSummary) => void;
  onCreateProject?: () => void;
  onToggleProjectPin?: (project: ProjectSummary) => void;
  onToggleProjectArchive?: (project: ProjectSummary) => void;
  onMove?: (conversation: Conversation) => void;
  /** v7.43：AI 建议归类（仅未归档、未分组工作会话显示入口） */
  onSuggestProject?: (conversation: Conversation) => void;
  /** v7.47：未分组会话批量只读建议入口 */
  onSuggestUngrouped?: () => void;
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
  viewMode = 'projects',
  onViewModeChange,
  activityByConversation,
  onDropConversation,
  onAssignHistory,
  onViewProject,
  assistantLabels,
  onSelect,
  onNew,
  onOpenOps,
  opsOpening,
  onRename,
  onDelete,
  onNewInProject,
  onEditProject,
  onCreateProject,
  onToggleProjectPin,
  onToggleProjectArchive,
  onMove,
  onSuggestProject,
  onSuggestUngrouped,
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
    onSuggestProject,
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
        {onOpenOps ? (
          <OpsModeEntry variant="collapsed" disabled={disabled} opening={opsOpening} onClick={onOpenOps} />
        ) : null}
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
      <SidebarHeader
        disabled={disabled}
        searchOpen={searchOpen}
        searchText={searchText}
        viewMode={viewMode}
        onNew={onNew}
        onToggleSearch={toggleSearch}
        onSearchChange={onSearchChange}
        onViewModeChange={onViewModeChange}
        onCollapse={() => (narrow ? setNarrowOpen(false) : toggle())}
      />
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
          viewMode={viewMode}
          assistantLabels={assistantLabels}
          activityByConversation={activityByConversation}
          rowActions={rowActions}
          onDropConversation={onDropConversation}
          onNewInProject={onNewInProject}
          onEditProject={onEditProject}
          onToggleProjectPin={onToggleProjectPin}
          onToggleProjectArchive={onToggleProjectArchive}
          onAssignHistory={onAssignHistory}
          onViewProject={onViewProject}
          onSuggestUngrouped={onSuggestUngrouped}
          onLoadMore={onLoadMore}
        />
      </div>
      <div className="space-y-1 border-t px-2 py-2">
        {onOpenOps ? (
          <OpsModeEntry variant="expanded" disabled={disabled} opening={opsOpening} onClick={onOpenOps} />
        ) : null}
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
