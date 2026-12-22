/** 会议记忆候选校验/视图/确认辅助（从 meeting-memory-candidate-service.ts 外提，守 260 行预警） */
import { ApiError } from '@wbfm/shared/errors';
import type {
  MeetingMemoryCandidate,
  MeetingMemoryCandidateView,
  MeetingMemoryConfirmationResult,
  MeetingMemoryEventType,
  MeetingRecord,
  MemoryEvidence,
} from '@wbfm/shared/types';
import type { DraftMeetingMemoryCandidate } from '../meeting-memory-candidate-protocol';

export const EVENT_TYPES: MeetingMemoryEventType[] = [
  'summary', 'decision', 'commitment', 'relationship', 'preference',
];

export interface CandidateRecipientScope {
  requireMeeting: (meetingId: string) => MeetingRecord;
  getMemberName: (id: string) => string | null;
  isMemoryEnabled: (id: string) => boolean;
}

export function assertCandidateRecipients(
  scope: CandidateRecipientScope,
  meetingId: string,
  recipientIds: string[],
  existingRecipientIds: string[] = [],
): string[] {
  const meeting = scope.requireMeeting(meetingId);
  const existing = new Set(existingRecipientIds);
  const unique = [...new Set(recipientIds)];
  if (unique.length === 0) throw ApiError.validation('至少选择一位记忆接收者');
  for (const id of unique) {
    if (!meeting.memberIds.includes(id) || !scope.getMemberName(id)) {
      throw ApiError.validation('接收者不是当前会议的有效成员');
    }
    // 编辑时允许保留/移除原有关闭成员，但不能把已关闭成员新增到候选。
    if (!scope.isMemoryEnabled(id) && !existing.has(id)) {
      throw ApiError.validation('该助手已关闭长期记忆');
    }
  }
  return unique.sort();
}

export function validateCandidateEvidence(input: {
  meetingId: string;
  draft: DraftMeetingMemoryCandidate;
  messages: ReadonlyMap<string, { seq: number }>;
  hasConclusion: boolean;
  actionIds: ReadonlySet<string>;
}): MemoryEvidence[] {
  const evidence = Array.isArray(input.draft.evidence) ? input.draft.evidence : [];
  const valid = evidence.filter((item) => {
    if (item.meetingId && item.meetingId !== input.meetingId) return false;
    if (item.type === 'meeting_message') {
      const message = input.messages.get(item.refId);
      return Boolean(message && (!item.seq || message.seq === item.seq));
    }
    if (item.type === 'meeting_conclusion') {
      return Boolean(input.hasConclusion && item.refId === input.meetingId);
    }
    if (item.type === 'meeting_action_item') return input.actionIds.has(item.refId);
    return false;
  });
  if (valid.length === 0) throw new Error('候选缺少本会议有效证据');
  return valid.map((item) => ({ ...item, meetingId: input.meetingId }));
}

export function summarizeCandidateCounts(
  items: MeetingMemoryCandidate[],
): MeetingMemoryCandidateView['counts'] {
  return {
    ready: items.filter((item) => item.status === 'ready').length,
    confirmed: items.filter((item) => item.status === 'confirmed').length,
    discarded: items.filter((item) => item.status === 'discarded').length,
    selected: items.filter((item) => item.status === 'ready' && item.selected).length,
  };
}

export function replayConfirmedCandidate(
  candidate: MeetingMemoryCandidate,
  result: MeetingMemoryConfirmationResult,
): boolean {
  if (candidate.status !== 'confirmed' || !candidate.confirmedMemoryId) return false;
  result.skipped += 1;
  result.items.push({ candidateId: candidate.id, editVersion: candidate.editVersion,
    memoryId: candidate.confirmedMemoryId, action: candidate.confirmationAction ?? 'replay' });
  return true;
}
