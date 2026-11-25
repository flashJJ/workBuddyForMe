import type {
  MemoryWorkspaceActor,
  MemoryWorkspaceNodeKind,
  MemoryWorkspaceReviewAction,
  MemoryWorkspaceReviewStatus,
} from '@wbfm/shared/types';

/** v5.3 工作区仓储输入类型（仓储只做持久化，不做路径/信任判断）。 */

export interface WorkspaceCreateInput {
  assistantId: string;
  path: string;
  title: string;
  kind: MemoryWorkspaceNodeKind;
  content: string;
  contentHash: string;
  actor: MemoryWorkspaceActor;
  runId?: string | null;
}

export interface WorkspaceUpdateInput {
  assistantId: string;
  path: string;
  content: string;
  contentHash: string;
  expectedVersion?: number;
  actor: MemoryWorkspaceActor;
  runId?: string | null;
}

export interface WorkspaceRevisionInput {
  nodeId: number;
  version: number;
  content: string;
  contentHash: string;
  actor: MemoryWorkspaceActor;
  runId?: string | null;
}

export interface WorkspaceLinkInput {
  toPath: string;
  relation: 'wiki' | 'reference';
}

export interface WorkspaceReviewInput {
  assistantId: string;
  action: MemoryWorkspaceReviewAction;
  path: string | null;
  payload: Record<string, unknown>;
  expiresAt: string | null;
}

export interface WorkspaceEventInput {
  assistantId: string;
  nodeId?: number | null;
  path?: string | null;
  action: string;
  actor: MemoryWorkspaceActor;
  runId?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
}

export interface WorkspaceReviewResolveInput {
  id: string;
  status: Extract<MemoryWorkspaceReviewStatus, 'approved' | 'rejected' | 'expired'>;
  actor: string;
}
