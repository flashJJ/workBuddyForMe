import type { MemoryEvidence, MemoryKind } from '../memory';

/** v6.20：会议记忆设置；历史会议由迁移显式关闭。 */
export interface MeetingMemorySettings {
  readEnabled: boolean;
  captureEnabled: boolean;
  /** v7.1：会议内按需调用 story_recall；与自动记忆投影 readEnabled 独立。 */
  storyRecallEnabled: boolean;
  updatedAt?: string;
}

export const MEETING_MEMORY_EVENT_TYPES = [
  'summary',
  'decision',
  'commitment',
  'relationship',
  'preference',
] as const;
export type MeetingMemoryEventType = (typeof MEETING_MEMORY_EVENT_TYPES)[number];

export const MEETING_MEMORY_BATCH_STATUSES = ['generating', 'ready', 'failed'] as const;
export type MeetingMemoryBatchStatus = (typeof MEETING_MEMORY_BATCH_STATUSES)[number];

export const MEETING_MEMORY_CANDIDATE_STATUSES = ['ready', 'confirmed', 'discarded'] as const;
export type MeetingMemoryCandidateStatus = (typeof MEETING_MEMORY_CANDIDATE_STATUSES)[number];

export interface MeetingMemorySourceRef {
  meetingId: string;
  sourceEventKey: string;
  sourceEventId: string;
  eventType: MeetingMemoryEventType;
  evidence: MemoryEvidence[];
}

/** 记忆管理页的来源可用性；不改变备份中的原始证据。 */
export interface MeetingMemorySourceView extends MeetingMemorySourceRef {
  memoryId: string;
  meetingAvailable: boolean;
  missingEvidenceCount: number;
}

export interface MeetingMemoryCandidate {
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
  subjectKey: string | null;
  evidence: MemoryEvidence[];
  selected: boolean;
  recipientIds: string[];
  status: MeetingMemoryCandidateStatus;
  editVersion: number;
  confirmedMemoryId: string | null;
  confirmationKey: string | null;
  confirmationAction?: 'create' | 'merge' | 'supersede' | null;
  createdAt: string;
  updatedAt: string;
}

export interface MeetingMemoryBatch {
  id: string;
  meetingId: string;
  status: MeetingMemoryBatchStatus;
  trigger: 'auto' | 'manual';
  resultVersion: number;
  sourceFingerprint: string;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface MeetingMemoryCandidateView {
  batch: MeetingMemoryBatch | null;
  candidates: MeetingMemoryCandidate[];
  counts: {
    ready: number;
    confirmed: number;
    discarded: number;
    selected: number;
  };
}

export interface MeetingMemoryGrant {
  memoryId: string;
  assistantId: string;
  createdAt: string;
}

export interface MeetingMemoryConfirmationItem {
  candidateId: string;
  editVersion: number;
  memoryId: string;
  action: 'create' | 'merge' | 'supersede' | 'replay';
}

export interface MeetingMemoryConfirmationResult {
  requestId: string;
  created: number;
  updated: number;
  superseded: number;
  skipped: number;
  items: MeetingMemoryConfirmationItem[];
  failures: Array<{ candidateId: string; message: string }>;
}
