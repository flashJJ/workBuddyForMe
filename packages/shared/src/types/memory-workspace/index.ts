/**
 * v5.3 虚拟记忆工作区类型：自由笔记/wiki 的受控存储层。
 * 工作区存数据库，不产生真实文件；事实层仍在 types/memory.ts。
 */

export const MEMORY_WORKSPACE_ACTORS = ['agent', 'dream', 'user', 'system'] as const;
export type MemoryWorkspaceActor = (typeof MEMORY_WORKSPACE_ACTORS)[number];

export const MEMORY_WORKSPACE_NODE_KINDS = ['page', 'dashboard', 'journal', 'index'] as const;
export type MemoryWorkspaceNodeKind = (typeof MEMORY_WORKSPACE_NODE_KINDS)[number];

export const MEMORY_WORKSPACE_NODE_STATUSES = ['active', 'archived'] as const;
export type MemoryWorkspaceNodeStatus = (typeof MEMORY_WORKSPACE_NODE_STATUSES)[number];

export const MEMORY_WORKSPACE_REVIEW_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'expired',
] as const;
export type MemoryWorkspaceReviewStatus = (typeof MEMORY_WORKSPACE_REVIEW_STATUSES)[number];

export const MEMORY_WORKSPACE_ACTIONS = [
  'write',
  'append',
  'delete',
  'restore',
  'link',
  'correct',
  'promote_fact',
  'merge',
  'fix_links',
] as const;
export type MemoryWorkspaceAction = (typeof MEMORY_WORKSPACE_ACTIONS)[number];

export type MemoryWorkspaceReviewAction =
  | 'delete'
  | 'promote'
  | 'correct'
  | 'bulk'
  | 'import'
  | 'refute'
  | 'constraint'
  | 'pinned';

export interface MemoryWorkspaceNode {
  id: string;
  assistantId: string;
  path: string;
  title: string;
  kind: MemoryWorkspaceNodeKind;
  content: string;
  contentHash: string;
  version: number;
  status: MemoryWorkspaceNodeStatus;
  createdAt: string;
  updatedAt: string;
  lastIndexedAt: string | null;
}

export interface MemoryWorkspaceRevision {
  id: string;
  nodeId: string;
  version: number;
  content: string;
  contentHash: string;
  actor: MemoryWorkspaceActor;
  runId: string | null;
  createdAt: string;
}

export interface MemoryWorkspaceLink {
  id: string;
  fromNodeId: string;
  toPath: string;
  relation: 'wiki' | 'reference';
  createdAt: string;
}

export interface MemoryWorkspaceEvent {
  id: string;
  assistantId: string;
  nodeId: string | null;
  path: string | null;
  action: string;
  actor: MemoryWorkspaceActor;
  runId: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  createdAt: string;
}

export interface MemoryWorkspaceReview {
  id: string;
  assistantId: string;
  action: MemoryWorkspaceReviewAction;
  path: string | null;
  payload: Record<string, unknown>;
  status: MemoryWorkspaceReviewStatus;
  createdAt: string;
  expiresAt: string | null;
  resolvedAt: string | null;
  resolvedBy: string | null;
}

export interface MemoryWorkspaceSearchHit {
  path: string;
  title: string;
  snippet: string;
  score: number;
  updatedAt: string;
}

/** v5.4：单页版本 diff（后端计算，前端只渲染） */
export interface MemoryWorkspaceDiffLine {
  type: 'add' | 'del' | 'context';
  text: string;
}

export interface MemoryWorkspaceDiff {
  path: string;
  fromVersion: number;
  toVersion: number;
  lines: MemoryWorkspaceDiffLine[];
  truncated: boolean;
}

export interface MemoryWorkspaceTreeEntry {
  path: string;
  title: string;
  kind: MemoryWorkspaceNodeKind;
  sizeBytes: number;
  version: number;
  updatedAt: string;
}

export interface MemoryWorkspaceWriteInput {
  assistantId: string;
  path: string;
  content: string;
  expectedVersion?: number;
  actor: MemoryWorkspaceActor;
  runId?: string | null;
}

export interface MemoryWorkspaceAppendInput {
  assistantId: string;
  path: string;
  content: string;
  actor: MemoryWorkspaceActor;
  runId?: string | null;
}

export interface MemoryDreamSummary {
  at: string;
  actions: number;
  pagesWritten: number;
  pagesMerged: number;
  linksFixed: number;
  factsPromoted: number;
  pendingReviews: number;
  tokens: number;
  durationMs: number;
}
