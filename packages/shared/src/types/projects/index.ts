import type { Timestamped } from '../domain';

/** v7.40：项目化对话布局——项目 / 工作区容器（不替代助手：助手仍是人格与能力配置） */
export interface Project extends Timestamped {
  id: string;
  name: string;
  emoji: string | null;
  color: string | null;
  description: string;
  /** 项目约定（≤2000 字符；仅作背景数据，不授予权限） */
  instructions: string;
  defaultAssistantId: string | null;
  /** 绑定已有知识库（v7.40 首版不新增文件存储） */
  knowledgeBaseIds: string[];
  pinned: boolean;
  archivedAt: string | null;
}

/** 项目列表摘要（侧栏排序 / 会话数） */
export interface ProjectSummary extends Project {
  conversationCount: number;
  lastMessageAt: string | null;
}
