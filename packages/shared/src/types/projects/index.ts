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

/** v7.46：工作目录顶层条目类型（symlink 不跟随；other 为设备 / 套接字等） */
export type ProjectWorkingDirectoryEntryType = 'directory' | 'file' | 'symlink' | 'other';

/** v7.46：工作目录顶层条目（只读预览；不读取文件内容、不递归） */
export interface ProjectWorkingDirectoryEntry {
  name: string;
  type: ProjectWorkingDirectoryEntryType;
  /** 仅普通文件返回字节大小，其余为 null */
  size: number | null;
}

/** v7.46：工作目录顶层条目预览结果（上限 100 项，超出 truncated=true） */
export interface ProjectWorkingDirectoryEntries extends ProjectWorkingDirectoryStatus {
  entries: ProjectWorkingDirectoryEntry[];
  truncated: boolean;
}

/** v7.49：工作目录显式导入知识库——逐文件失败原因码 */
export type ProjectWorkingDirectoryImportFailureCode =
  | 'not_found'
  | 'not_file'
  | 'symlink'
  | 'unsupported_type'
  | 'empty'
  | 'too_large'
  | 'duplicate'
  | 'failed';

/** v7.49：显式勾选导入知识库的逐文件结果（queued=已登记并启动后台摄入） */
export interface ProjectWorkingDirectoryImportItem {
  name: string;
  status: 'queued' | 'failed';
  documentId: string | null;
  code: ProjectWorkingDirectoryImportFailureCode | null;
  reason: string | null;
}

/** v7.49：工作目录显式导入知识库结果（仅处理请求中显式列出的顶层普通文件） */
export interface ProjectWorkingDirectoryImportResult {
  knowledgeBaseId: string;
  items: ProjectWorkingDirectoryImportItem[];
  imported: number;
  failed: number;
}

/** v7.50：工作目录顶层文本文件只读预览——失败原因码 */
export type ProjectWorkingDirectoryPreviewFailureCode =
  | 'not_found'
  | 'not_file'
  | 'symlink'
  | 'unsupported_type'
  | 'too_large'
  | 'not_text'
  | 'failed';

/** v7.50：工作目录顶层文本文件只读预览结果（失败时 content=null；不修改文件 / 不写库） */
export interface ProjectWorkingDirectoryPreviewResult {
  name: string;
  available: boolean;
  code: ProjectWorkingDirectoryPreviewFailureCode | null;
  reason: string | null;
  size: number | null;
  content: string | null;
}

/** v7.43：项目归类 AI 只读建议（不自动写归属；候选项目 ID 须命中白名单） */
export type ProjectSuggestionDecision = 'existing' | 'new' | 'none';

export interface ProjectSuggestionExisting {
  decision: 'existing';
  projectId: string;
  projectName: string;
  confidence: number;
  reason: string;
}

export interface ProjectSuggestionNew {
  decision: 'new';
  draft: { name: string; emoji: string | null; description: string };
  confidence: number;
  reason: string;
}

export interface ProjectSuggestionNone {
  decision: 'none';
  confidence: number;
  reason: string;
}

export type ProjectSuggestion =
  | ProjectSuggestionExisting
  | ProjectSuggestionNew
  | ProjectSuggestionNone;

/** v7.47：未分组会话批量只读建议条目（不落库；仅显式采纳才写入） */
export interface ProjectBatchSuggestionItem {
  conversationId: string;
  title: string;
  suggestion: ProjectSuggestion;
}

/** v7.47：未分组会话批量只读建议结果（最多 8 条，按会话查询顺序返回） */
export interface ProjectBatchSuggestionResult {
  items: ProjectBatchSuggestionItem[];
}
