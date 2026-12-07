import type {
  MeetingMemoryBatch,
  MeetingMemoryCandidate,
  MeetingMemoryEventType,
  MemoryEvidence,
  MemoryKind,
} from '@wbfm/shared/types';

export interface MeetingMemoryBatchInsert {
  id: string;
  meetingId: string;
  status: MeetingMemoryBatch['status'];
  trigger: MeetingMemoryBatch['trigger'];
  resultVersion: number;
  sourceFingerprint: string;
  error?: string | null;
  createdAt: string;
  completedAt?: string | null;
}

export interface MeetingMemoryCandidateInsert {
  id: string;
  batchId: string;
  meetingId: string;
  sourceEventKey: string;
  sourceEventId: string;
  eventType: MeetingMemoryEventType;
  kind: MemoryKind;
  content: string;
  importance: number;
  confidence: number;
  subjectKey?: string | null;
  evidence: MemoryEvidence[];
  selected: boolean;
  recipientIds: string[];
  createdAt: string;
}

export interface MeetingMemoryCandidatePatch {
  content?: string;
  kind?: MemoryKind;
  eventType?: MeetingMemoryEventType;
  importance?: number;
  selected?: boolean;
  recipientIds?: string[];
  editVersion: number;
  updatedAt: string;
}

export interface MeetingMemorySourceInsert {
  id: string;
  memoryId: string;
  meetingId: string;
  sourceEventKey: string;
  sourceEventId: string;
  eventType: MeetingMemoryEventType;
  evidence: MemoryEvidence[];
  createdAt: string;
}

export interface MeetingMemoryCandidateRow {
  id: string;
  batch_id: string;
  meeting_id: string;
  source_event_key: string;
  source_event_id: string;
  event_type: string;
  kind: string;
  content: string;
  importance: number;
  confidence: number;
  subject_key: string | null;
  evidence_json: string;
  selected: number;
  status: string;
  edit_version: number;
  confirmed_memory_id: string | null;
  confirmation_key: string | null;
  confirmation_action?: 'create' | 'merge' | 'supersede' | null;
  created_at: string;
  updated_at: string;
}

export function parseEvidence(value: string): MemoryEvidence[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? (parsed as MemoryEvidence[]) : [];
  } catch {
    return [];
  }
}

export function mapCandidate(
  row: MeetingMemoryCandidateRow,
  recipientIds: string[],
): MeetingMemoryCandidate {
  return {
    id: row.id,
    batchId: row.batch_id,
    meetingId: row.meeting_id,
    sourceEventKey: row.source_event_key,
    sourceEventId: row.source_event_id,
    eventType: row.event_type as MeetingMemoryEventType,
    kind: row.kind as MemoryKind,
    content: row.content,
    importance: row.importance,
    confidence: row.confidence,
    subjectKey: row.subject_key,
    evidence: parseEvidence(row.evidence_json),
    selected: row.selected === 1,
    recipientIds,
    status: row.status as MeetingMemoryCandidate['status'],
    editVersion: row.edit_version,
    confirmedMemoryId: row.confirmed_memory_id,
    confirmationKey: row.confirmation_key,
    confirmationAction: row.confirmation_action ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
