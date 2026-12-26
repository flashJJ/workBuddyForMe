'use client';

import * as React from 'react';
import type { Conversation, ProjectSummary } from '@wbfm/shared/types';
import { useConversations } from '@/lib/hooks/chat';
import { useProjects } from '@/features/projects';

/** 侧栏每次加载的会话条数（服务端上限 200） */
export const CONVERSATION_PAGE_SIZE = 50;
const CONVERSATION_LIMIT_MAX = 200;

export interface ChatWorkspaceData {
  projects: ProjectSummary[];
  conversations: Conversation[];
  /** 当前会话在主列表中的记录（主列表不受搜索/加载状态影响） */
  listedConversation: Conversation | null;
  /** 草稿态（未选中会话）的新对话归属项目 */
  pendingProjectId: string | null;
  setPendingProjectId: React.Dispatch<React.SetStateAction<string | null>>;
  searchText: string;
  setSearchText: (value: string) => void;
  /** 搜索激活时的跨项目标题匹配结果；null=未搜索或加载中 */
  searchResults: Conversation[] | null;
  includeArchived: boolean;
  toggleArchived: () => void;
  hasMore: boolean;
  loadMore: () => void;
}

/**
 * v7.40：对话页项目工作区数据（项目摘要 + 会话主列表 + 列内标题搜索 + 归档开关 + 分页）。
 * 会话列不再按助手过滤；查询失败 / 加载中均以空数组兜底，避免侧栏闪烁。
 */
export function useChatWorkspaceData(args: {
  enabled: boolean;
  conversationId: string | null;
}): ChatWorkspaceData {
  const { enabled, conversationId } = args;
  const [pendingProjectId, setPendingProjectId] = React.useState<string | null>(null);
  const [includeArchived, setIncludeArchived] = React.useState(false);
  const [limit, setLimit] = React.useState(CONVERSATION_PAGE_SIZE);
  const [searchText, setSearchText] = React.useState('');

  const projectsQuery = useProjects({ includeArchived, enabled });
  const listQuery = useConversations(undefined, 'work', {
    includeArchived,
    limit,
    offset: 0,
    enabled,
  });
  const searching = Boolean(searchText.trim());
  const searchQuery = useConversations(undefined, 'work', {
    q: searchText,
    includeArchived,
    limit: CONVERSATION_PAGE_SIZE,
    offset: 0,
    enabled: enabled && searching,
  });

  const conversations = React.useMemo(() => listQuery.data ?? [], [listQuery.data]);
  const projects = React.useMemo(() => projectsQuery.data ?? [], [projectsQuery.data]);
  const listedConversation = React.useMemo(
    () => (conversationId ? conversations.find((item) => item.id === conversationId) ?? null : null),
    [conversations, conversationId],
  );
  const hasMore = conversations.length >= limit && limit < CONVERSATION_LIMIT_MAX;

  return {
    projects,
    conversations,
    listedConversation,
    pendingProjectId,
    setPendingProjectId,
    searchText,
    setSearchText,
    searchResults: searching ? searchQuery.data ?? null : null,
    includeArchived,
    toggleArchived: () => setIncludeArchived((value) => !value),
    hasMore,
    loadMore: () =>
      setLimit((value) => Math.min(value + CONVERSATION_PAGE_SIZE, CONVERSATION_LIMIT_MAX)),
  };
}
