import {
  parseMeetingStoryRefsJson,
  parseMeetingKnowledgeRefsJson,
  type MeetingMode,
  type MeetingStatus,
} from '@wbfm/shared/schemas';
import type { MeetingMessageRecord, MeetingRecord } from '@wbfm/shared/types';
import type { DatabaseInstance } from '../../../client';

export interface MeetingRow {
  id: string;
  topic: string;
  member_ids: string;
  mode: string;
  model_id: string | null;
  status: string;
  auto_rounds: number;
  created_at: string;
  finished_at: string | null;
}

export interface MeetingMessageRow {
  id: string;
  meeting_id: string;
  seq: number;
  speaker_kind: string;
  speaker_id: string | null;
  speaker_name: string;
  content: string;
  emotion_tag: string | null;
  truncated: number;
  story_refs_json?: string;
  knowledge_refs_json?: string;
  created_at: string;
}

export function mapMeeting(row: MeetingRow): MeetingRecord {
  let memberIds: string[] = [];
  try {
    const parsed = JSON.parse(row.member_ids) as unknown;
    if (Array.isArray(parsed)) memberIds = parsed.filter((x): x is string => typeof x === 'string');
  } catch {
    throw new Error(`meetings.member_ids 损坏：${row.id}`);
  }
  return {
    id: row.id,
    topic: row.topic,
    memberIds,
    mode: row.mode as MeetingMode,
    modelId: row.model_id,
    status: row.status as MeetingStatus,
    autoRounds: row.auto_rounds,
    createdAt: row.created_at,
    finishedAt: row.finished_at,
  };
}

export interface MeetingRepositoryDiagnostic {
  onInvalidStoryRefs?: (input: {
    meetingId: string; messageId: string; reason: string; rawLength: number;
  }) => void;
}

export function mapMessage(row: MeetingMessageRow, diagnostic?: MeetingRepositoryDiagnostic,
  availableDocuments?: ReadonlySet<string> | null): MeetingMessageRecord {
  const knowledgeRefs = parseMeetingKnowledgeRefsJson(row.knowledge_refs_json)
    .map((ref) => availableDocuments ? { ...ref, available: availableDocuments.has(ref.documentId) } : ref);
  return {
    id: row.id,
    meetingId: row.meeting_id,
    seq: row.seq,
    speakerKind: row.speaker_kind as MeetingMessageRecord['speakerKind'],
    speakerId: row.speaker_id,
    speakerName: row.speaker_name,
    content: row.content,
    emotionTag: row.emotion_tag,
    truncated: row.truncated === 1,
    storyRefs: parseMeetingStoryRefsJson(row.story_refs_json, (issue) => {
      diagnostic?.onInvalidStoryRefs?.({
        meetingId: row.meeting_id, messageId: row.id, ...issue,
      });
    }),
    knowledgeRefs,
    createdAt: row.created_at,
  };
}

/** 只查文档是否存在，不读取正文；无引用时返回 null，避免额外 SQL。 */
export function existingDocumentIds(db: DatabaseInstance, rows: MeetingMessageRow[]): Set<string> | null {
  const ids = new Set(rows.flatMap((row) => parseMeetingKnowledgeRefsJson(row.knowledge_refs_json)
    .map((ref) => ref.documentId)));
  if (!ids.size) return null;
  const found = new Set<string>();
  for (const id of ids) {
    if (db.prepare('SELECT 1 FROM documents WHERE id = ?').get(id)) found.add(id);
  }
  return found;
}
