'use client';

import * as React from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useConversations } from '@/lib/hooks/chat';
import { useProjects } from '@/features/projects';
import {
  eventMatchesShortcutBinding,
} from '@/lib/shortcuts/shortcut-bindings';
import { useShortcutBindings } from '@/lib/shortcuts/use-shortcut-bindings';
import {
  readSidebarView,
  SIDEBAR_VIEW_KEY,
  sidebarVisibleIds,
} from '@/lib/shortcuts/sidebar-shortcuts';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function currentConversationId(): string | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get('conversation');
}

/**
 * 侧栏快捷键全局宿主（2027-01-02）：
 * 对话页由 `useChatSidebarShortcuts` 负责（带搜索/视图上下文）；其余页面在这里补齐同一组快捷键，
 * 避免「快捷键浮层与命令面板显示 Alt+1/2、Alt+↑/↓、Alt+Shift+N，但离开对话页无效」的预期落差。
 * - Alt+1/2：写入本地视图记忆并跳到 /chat（对话页挂载时读取该视图）；
 * - Alt+↑/↓：按当前视图（项目/最近）顺序打开上/下一条工作台会话深链；
 * - Alt+Shift+N：跳到 /chat 新对话草稿态。
 * 输入/可编辑元素聚焦、对话框打开或对话页内时忽略；与命令面板/快捷键浮层/全局检索互不抢占。
 */
export function SidebarShortcutsHost() {
  const pathname = usePathname();
  const router = useRouter();
  const bindings = useShortcutBindings();
  const onChatPage = pathname.startsWith('/chat');
  // 与对话页共用同一查询键（limit 50 / kind=work / 非归档），非对话页触发时直接用缓存或加载结果
  const { data: conversations } = useConversations(undefined, 'work', {
    limit: 50,
    includeArchived: false,
    enabled: !onChatPage,
  });
  const { data: projects } = useProjects({ includeArchived: false, enabled: !onChatPage });

  React.useEffect(() => {
    if (onChatPage) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (isEditableTarget(event.target)) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (eventMatchesShortcutBinding(event, bindings.sidebarViewProjects)) {
        event.preventDefault();
        try {
          window.localStorage.setItem(SIDEBAR_VIEW_KEY, 'projects');
        } catch {
          // 隐私模式不可用时仅本次跳转生效
        }
        router.push('/chat');
        return;
      }
      if (eventMatchesShortcutBinding(event, bindings.sidebarViewRecent)) {
        event.preventDefault();
        try {
          window.localStorage.setItem(SIDEBAR_VIEW_KEY, 'recent');
        } catch {
          // 忽略存储失败
        }
        router.push('/chat');
        return;
      }
      if (eventMatchesShortcutBinding(event, bindings.newConversation)) {
        event.preventDefault();
        router.push('/chat');
        return;
      }
      const previous = eventMatchesShortcutBinding(event, bindings.previousConversation);
      const nextMatch = eventMatchesShortcutBinding(event, bindings.nextConversation);
      if (!previous && !nextMatch) return;
      const ids = sidebarVisibleIds({
        view: readSidebarView(),
        projects: projects ?? [],
        conversations: conversations ?? [],
        searchText: '',
        searchResults: null,
      });
      if (ids.length === 0) return;
      event.preventDefault();
      const activeId = currentConversationId();
      const index = activeId ? ids.indexOf(activeId) : -1;
      const step = nextMatch ? 1 : -1;
      const next =
        index < 0
          ? step > 0
            ? 0
            : ids.length - 1
          : (index + step + ids.length) % ids.length;
      router.push(`/chat?conversation=${encodeURIComponent(ids[next]!)}`);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onChatPage, bindings, conversations, projects, router]);

  return null;
}
