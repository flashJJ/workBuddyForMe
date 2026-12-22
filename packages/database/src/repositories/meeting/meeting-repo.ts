import {
  serializeMeetingStoryRefs,
  serializeMeetingKnowledgeRefs,
  type MeetingMode,
  type MeetingStatus,
} from '@wbfm/shared/schemas';
import type { MeetingKnowledgeRef, MeetingMessageRecord, MeetingRecord, MeetingStoryRef } from '@wbfm/shared/types';
import type { DatabaseInstance } from '../../client';
import { newId, nowIso } from '../ops/mappers';
import {
  existingDocumentIds,
  mapMeeting,
  mapMessage,
  type MeetingMessageRow,
  type MeetingRepositoryDiagnostic,
  type MeetingRow,
} from './mappers/meeting-row-mappers';

export type { MeetingRepositoryDiagnostic } from './mappers/meeting-row-mappers';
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
