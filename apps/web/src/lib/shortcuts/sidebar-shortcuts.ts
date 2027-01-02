import type { Conversation, ProjectSummary } from '@wbfm/shared/types';
import { groupConversationsByProject } from '@/features/projects';

/** 侧栏快捷键视图（与对话页侧栏视图一致） */
export type ChatSidebarShortcutView = 'projects' | 'recent';

/** 侧栏项目/最近视图的本地记忆键（对话页与全局快捷键宿主共用） */
export const SIDEBAR_VIEW_KEY = 'wbfm.chat.sidebar.view';

/** 读取侧栏视图记忆；不可用或非法值回退 projects */
export function readSidebarView(): ChatSidebarShortcutView {
  try {
    return window.localStorage.getItem(SIDEBAR_VIEW_KEY) === 'recent' ? 'recent' : 'projects';
  } catch {
    return 'projects';
  }
}

/**
 * 侧栏当前可见会话顺序（v7.41）：搜索结果为搜索结果，否则按项目分组 / 最近列表。
 * 对话页侧栏快捷键与全局快捷键宿主共用，保证跨页面 Alt+↑/↓ 顺序一致。
 */
export function sidebarVisibleIds(input: {
  view: ChatSidebarShortcutView;
  projects: ProjectSummary[];
  conversations: Conversation[];
  searchText: string;
  searchResults: Conversation[] | null;
}): string[] {
  if (input.searchText.trim()) return (input.searchResults ?? []).map((item) => item.id);
  if (input.view === 'recent') return input.conversations.map((item) => item.id);
  const groups = groupConversationsByProject(input.projects, input.conversations);
  return [
    ...groups.projectGroups.flatMap((group) => group.conversations),
    ...groups.ungrouped,
  ].map((item) => item.id);
}
