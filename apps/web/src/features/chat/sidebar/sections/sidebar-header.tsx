'use client';

import { PanelLeftClose, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/lib/i18n/use-i18n';

interface Props {
  disabled?: boolean;
  searchOpen: boolean;
  searchText: string;
  viewMode: 'projects' | 'recent';
  onNew: () => void;
  onToggleSearch: () => void;
  onSearchChange?: (value: string) => void;
  onViewModeChange?: (view: 'projects' | 'recent') => void;
  onCollapse: () => void;
}

/** v7.41：侧栏展开态头部（新建 / 搜索 / 收起 + 项目与最近视图切换 + 搜索输入） */
export function SidebarHeader({
  disabled,
  searchOpen,
  searchText,
  viewMode,
  onNew,
  onToggleSearch,
  onSearchChange,
  onViewModeChange,
  onCollapse,
}: Props) {
  const { t } = useI18n();
  return (
    <>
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
          onClick={onToggleSearch}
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
          onClick={onCollapse}
        >
          <PanelLeftClose className="h-4 w-4" />
        </Button>
      </div>
      <div
        className="flex items-center gap-1 px-3 pb-2"
        role="group"
        aria-label={t('chat.sidebar.viewSwitchAria')}
      >
        {(['projects', 'recent'] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            className={`flex-1 rounded-md border px-2 py-1 text-xs transition-colors ${
              viewMode === mode
                ? 'border-primary/50 bg-accent text-foreground'
                : 'text-muted-foreground hover:bg-muted'
            }`}
            aria-pressed={viewMode === mode}
            data-testid={`sidebar-view-${mode}`}
            onClick={() => onViewModeChange?.(mode)}
          >
            {t(mode === 'projects' ? 'chat.sidebar.viewProjects' : 'chat.sidebar.viewRecent')}
          </button>
        ))}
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
            onClick={onToggleSearch}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      ) : null}
    </>
  );
}
