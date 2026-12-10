import type { DatabaseInstance } from '../../client';
import { nowIso } from '../ops/mappers';

export type MeetingTurnRuntimeState = 'running' | 'idle' | 'stopped' | 'interrupted';
export type MeetingRequestState = 'processing' | 'completed' | 'interrupted';

interface MeetingRequestRow {
  meeting_id: string;
  client_request_id: string;
  request_hash: string;
  state: MeetingRequestState;
  result_json: string | null;
  turn_id: string | null;
  created_at: string;
  updated_at: string;
}

interface MeetingTurnRow {
  id: string;
  meeting_id: string;
  revision: number;
  request_key: string | null;
  state: MeetingTurnRuntimeState;
  started_at: string;
  ended_at: string | null;
  updated_at: string;
}

export interface MeetingRequestRecord {
  meetingId: string;
  clientRequestId: string;
  requestHash: string;
  state: MeetingRequestState;
  resultJson: string | null;
  turnId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MeetingTurnRecord {
  id: string;
  meetingId: string;
  revision: number;
  requestKey: string | null;
  state: MeetingTurnRuntimeState;
  startedAt: string;
  endedAt: string | null;
  updatedAt: string;
}

function mapRequest(row: MeetingRequestRow): MeetingRequestRecord {
  return {
    meetingId: row.meeting_id, clientRequestId: row.client_request_id,
    requestHash: row.request_hash, state: row.state, resultJson: row.result_json,
    turnId: row.turn_id, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function mapTurn(row: MeetingTurnRow): MeetingTurnRecord {
  return {
    id: row.id, meetingId: row.meeting_id, revision: row.revision,
    requestKey: row.request_key, state: row.state, startedAt: row.started_at,
    endedAt: row.ended_at, updatedAt: row.updated_at,
  };
}

/** v7.2 运行态仓储：只服务幂等提交与 turn 对账，不参与备份导出。 */
export function createMeetingTurnRuntimeRepository(db: DatabaseInstance) {
  return {
    findRequest(meetingId: string, clientRequestId: string): MeetingRequestRecord | null {
      const row = db.prepare(
        `SELECT * FROM meeting_turn_requests WHERE meeting_id=? AND client_request_id=?`,
      ).get(meetingId, clientRequestId) as MeetingRequestRow | undefined;
      return row ? mapRequest(row) : null;
    },

    /** 原子 claim；同 key 已存在时返回 false，调用方必须重读而不是重复执行。 */
    createRequest(input: {
      meetingId: string; clientRequestId: string; requestHash: string; now?: string;
    }): boolean {
      const now = input.now ?? nowIso();
      return db.prepare(
        `INSERT OR IGNORE INTO meeting_turn_requests
          (meeting_id,client_request_id,request_hash,state,result_json,turn_id,created_at,updated_at)
         VALUES (?,?,?,'processing',NULL,NULL,?,?)`,
      ).run(input.meetingId, input.clientRequestId, input.requestHash, now, now).changes === 1;
    },

    completeRequest(input: {
      meetingId: string; clientRequestId: string; resultJson: string; turnId?: string | null;
      state?: 'completed' | 'interrupted'; now?: string;
    }): void {
      db.prepare(
        `UPDATE meeting_turn_requests
         SET state=?, result_json=?, turn_id=COALESCE(?,turn_id), updated_at=?
         WHERE meeting_id=? AND client_request_id=?`,
      ).run(
        input.state ?? 'completed', input.resultJson, input.turnId ?? null,
        input.now ?? nowIso(), input.meetingId, input.clientRequestId,
      );
    },

    deleteExpiredRequests(cutoffIso: string): number {
      return db.prepare(
        `DELETE FROM meeting_turn_requests
         WHERE updated_at < ? AND state IN ('completed','interrupted')`,
      ).run(cutoffIso).changes;
    },

    maxRevision(): number {
      const row = db.prepare(`SELECT COALESCE(MAX(revision),0) AS n FROM meeting_turns`).get() as { n: number };
      return row.n;
    },

    createTurn(input: {
      id: string; meetingId: string; revision: number; requestKey?: string | null; now?: string;
    }): void {
      const now = input.now ?? nowIso();
      db.prepare(
        `INSERT INTO meeting_turns(id,meeting_id,revision,request_key,state,started_at,ended_at,updated_at)
         VALUES (?,?,?,?,'running',?,NULL,?)`,
      ).run(input.id, input.meetingId, input.revision, input.requestKey ?? null, now, now);
    },

    finishTurn(id: string, state: Exclude<MeetingTurnRuntimeState, 'running'>, now?: string): void {
      const ts = now ?? nowIso();
      db.prepare(
        `UPDATE meeting_turns SET state=?, ended_at=?, updated_at=? WHERE id=? AND state='running'`,
      ).run(state, ts, ts, id);
    },

    latestTurn(meetingId: string): MeetingTurnRecord | null {
      const row = db.prepare(
        `SELECT * FROM meeting_turns WHERE meeting_id=? ORDER BY revision DESC LIMIT 1`,
      ).get(meetingId) as MeetingTurnRow | undefined;
      return row ? mapTurn(row) : null;
    },

    listProcessingRequests(): MeetingRequestRecord[] {
      return (db.prepare(
        `SELECT * FROM meeting_turn_requests WHERE state='processing' ORDER BY updated_at`,
      ).all() as MeetingRequestRow[]).map(mapRequest);
    },

    listRunningTurns(): MeetingTurnRecord[] {
      return (db.prepare(`SELECT * FROM meeting_turns WHERE state='running'`).all() as MeetingTurnRow[]).map(mapTurn);
    },

    interruptTurn(id: string, now?: string): void {
      const ts = now ?? nowIso();
      db.prepare(
        `UPDATE meeting_turns SET state='interrupted', ended_at=?, updated_at=? WHERE id=? AND state='running'`,
      ).run(ts, ts, id);
    },
  };
}

export type MeetingTurnRuntimeRepository = ReturnType<typeof createMeetingTurnRuntimeRepository>;
