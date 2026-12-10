import { createMeetingToolCallRepo } from '@wbfm/database';
import type { MeetingServiceDeps, MeetingKnowledgeContext } from '../meeting-types';

interface Budget { remaining: number }

/** 每个用户 turn 一份；跨串行 speaker 共享，不能在 speaker 工厂内重置。 */
export function createKnowledgeBudget(): Budget {
  return { remaining: 4 };
}

export function consumeKnowledgeBudget(
  deps: MeetingServiceDeps,
  budget: Budget,
  identity: { meetingId: string; speakerId: string; turnId?: string; revision?: number },
): boolean {
  if (budget.remaining <= 0) {
    try {
      createMeetingToolCallRepo(deps.db).record({
        meetingId: identity.meetingId, speakerId: identity.speakerId,
        turnId: identity.turnId, revision: identity.revision,
        status: 'budget_exhausted', reasonCode: 'TURN_KNOWLEDGE_BUDGET',
      });
    } catch { /* 审计旁路失败不改变无预算语义 */ }
    return false;
  }
  budget.remaining -= 1;
  return true;
}

export function readRunnerKnowledge(
  deps: MeetingServiceDeps,
  budget: Budget,
  params: {
    meetingId: string; speakerId: string; memberIds: string[];
    turnId?: string; revision?: number; signal: AbortSignal; isTurnCurrent?: () => boolean;
  },
): MeetingKnowledgeContext | null {
  if (!deps.readMeetingKnowledge || !params.turnId || params.revision === undefined || params.signal.aborted) {
    return null;
  }
  try {
    return deps.readMeetingKnowledge({
      meetingId: params.meetingId,
      speakerId: params.speakerId,
      memberIds: params.memberIds,
      turnId: params.turnId,
      revision: params.revision,
      signal: params.signal,
      isTurnCurrent: params.isTurnCurrent,
      remainingCalls: () => budget.remaining,
      consumeCall: () => consumeKnowledgeBudget(deps, budget, {
        meetingId: params.meetingId, speakerId: params.speakerId,
        turnId: params.turnId, revision: params.revision,
      }),
    });
  } catch {
    return null;
  }
}
