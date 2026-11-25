import type {
  MemoryWorkspaceActor,
  MemoryWorkspaceEvent,
  MemoryWorkspaceLink,
  MemoryWorkspaceNode,
  MemoryWorkspaceNodeKind,
  MemoryWorkspaceNodeStatus,
  MemoryWorkspaceReview,
  MemoryWorkspaceReviewAction,
  MemoryWorkspaceReviewStatus,
  MemoryWorkspaceRevision,
} from '@wbfm/shared/types';

export interface WorkspaceNodeRow {
  id: number;
  assistant_id: string;
  path: string;
  title: string;
  kind: MemoryWorkspaceNodeKind;
  content: string;
  content_hash: string;
  version: number;
  status: MemoryWorkspaceNodeStatus;
  created_at: string;
  updated_at: string;
  last_indexed_at: string | null;
}

export interface WorkspaceRevisionRow {
  id: number;
  node_id: number;
  version: number;
  content: string;
  content_hash: string;
  actor: MemoryWorkspaceActor;
  run_id: string | null;
  created_at: string;
}

export interface WorkspaceLinkRow {
  id: number;
  from_node_id: number;
  to_path: string;
  relation: 'wiki' | 'reference';
  created_at: string;
}

export interface WorkspaceEventRow {
  id: number;
  assistant_id: string;
  node_id: number | null;
  path: string | null;
  action: string;
  actor: MemoryWorkspaceActor;
  run_id: string | null;
  before_json: string | null;
  after_json: string | null;
  created_at: string;
}

export interface WorkspaceReviewRow {
  id: number;
  assistant_id: string;
  action: MemoryWorkspaceReviewAction;
  path: string | null;
  payload_json: string;
  status: MemoryWorkspaceReviewStatus;
  created_at: string;
  expires_at: string | null;
  resolved_at: string | null;
  resolved_by: string | null;
}

export function mapWorkspaceNode(row: WorkspaceNodeRow): MemoryWorkspaceNode {
  return {
    id: String(row.id),
    assistantId: row.assistant_id,
    path: row.path,
    title: row.title,
    kind: row.kind,
    content: row.content,
    contentHash: row.content_hash,
    version: row.version,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastIndexedAt: row.last_indexed_at,
  };
}

export function mapWorkspaceRevision(row: WorkspaceRevisionRow): MemoryWorkspaceRevision {
  return {
    id: String(row.id),
    nodeId: String(row.node_id),
    version: row.version,
    content: row.content,
    contentHash: row.content_hash,
    actor: row.actor,
    runId: row.run_id,
    createdAt: row.created_at,
  };
}

export function mapWorkspaceLink(row: WorkspaceLinkRow): MemoryWorkspaceLink {
  return {
    id: String(row.id),
    fromNodeId: String(row.from_node_id),
    toPath: row.to_path,
    relation: row.relation,
    createdAt: row.created_at,
  };
}

export function mapWorkspaceEvent(row: WorkspaceEventRow): MemoryWorkspaceEvent {
  return {
    id: String(row.id),
    assistantId: row.assistant_id,
    nodeId: row.node_id === null ? null : String(row.node_id),
    path: row.path,
    action: row.action,
    actor: row.actor,
    runId: row.run_id,
    before: parseJson(row.before_json),
    after: parseJson(row.after_json),
    createdAt: row.created_at,
  };
}

export function mapWorkspaceReview(row: WorkspaceReviewRow): MemoryWorkspaceReview {
  return {
    id: String(row.id),
    assistantId: row.assistant_id,
    action: row.action,
    path: row.path,
    payload: parseJson(row.payload_json) ?? {},
    status: row.status,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    resolvedAt: row.resolved_at,
    resolvedBy: row.resolved_by,
  };
}

function parseJson(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
