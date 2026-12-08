import type {
  MemoryEvidence,
  StoryEvent,
  StoryEventSource,
  StoryEventStatus,
  StoryThread,
  StoryThreadStatus,
} from '@wbfm/shared/types';

export interface StoryEventRow {
  id: string;
  source_type: StoryEventSource;
  source_key: string;
  source_event_id: string;
  meeting_id: string | null;
  scene_id: string | null;
  memory_id: string | null;
  thread_id: string | null;
  event_type: StoryEvent['eventType'];
  title: string;
  theme: string | null;
  tags_json: string;
  cliffhanger: string | null;
  resolves: string | null;
  evidence_json: string;
  occurred_at: string;
  created_at: string;
  updated_at: string;
  status: StoryEventStatus;
  version: number;
}

export interface StoryThreadRow {
  id: string;
  title: string;
  theme: string;
  tags_json: string;
  status: StoryThreadStatus;
  cliffhanger: string | null;
  last_event_at: string | null;
  source_scene_ids_json: string;
  legacy_last_at: number | null;
  migrated_from: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

function parseJson<T>(raw: string, fallback: T): T {
  try { return JSON.parse(raw) as T; } catch { return fallback; }
}

export function mapStoryEvent(row: StoryEventRow): StoryEvent {
  return {
    id: row.id,
    sourceType: row.source_type,
    sourceKey: row.source_key,
    sourceEventId: row.source_event_id,
    meetingId: row.meeting_id,
    sceneId: row.scene_id,
    memoryId: row.memory_id,
    threadId: row.thread_id,
    eventType: row.event_type,
    title: row.title,
    theme: row.theme,
    tags: parseJson<string[]>(row.tags_json, []),
    cliffhanger: row.cliffhanger,
    resolves: row.resolves,
    evidence: parseJson<MemoryEvidence[]>(row.evidence_json, []),
    occurredAt: row.occurred_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    status: row.status,
    version: row.version,
  };
}

export function mapStoryThread(row: StoryThreadRow): StoryThread {
  return {
    id: row.id,
    title: row.title,
    theme: row.theme,
    tags: parseJson<string[]>(row.tags_json, []),
    status: row.status,
    cliffhanger: row.cliffhanger,
    lastEventAt: row.last_event_at,
    sourceSceneIds: parseJson<string[]>(row.source_scene_ids_json, []),
    legacyLastAt: row.legacy_last_at,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    migratedFrom: row.migrated_from,
  };
}

export interface StoryEventInsert {
  id: string;
  sourceType: StoryEventSource;
  sourceKey: string;
  sourceEventId: string;
  meetingId?: string | null;
  sceneId?: string | null;
  memoryId?: string | null;
  threadId?: string | null;
  eventType: StoryEvent['eventType'];
  title: string;
  theme?: string | null;
  tags?: string[];
  cliffhanger?: string | null;
  resolves?: string | null;
  evidence?: MemoryEvidence[];
  occurredAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface StoryEventListFilter {
  sourceType?: StoryEventSource;
  meetingId?: string;
  sceneId?: string;
  memoryId?: string;
  threadId?: string;
  eventIds?: string[];
  status?: StoryEventStatus;
  keyword?: string;
  limit?: number;
  beforeOccurredAt?: string;
  afterOccurredAt?: string;
  beforeId?: string;
}
