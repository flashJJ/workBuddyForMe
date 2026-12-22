/**
 * v7.22：会议结论与行动项行映射（从 meeting-conclusion-repo.ts 抽出）。
 */
import type { MeetingActionItemStatus } from '@wbfm/shared/schemas';
import type {
  MeetingActionItemRecord,
  MeetingConclusionRecord,
} from '@wbfm/shared/types';

export interface ConclusionRow {
  meeting_id: string;
  summary: string;
  decisions_json: string;
  open_questions_json: string;
  model_id: string | null;
  generated_at: string;
  edited_at: string | null;
}

export interface ActionItemRow {
  id: string;
  meeting_id: string;
  content: string;
  owner_label: string;
  owner_member_id: string | null;
  due_at: string | null;
  status: string;
  source: string;
  source_turn_id: string | null;
  linked_reminder_id: string | null;
  linked_flow_run_id: string | null;
  created_at: string;
  updated_at: string;
}

function parseStringArray(raw: string, field: string, meetingId: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) return parsed.filter((x): x is string => typeof x === 'string');
  } catch {
    // fall through
  }
  throw new Error(`meeting_conclusions.${field} 损坏：${meetingId}`);
}

export function mapConclusion(row: ConclusionRow): MeetingConclusionRecord {
  return {
    meetingId: row.meeting_id,
    summary: row.summary,
    decisions: parseStringArray(row.decisions_json, 'decisions_json', row.meeting_id),
    openQuestions: parseStringArray(
      row.open_questions_json,
      'open_questions_json',
      row.meeting_id,
    ),
    modelId: row.model_id,
    generatedAt: row.generated_at,
    editedAt: row.edited_at,
  };
}

export function mapActionItem(row: ActionItemRow): MeetingActionItemRecord {
  return {
    id: row.id,
    meetingId: row.meeting_id,
    content: row.content,
    ownerLabel: row.owner_label,
    ownerMemberId: row.owner_member_id,
    dueAt: row.due_at,
    status: row.status as MeetingActionItemStatus,
    source: row.source as MeetingActionItemRecord['source'],
    sourceTurnId: row.source_turn_id,
    linkedReminderId: row.linked_reminder_id,
    linkedFlowRunId: row.linked_flow_run_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
