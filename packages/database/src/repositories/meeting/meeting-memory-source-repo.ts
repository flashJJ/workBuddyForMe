import type { MeetingMemoryGrant, MeetingMemorySourceRef } from '@wbfm/shared/types';
import type { DatabaseInstance } from '../../client';
import { nowIso } from '../ops/mappers';
import { parseEvidence, type MeetingMemorySourceInsert } from './meeting-memory-repo-types';

interface SourceRow {
  id: string;
  memory_id: string;
  meeting_id: string;
  source_event_key: string;
  source_event_id: string;
  event_type: MeetingMemorySourceRef['eventType'];
  evidence_json: string;
  created_at: string;
}

export type MeetingMemorySourceRecord = MeetingMemorySourceRef & {
  id: string;
  memoryId: string;
  createdAt: string;
};

function mapSource(row: SourceRow): MeetingMemorySourceRecord {
  return {
    id: row.id,
    memoryId: row.memory_id,
    meetingId: row.meeting_id,
    sourceEventKey: row.source_event_key,
    sourceEventId: row.source_event_id,
    eventType: row.event_type,
    evidence: parseEvidence(row.evidence_json),
    createdAt: row.created_at,
  };
}

export function createMeetingMemorySourceRepo(db: DatabaseInstance) {
  return {
    addSource(input: MeetingMemorySourceInsert): void {
      db.prepare(
        `INSERT OR IGNORE INTO meeting_memory_sources
           (id,memory_id,meeting_id,source_event_key,source_event_id,event_type,evidence_json,created_at)
         VALUES (?,?,?,?,?,?,?,?)`,
      ).run(
        input.id,
        input.memoryId,
        input.meetingId,
        input.sourceEventKey,
        input.sourceEventId,
        input.eventType,
        JSON.stringify(input.evidence),
        input.createdAt,
      );
    },

    listByMemory(memoryId: string): Array<MeetingMemorySourceRef & { memoryId: string }> {
      const rows = db
        .prepare(
          `SELECT * FROM meeting_memory_sources WHERE memory_id = ?
           ORDER BY created_at ASC, id ASC`,
        )
        .all(memoryId) as SourceRow[];
      return rows.map(mapSource);
    },

    listByMeeting(meetingId: string): Array<MeetingMemorySourceRef & { memoryId: string }> {
      const rows = db
        .prepare(
          `SELECT * FROM meeting_memory_sources WHERE meeting_id = ?
           ORDER BY created_at ASC, id ASC`,
        )
        .all(meetingId) as SourceRow[];
      return rows.map(mapSource);
    },

    listAll(): MeetingMemorySourceRecord[] {
      const rows = db
        .prepare(`SELECT * FROM meeting_memory_sources ORDER BY created_at ASC, id ASC`)
        .all() as SourceRow[];
      return rows.map(mapSource);
    },

    replaceGrants(memoryId: string, assistantIds: string[], createdAt = nowIso()): void {
      const tx = db.transaction(() => {
        db.prepare(`DELETE FROM meeting_memory_grants WHERE memory_id = ?`).run(memoryId);
        const insert = db.prepare(
          `INSERT OR IGNORE INTO meeting_memory_grants(memory_id,assistant_id,created_at)
           VALUES (?,?,?)`,
        );
        for (const assistantId of [...new Set(assistantIds)].sort()) {
          insert.run(memoryId, assistantId, createdAt);
        }
      });
      tx();
    },

    addGrants(memoryId: string, assistantIds: string[], createdAt = nowIso()): void {
      const insert = db.prepare(
        `INSERT OR IGNORE INTO meeting_memory_grants(memory_id,assistant_id,created_at)
         VALUES (?,?,?)`,
      );
      const tx = db.transaction(() => {
        for (const assistantId of [...new Set(assistantIds)]) {
          insert.run(memoryId, assistantId, createdAt);
        }
      });
      tx();
    },

    removeGrant(memoryId: string, assistantId: string): boolean {
      return db
        .prepare(`DELETE FROM meeting_memory_grants WHERE memory_id = ? AND assistant_id = ?`)
        .run(memoryId, assistantId).changes > 0;
    },

    listGrants(memoryId: string): MeetingMemoryGrant[] {
      const rows = db
        .prepare(
          `SELECT * FROM meeting_memory_grants WHERE memory_id = ? ORDER BY assistant_id`,
        )
        .all(memoryId) as Array<{ memory_id: string; assistant_id: string; created_at: string }>;
      return rows.map((row) => ({
        memoryId: row.memory_id,
        assistantId: row.assistant_id,
        createdAt: row.created_at,
      }));
    },

    listAllGrants(): MeetingMemoryGrant[] {
      const rows = db
        .prepare(`SELECT * FROM meeting_memory_grants ORDER BY memory_id, assistant_id`)
        .all() as Array<{ memory_id: string; assistant_id: string; created_at: string }>;
      return rows.map((row) => ({
        memoryId: row.memory_id,
        assistantId: row.assistant_id,
        createdAt: row.created_at,
      }));
    },

    deleteForMemory(memoryId: string): void {
      db.prepare(`DELETE FROM meeting_memory_grants WHERE memory_id = ?`).run(memoryId);
      db.prepare(`DELETE FROM meeting_memory_sources WHERE memory_id = ?`).run(memoryId);
    },
  };
}

export type MeetingMemorySourceRepo = ReturnType<typeof createMeetingMemorySourceRepo>;
