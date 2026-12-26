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
  /** v7.42：本地工作目录（归一化真实路径；仅作背景上下文，不授予权限、不扫描/索引/备份） */
  workingDirectory: string | null;
  pinned: boolean;
  archivedAt: string | null;
}

/** 项目列表摘要（侧栏排序 / 会话数） */
export interface ProjectSummary extends Project {
  conversationCount: number;
  lastMessageAt: string | null;
}

/** v7.42 M3：工作目录不可用原因（unbound=未绑定；仅 stat 检查，不读取内容） */
export type ProjectWorkingDirectoryReason = 'unbound' | 'missing' | 'not_directory' | 'unreadable';

/** v7.42 M3：项目工作目录可用性检查结果（只读提示；不授予任何权限） */
export interface ProjectWorkingDirectoryStatus {
  workingDirectory: string | null;
  available: boolean;
  reason: ProjectWorkingDirectoryReason | null;
}
