import type { DatabaseInstance } from '../../../client';
import { newId, nowIso } from '../../ops/mappers';

export type MeetingToolCallStatus =
  | 'requested' | 'success' | 'empty' | 'denied' | 'timeout'
  | 'failed' | 'cancelled' | 'budget_exhausted' | 'invalid_args';

export interface MeetingToolCallInput {
  meetingId: string;
  speakerId: string;
  turnId?: string | null;
  revision?: number | null;
  callId?: string | null;
  toolName?: 'knowledge_search' | 'story_recall';
  grantVersion?: number;
  status: MeetingToolCallStatus;
  reasonCode?: string | null;
  resultCount?: number | null;
  outputBytes?: number | null;
}

export interface MeetingToolCallRecord extends MeetingToolCallInput {
  id: string;
  createdAt: string;
}

/** 只存调用元数据；禁止写入 query、文档片段、模型请求或上游错误正文。 */
export function createMeetingToolCallRepo(db: DatabaseInstance) {
  return {
    record(input: MeetingToolCallInput): MeetingToolCallRecord {
      const record: MeetingToolCallRecord = {
        ...input,
        id: newId(),
        toolName: input.toolName ?? 'knowledge_search',
        grantVersion: input.grantVersion ?? 0,
        createdAt: nowIso(),
      };
      db.prepare(
        `INSERT INTO meeting_tool_calls(
           id,meeting_id,speaker_id,turn_id,revision,call_id,tool_name,
           grant_version,status,reason_code,result_count,output_bytes,created_at)
         VALUES (@id,@meetingId,@speakerId,@turnId,@revision,@callId,@toolName,
           @grantVersion,@status,@reasonCode,@resultCount,@outputBytes,@createdAt)`,
      ).run({
        ...record,
        turnId: record.turnId ?? null,
        revision: record.revision ?? null,
        callId: record.callId ?? null,
        reasonCode: record.reasonCode ?? null,
        resultCount: record.resultCount ?? null,
        outputBytes: record.outputBytes ?? null,
      });
      return record;
    },
    listByMeeting(meetingId: string, limit = 100): MeetingToolCallRecord[] {
      const rows = db.prepare(
        `SELECT * FROM meeting_tool_calls WHERE meeting_id=? ORDER BY created_at DESC LIMIT ?`,
      ).all(meetingId, Math.max(1, Math.min(500, limit))) as Array<Record<string, unknown>>;
      return rows.map((row) => ({
        id: String(row.id), meetingId: String(row.meeting_id), speakerId: String(row.speaker_id),
        turnId: row.turn_id as string | null, revision: row.revision as number | null,
        callId: row.call_id as string | null, toolName: row.tool_name as MeetingToolCallRecord['toolName'],
        grantVersion: Number(row.grant_version), status: row.status as MeetingToolCallStatus,
        reasonCode: row.reason_code as string | null, resultCount: row.result_count as number | null,
        outputBytes: row.output_bytes as number | null, createdAt: String(row.created_at),
      }));
    },
  };
}
