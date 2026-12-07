import {
  createMeetingMemorySettingsRepo,
  createMeetingMemorySourceRepo,
} from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import type { MeetingService, MeetingServiceDeps } from '../meeting-types';
import { createMeetingMemoryCandidateService } from './meeting-memory-candidate-service';

type MemoryExtension = Pick<
  MeetingService,
  | 'getMemorySettings'
  | 'updateMemorySettings'
  | 'getMemoryCandidates'
  | 'generateMemoryCandidates'
  | 'editMemoryCandidate'
  | 'discardMemoryCandidate'
  | 'confirmMemoryCandidates'
  | 'updateMemoryGrants'
  | 'getMemoryGrants'
  | 'getMemorySources'
>;

export function createMeetingMemoryServiceExtension(
  deps: MeetingServiceDeps,
  requireMeeting: (meetingId: string) => import('@wbfm/shared/types').MeetingRecord,
): MemoryExtension {
  const settings = createMeetingMemorySettingsRepo(deps.db);
  const sources = createMeetingMemorySourceRepo(deps.db);
  const candidates = deps.memory
    ? createMeetingMemoryCandidateService({
        db: deps.db,
        requireMeeting,
        getMemberName: deps.getMemberName,
        isMemoryEnabled: deps.isMemoryEnabled ?? (() => true),
        resolveTarget: deps.resolveTarget,
        complete: deps.complete,
        memory: deps.memory,
      })
    : null;
  const required = () => {
    if (!candidates) throw ApiError.validation('记忆服务未启用');
    return candidates;
  };

  return {
    getMemorySettings(meetingId) {
      requireMeeting(meetingId);
      return settings.get(meetingId);
    },
    updateMemorySettings(meetingId, patch) {
      requireMeeting(meetingId);
      return settings.update(meetingId, patch);
    },
    getMemoryCandidates: (id) => required().view(id),
    generateMemoryCandidates: (id, force = false) => required().generate(id, { force }),
    editMemoryCandidate: (id, candidateId, patch) =>
      required().editCandidate(id, candidateId, patch),
    discardMemoryCandidate: (id, candidateId, version) =>
      required().discard(id, candidateId, version),
    confirmMemoryCandidates: (id, input) => required().confirm(id, input),
    updateMemoryGrants(memoryId, assistantIds) {
      const memory = deps.memory?.get(memoryId);
      if (!memory || memory.scope !== 'meeting') throw ApiError.notFound('会议记忆', memoryId);
      const meetingId = sources.listByMemory(memoryId)[0]?.meetingId;
      if (!meetingId) throw ApiError.validation('记忆缺少会议来源');
      sources.replaceGrants(memoryId, required().assertRecipients(meetingId, assistantIds));
    },
    getMemoryGrants: (memoryId) => sources.listGrants(memoryId),
    getMemorySources: (memoryId) => sources.listByMemory(memoryId),
  };
}
