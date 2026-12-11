import {
  serializeMeetingStoryRefs,
  parseMeetingStoryRefsJson,
  serializeMeetingKnowledgeRefs,
  parseMeetingKnowledgeRefsJson,
  type MeetingMode,
  type MeetingStatus,
} from '@wbfm/shared/schemas';
import type { MeetingKnowledgeRef, MeetingMessageRecord, MeetingRecord, MeetingStoryRef } from '@wbfm/shared/types';
import type { DatabaseInstance } from '../../client';
import { newId, nowIso } from '../ops/mappers';

interface MeetingRow {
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

interface MeetingMessageRow {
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

function mapMeeting(row: MeetingRow): MeetingRecord {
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

function mapMessage(row: MeetingMessageRow, diagnostic?: MeetingRepositoryDiagnostic,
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
function existingDocumentIds(db: DatabaseInstance, rows: MeetingMessageRow[]): Set<string> | null {
  const ids = new Set(rows.flatMap((row) => parseMeetingKnowledgeRefsJson(row.knowledge_refs_json)
    .map((ref) => ref.documentId)));
  if (!ids.size) return null;
  const found = new Set<string>();
  for (const id of ids) {
    if (db.prepare('SELECT 1 FROM documents WHERE id = ?').get(id)) found.add(id);
  }
  return found;
}

export interface MeetingCreateFields {
  id?: string;
  topic: string;
  memberIds: string[];
  mode: MeetingMode;
  modelId: string | null;
  createdAt?: string;
  /** v6.20：新会议缺省开启；仅迁移历史行时默认关闭。 */
  memoryReadEnabled?: boolean;
  memoryCaptureEnabled?: boolean;
  storyRecallEnabled?: boolean;
  knowledgeEnabled?: boolean;
  knowledgeBaseId?: string | null;
}

export interface MeetingMessageInsert {
  id?: string;
  meetingId: string;
  speakerKind: 'user' | 'assistant';
  speakerId: string | null;
  speakerName: string;
  content: string;
  emotionTag?: string | null;
  truncated?: boolean;
  storyRefs?: MeetingStoryRef[];
  knowledgeRefs?: MeetingKnowledgeRef[];
  createdAt?: string;
}

export interface MeetingRepository {
  create(fields: MeetingCreateFields): MeetingRecord;
  findById(id: string): MeetingRecord | null;
  list(): MeetingRecord[];
  updateMode(id: string, mode: MeetingMode): void;
  addAutoRound(id: string): MeetingRecord | null;
  finalize(id: string, status: Exclude<MeetingStatus, 'active'>): void;
  appendMessage(fields: MeetingMessageInsert): MeetingMessageRecord;
  listMessages(meetingId: string): MeetingMessageRecord[];
  /** 恢复用：INSERT OR IGNORE 幂等 */
  upsertMeetingIgnore(record: MeetingRecord): void;
  upsertMessageIgnore(record: MeetingMessageRecord): void;
}

export function createMeetingRepository(
  db: DatabaseInstance,
  diagnostic?: MeetingRepositoryDiagnostic,
): MeetingRepository {
  return {
    create(fields) {
      const id = fields.id ?? newId();
      const ts = fields.createdAt ?? nowIso();
      const tx = db.transaction(() => {
        db.prepare(
          `INSERT INTO meetings(id,topic,member_ids,mode,model_id,status,auto_rounds,created_at,finished_at)
           VALUES (@id,@topic,@memberIds,@mode,@modelId,'active',0,@createdAt,NULL)`,
        ).run({
          id,
          topic: fields.topic,
          memberIds: JSON.stringify(fields.memberIds),
          mode: fields.mode,
          modelId: fields.modelId,
          createdAt: ts,
        });
        db.prepare(
          `INSERT INTO meeting_memory_settings
             (meeting_id,read_enabled,capture_enabled,story_recall_enabled,updated_at)
           VALUES (?,?,?,?,?)`,
        ).run(
          id,
          fields.memoryReadEnabled === false ? 0 : 1,
          fields.memoryCaptureEnabled === false ? 0 : 1,
          fields.storyRecallEnabled === true ? 1 : 0,
          ts,
        );
        const knowledgeEnabled = fields.knowledgeEnabled === true && Boolean(fields.knowledgeBaseId);
        db.prepare(
          `INSERT INTO meeting_capability_grants
             (meeting_id,knowledge_base_id,enabled,grant_version,updated_at)
           VALUES (?,?,?,?,?)`,
        ).run(id, knowledgeEnabled ? fields.knowledgeBaseId! : null,
          knowledgeEnabled ? 1 : 0, knowledgeEnabled ? 1 : 0, ts);
      });
      tx();
      return this.findById(id)!;
    },

    findById(id) {
      const row = db.prepare(`SELECT * FROM meetings WHERE id = ?`).get(id) as
        | MeetingRow
        | undefined;
      return row ? mapMeeting(row) : null;
    },

    list() {
      const rows = db
        .prepare(`SELECT * FROM meetings ORDER BY created_at DESC`)
        .all() as MeetingRow[];
      return rows.map(mapMeeting);
    },

    updateMode(id, mode) {
      db.prepare(`UPDATE meetings SET mode = ? WHERE id = ?`).run(mode, id);
    },

    addAutoRound(id) {
      db.prepare(`UPDATE meetings SET auto_rounds = auto_rounds + 1 WHERE id = ?`).run(id);
      return this.findById(id);
    },

    finalize(id, status) {
      db.prepare(
        `UPDATE meetings SET status = @status, finished_at = COALESCE(finished_at, @ts) WHERE id = @id`,
      ).run({ status, ts: nowIso(), id });
    },

    appendMessage(fields) {
      const id = fields.id ?? newId();
      const ts = fields.createdAt ?? nowIso();
      // seq 单会议严格递增：事务内取 max+1，单 AbortController 串行写入天然无并发
      const tx = db.transaction(() => {
        const maxRow = db
          .prepare(`SELECT COALESCE(MAX(seq), 0) AS s FROM meeting_messages WHERE meeting_id = ?`)
          .get(fields.meetingId) as { s: number };
        db.prepare(
          `INSERT INTO meeting_messages(id,meeting_id,seq,speaker_kind,speaker_id,speaker_name,content,emotion_tag,truncated,story_refs_json,knowledge_refs_json,created_at)
           VALUES (@id,@meetingId,@seq,@speakerKind,@speakerId,@speakerName,@content,@emotionTag,@truncated,@storyRefsJson,@knowledgeRefsJson,@createdAt)`,
        ).run({
          id,
          meetingId: fields.meetingId,
          seq: maxRow.s + 1,
          speakerKind: fields.speakerKind,
          speakerId: fields.speakerId,
          speakerName: fields.speakerName,
          content: fields.content,
          emotionTag: fields.emotionTag ?? null,
          truncated: fields.truncated ? 1 : 0,
          storyRefsJson: serializeMeetingStoryRefs(fields.storyRefs),
          knowledgeRefsJson: serializeMeetingKnowledgeRefs(fields.knowledgeRefs),
          createdAt: ts,
        });
      });
      tx();
      const row = db
        .prepare(`SELECT * FROM meeting_messages WHERE id = ?`)
        .get(id) as MeetingMessageRow;
      return mapMessage(row, diagnostic, existingDocumentIds(db, [row]));
    },

    listMessages(meetingId) {
      const rows = db
        .prepare(`SELECT * FROM meeting_messages WHERE meeting_id = ? ORDER BY seq ASC`)
        .all(meetingId) as MeetingMessageRow[];
      const existing = existingDocumentIds(db, rows);
      return rows.map((row) => mapMessage(row, diagnostic, existing));
    },

    upsertMeetingIgnore(record) {
      db.prepare(
        `INSERT OR IGNORE INTO meetings(id,topic,member_ids,mode,model_id,status,auto_rounds,created_at,finished_at)
         VALUES (@id,@topic,@memberIds,@mode,@modelId,@status,@autoRounds,@createdAt,@finishedAt)`,
      ).run({
        id: record.id,
        topic: record.topic,
        memberIds: JSON.stringify(record.memberIds),
        mode: record.mode,
        modelId: record.modelId,
        status: record.status,
        autoRounds: record.autoRounds,
        createdAt: record.createdAt,
        finishedAt: record.finishedAt,
      });
    },

    upsertMessageIgnore(record) {
      db.prepare(
        `INSERT OR IGNORE INTO meeting_messages(id,meeting_id,seq,speaker_kind,speaker_id,speaker_name,content,emotion_tag,truncated,story_refs_json,knowledge_refs_json,created_at)
         VALUES (@id,@meetingId,@seq,@speakerKind,@speakerId,@speakerName,@content,@emotionTag,@truncated,@storyRefsJson,@knowledgeRefsJson,@createdAt)`,
      ).run({
        id: record.id,
        meetingId: record.meetingId,
        seq: record.seq,
        speakerKind: record.speakerKind,
        speakerId: record.speakerId,
        speakerName: record.speakerName,
        content: record.content,
        emotionTag: record.emotionTag,
        truncated: record.truncated ? 1 : 0,
        storyRefsJson: serializeMeetingStoryRefs(record.storyRefs),
        knowledgeRefsJson: serializeMeetingKnowledgeRefs(record.knowledgeRefs),
        createdAt: record.createdAt,
      });
    },
  };
}
