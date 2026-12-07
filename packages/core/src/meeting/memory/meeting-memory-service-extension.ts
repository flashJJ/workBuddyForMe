import {
  createMeetingConclusionRepository,
  createMeetingMemoryCandidateRepo,
  createMeetingMemorySettingsRepo,
  createMeetingMemorySourceRepo,
  createMeetingRepository,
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
  const batches = createMeetingMemoryCandidateRepo(deps.db);
  const meetings = createMeetingRepository(deps.db);
  const conclusions = createMeetingConclusionRepository(deps.db);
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
      const meeting = requireMeeting(meetingId);
      const current = settings.get(meetingId);
      if (patch.readEnabled !== undefined && patch.readEnabled !== current.readEnabled && meeting.status !== 'active') {
        throw ApiError.conflict('会议结束后不能修改记忆读取设置');
      }
      if (patch.captureEnabled !== undefined && patch.captureEnabled !== current.captureEnabled && batches.latestBatch(meetingId)) {
        throw ApiError.conflict('会后记忆整理已创建，整理开关不能再修改');
      }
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
      if (sources.listByMemory(memoryId).length === 0) {
        throw ApiError.validation('记忆缺少会议来源');
      }
      const current = new Set(sources.listGrants(memoryId).map((grant) => grant.assistantId));
      const next = [...new Set(assistantIds)];
      if (next.length === 0 || next.some((id) => !current.has(id))) {
        throw ApiError.validation('只能保留或撤回已有接收者，不能新增授权成员');
      }
      sources.replaceGrants(memoryId, next);
    },
    getMemoryGrants: (memoryId) => sources.listGrants(memoryId),
    getMemorySources(memoryId) {
      return sources.listByMemory(memoryId).map((source) => {
        const meetingAvailable = Boolean(meetings.findById(source.meetingId));
        const messageIds = new Set(
          meetingAvailable
            ? meetings.listMessages(source.meetingId).map((message) => message.id)
            : [],
        );
        const actionIds = new Set(
          meetingAvailable
            ? conclusions.listActionItems(source.meetingId).map((item) => item.id)
            : [],
        );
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
    },
  };
}
