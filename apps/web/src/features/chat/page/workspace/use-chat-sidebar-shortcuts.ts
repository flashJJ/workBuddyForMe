'use client';

import * as React from 'react';
import type { Conversation, ProjectSummary } from '@wbfm/shared/types';
import { eventMatchesShortcutBinding } from '@/lib/shortcuts/shortcut-bindings';
import { useShortcutBindings } from '@/lib/shortcuts/use-shortcut-bindings';
import {
  sidebarVisibleIds,
  type ChatSidebarShortcutView,
} from '@/lib/shortcuts/sidebar-shortcuts';

export { sidebarVisibleIds, type ChatSidebarShortcutView } from '@/lib/shortcuts/sidebar-shortcuts';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

interface ShortcutArgs {
  enabled: boolean;
  view: ChatSidebarShortcutView;
  projects: ProjectSummary[];
  conversations: Conversation[];
  searchText: string;
  searchResults: Conversation[] | null;
  activeId: string | null;
  setView: (view: ChatSidebarShortcutView) => void;
  onSelect: (id: string) => void;
  onNew: () => void;
}

/**
 * v7.41：对话工作区快捷键（与 KEYBOARD_SHORTCUTS 同步）：
 * Alt+1 项目视图、Alt+2 最近视图、Alt+↑/↓ 上/下一条会话、Alt+Shift+N 新建对话。
 * UX-06：五项均支持在快捷键浮层内改键（默认值见 DEFAULT_SHORTCUT_BINDINGS）。
 * 输入/可编辑元素聚焦或对话框打开时忽略。
 */
export function useChatSidebarShortcuts(args: ShortcutArgs): void {
  const ref = React.useRef(args);
  ref.current = args;
  const { enabled } = args;
  const bindings = useShortcutBindings();

  React.useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const current = ref.current;
      if (!current.enabled || event.defaultPrevented) return;
      if (isEditableTarget(event.target)) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (eventMatchesShortcutBinding(event, bindings.sidebarViewProjects)) {
        event.preventDefault();
        current.setView('projects');
        return;
      }
      if (eventMatchesShortcutBinding(event, bindings.sidebarViewRecent)) {
        event.preventDefault();
        current.setView('recent');
        return;
      }
      if (eventMatchesShortcutBinding(event, bindings.newConversation)) {
        event.preventDefault();
        current.onNew();
        return;
      }
      const previous = eventMatchesShortcutBinding(event, bindings.previousConversation);
      const nextMatch = eventMatchesShortcutBinding(event, bindings.nextConversation);
      if (!previous && !nextMatch) return;
      const ids = sidebarVisibleIds(current);
      if (ids.length === 0) return;
      event.preventDefault();
      const index = current.activeId ? ids.indexOf(current.activeId) : -1;
      const step = nextMatch ? 1 : -1;
      const next = index < 0 ? (step > 0 ? 0 : ids.length - 1) : (index + step + ids.length) % ids.length;
      current.onSelect(ids[next]!);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled, bindings]);
}
