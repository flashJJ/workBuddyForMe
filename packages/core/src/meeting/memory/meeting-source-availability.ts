import {
  createMeetingConclusionRepository,
  createMeetingRepository,
  type DatabaseInstance,
  type MeetingMemorySourceRecord,
} from '@wbfm/database';

/** v6.21：管理页与故事线共用同一份来源/证据可用性判定。 */
export function listMeetingSourceAvailability(db: DatabaseInstance, sources: MeetingMemorySourceRecord[]) {
  const meetings = createMeetingRepository(db);
  const conclusions = createMeetingConclusionRepository(db);
  return sources.map((source) => {
    const meetingAvailable = Boolean(meetings.findById(source.meetingId));
    const messageIds = new Set(meetingAvailable
      ? meetings.listMessages(source.meetingId).map((message) => message.id)
      : []);
    const actionIds = new Set(meetingAvailable
      ? conclusions.listActionItems(source.meetingId).map((item) => item.id)
      : []);
    const missingEvidenceCount = source.evidence.filter((item) => {
      if (!meetingAvailable || (item.meetingId && item.meetingId !== source.meetingId)) return true;
      if (item.type === 'meeting_message') return !messageIds.has(item.refId);
      if (item.type === 'meeting_conclusion') {
        return item.refId !== source.meetingId || !conclusions.getConclusion(source.meetingId);
      }
      if (item.type === 'meeting_action_item') return !actionIds.has(item.refId);
      return true;
    }).length;
    return { ...source, meetingAvailable, missingEvidenceCount };
  });
}
