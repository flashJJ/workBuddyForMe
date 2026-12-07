import type {
  MeetingMemoryBatch,
  MeetingMemoryCandidate,
  MeetingMemoryGrant,
} from '@wbfm/shared/types';
import type { DatabaseInstance } from '../../client';
import { nowIso } from '../ops/mappers';
import {
  mapCandidate,
  type MeetingMemoryBatchInsert,
  type MeetingMemoryCandidateInsert,
  type MeetingMemoryCandidatePatch,
  type MeetingMemoryCandidateRow,
} from './meeting-memory-repo-types';

interface BatchRow {
  id: string;
  meeting_id: string;
  status: MeetingMemoryBatch['status'];
  trigger_kind: MeetingMemoryBatch['trigger'];
  result_version: number;
  source_fingerprint: string;
  error: string | null;
  created_at: string;
  completed_at: string | null;
}

function mapBatch(row: BatchRow): MeetingMemoryBatch {
  return {
    id: row.id,
    meetingId: row.meeting_id,
    status: row.status,
    trigger: row.trigger_kind,
    resultVersion: row.result_version,
    sourceFingerprint: row.source_fingerprint,
    error: row.error,
    createdAt: row.created_at,
    completedAt: row.completed_at,
  };
}

export function createMeetingMemoryCandidateRepo(db: DatabaseInstance) {
  function recipients(candidateId: string): string[] {
    return (
      db
        .prepare(
          `SELECT assistant_id FROM meeting_memory_candidate_grants
            WHERE candidate_id = ? ORDER BY assistant_id`,
        )
        .all(candidateId) as Array<{ assistant_id: string }>
    ).map((row) => row.assistant_id);
  }

  function getCandidate(id: string): MeetingMemoryCandidate | null {
    const row = db
      .prepare(`SELECT * FROM meeting_memory_candidates WHERE id = ?`)
      .get(id) as MeetingMemoryCandidateRow | undefined;
    return row ? mapCandidate(row, recipients(id)) : null;
  }

  return {
    createBatch(input: MeetingMemoryBatchInsert): MeetingMemoryBatch {
      db.prepare(
        `INSERT INTO meeting_memory_batches
           (id,meeting_id,status,trigger_kind,result_version,source_fingerprint,error,created_at,completed_at)
         VALUES
           (@id,@meetingId,@status,@trigger,@resultVersion,@sourceFingerprint,@error,@createdAt,@completedAt)`,
      ).run({ ...input, error: input.error ?? null, completedAt: input.completedAt ?? null });
      return this.getBatch(input.id)!;
    },

    getBatch(id: string): MeetingMemoryBatch | null {
      const row = db.prepare(`SELECT * FROM meeting_memory_batches WHERE id = ?`).get(id) as
        | BatchRow
        | undefined;
      return row ? mapBatch(row) : null;
    },

    latestBatch(meetingId: string): MeetingMemoryBatch | null {
      const row = db
        .prepare(
          `SELECT * FROM meeting_memory_batches WHERE meeting_id = ?
           ORDER BY result_version DESC, created_at DESC LIMIT 1`,
        )
        .get(meetingId) as BatchRow | undefined;
      return row ? mapBatch(row) : null;
    },

    listBatches(): MeetingMemoryBatch[] {
      return (db.prepare(`SELECT * FROM meeting_memory_batches ORDER BY created_at`).all() as BatchRow[]).map(mapBatch);
    },

    finishBatch(id: string, status: 'ready' | 'failed', error: string | null = null): void {
      db.prepare(
        `UPDATE meeting_memory_batches
            SET status = ?, error = ?, completed_at = ?
          WHERE id = ? AND status = 'generating'`,
      ).run(status, error, nowIso(), id);
    },

    failStaleGenerating(meetingId: string, activeBatchIds: string[] = []): number {
      const excluded = activeBatchIds.filter(Boolean);
      const placeholders = excluded.map(() => '?').join(',');
      const exclusion = excluded.length > 0 ? `AND id NOT IN (${placeholders})` : '';
      return db
        .prepare(
          `UPDATE meeting_memory_batches
              SET status = 'failed', error = 'interrupted', completed_at = ?
            WHERE meeting_id = ? AND status = 'generating' ${exclusion}`,
        )
        .run(nowIso(), meetingId, ...excluded).changes;
    },

    insertCandidate(input: MeetingMemoryCandidateInsert): MeetingMemoryCandidate {
      const tx = db.transaction(() => {
        db.prepare(
          `INSERT INTO meeting_memory_candidates
             (id,batch_id,meeting_id,source_event_key,source_event_id,event_type,kind,content,
              importance,confidence,subject_key,evidence_json,selected,status,edit_version,
              confirmed_memory_id,confirmation_key,created_at,updated_at)
           VALUES
             (@id,@batchId,@meetingId,@sourceEventKey,@sourceEventId,@eventType,@kind,@content,
              @importance,@confidence,@subjectKey,@evidenceJson,@selected,'ready',1,
              NULL,NULL,@createdAt,@updatedAt)`,
        ).run({
          id: input.id,
          batchId: input.batchId,
          meetingId: input.meetingId,
          sourceEventKey: input.sourceEventKey,
          sourceEventId: input.sourceEventId,
          eventType: input.eventType,
          kind: input.kind,
          content: input.content,
          importance: input.importance,
          confidence: input.confidence,
          subjectKey: input.subjectKey ?? null,
          evidenceJson: JSON.stringify(input.evidence),
          selected: input.selected ? 1 : 0,
          createdAt: input.createdAt,
          updatedAt: input.createdAt,
        });
        const grant = db.prepare(
          `INSERT OR IGNORE INTO meeting_memory_candidate_grants
             (candidate_id,assistant_id,created_at) VALUES (?,?,?)`,
        );
        for (const assistantId of input.recipientIds) grant.run(input.id, assistantId, input.createdAt);
      });
      tx();
      return getCandidate(input.id)!;
    },

    getCandidate,

    listCandidates(meetingId: string): MeetingMemoryCandidate[] {
      const rows = db
        .prepare(
          `SELECT * FROM meeting_memory_candidates WHERE meeting_id = ?
           ORDER BY created_at ASC, id ASC`,
        )
        .all(meetingId) as MeetingMemoryCandidateRow[];
      return rows.map((row) => mapCandidate(row, recipients(row.id)));
    },

    listAllCandidates(): MeetingMemoryCandidate[] {
      const rows = db
        .prepare(`SELECT * FROM meeting_memory_candidates ORDER BY created_at ASC, id ASC`)
        .all() as MeetingMemoryCandidateRow[];
      return rows.map((row) => mapCandidate(row, recipients(row.id)));
    },

    updateCandidate(id: string, patch: MeetingMemoryCandidatePatch): MeetingMemoryCandidate | null {
      const current = getCandidate(id);
      if (!current || current.status !== 'ready') return current;
      if (current.editVersion !== patch.editVersion) {
        const error = new Error('candidate version conflict') as Error & { code: string };
        error.code = 'CANDIDATE_VERSION_CONFLICT';
        throw error;
      }
      const next = { ...current, ...patch };
      const tx = db.transaction(() => {
        db.prepare(
          `UPDATE meeting_memory_candidates SET
             content=@content,kind=@kind,event_type=@eventType,importance=@importance,
             selected=@selected,edit_version=edit_version+1,updated_at=@updatedAt
           WHERE id=@id AND edit_version=@editVersion AND status='ready'`,
        ).run({
          id,
          content: next.content,
          kind: next.kind,
          eventType: next.eventType,
          importance: next.importance,
          selected: next.selected ? 1 : 0,
          updatedAt: patch.updatedAt,
          editVersion: patch.editVersion,
        });
        if (patch.recipientIds) {
          db.prepare(`DELETE FROM meeting_memory_candidate_grants WHERE candidate_id = ?`).run(id);
          const insert = db.prepare(
            `INSERT INTO meeting_memory_candidate_grants(candidate_id,assistant_id,created_at)
             VALUES (?,?,?)`,
          );
          for (const assistantId of patch.recipientIds) insert.run(id, assistantId, patch.updatedAt);
        }
      });
      tx();
      return getCandidate(id);
    },

    discardCandidate(id: string, editVersion: number, updatedAt: string) {
      const current = getCandidate(id);
      if (!current || current.status !== 'ready') return current;
      if (current.editVersion !== editVersion) {
        const error = new Error('candidate version conflict') as Error & { code: string };
        error.code = 'CANDIDATE_VERSION_CONFLICT';
        throw error;
      }
      db.prepare(
        `UPDATE meeting_memory_candidates
            SET status='discarded', selected=0, edit_version=edit_version+1, updated_at=?
          WHERE id=? AND edit_version=? AND status='ready'`,
      ).run(updatedAt, id, editVersion);
      return getCandidate(id);
    },

    markConfirmed(input: {
      id: string;
      editVersion: number;
      memoryId: string;
      confirmationKey: string;
      action: 'create' | 'merge' | 'supersede';
      updatedAt: string;
    }): boolean {
      return db.prepare(
        `UPDATE meeting_memory_candidates
            SET status='confirmed', selected=0, confirmed_memory_id=?, confirmation_key=?,
                confirmation_action=?, edit_version=edit_version+1, updated_at=?
          WHERE id=? AND edit_version=? AND status='ready'`,
      ).run(
        input.memoryId,
        input.confirmationKey,
        input.action,
        input.updatedAt,
        input.id,
        input.editVersion,
      ).changes > 0;
    },

    findByConfirmationKey(key: string): MeetingMemoryCandidate | null {
      const row = db
        .prepare(`SELECT * FROM meeting_memory_candidates WHERE confirmation_key = ?`)
        .get(key) as MeetingMemoryCandidateRow | undefined;
      return row ? mapCandidate(row, recipients(row.id)) : null;
    },
  };
}

export type MeetingMemoryCandidateRepo = ReturnType<typeof createMeetingMemoryCandidateRepo>;
