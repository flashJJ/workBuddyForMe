/**
 * v7.22：会议单成员发言调用（记忆/故事/知识上下文、流式回调与迟到结果守卫）。
 * 从 meeting-runner.ts 抽出，保持原调用顺序与错误分支语义不变。
 */
import type { MeetingKnowledgeRef, MeetingRecord, MeetingStoryRef } from '@wbfm/shared/types';
import { readRunnerKnowledge } from '../knowledge/runner-budget';
import type {
  MeetingEvent,
  MeetingKnowledgeContext,
  MeetingServiceDeps,
  MeetingStoryRecallContext,
} from '../meeting-types';
import { runnerContextsCurrent } from '../turn/runner-turn-current';

export type SpeakTurnOutcome =
  | { kind: 'ok'; raw: string; storyRefs?: MeetingStoryRef[]; knowledgeRefs?: MeetingKnowledgeRef[] }
  | { kind: 'stale' }
  | { kind: 'aborted'; error: unknown }
  | { kind: 'speaker-error'; message: string };

export interface SpeakTurnInput {
  deps: MeetingServiceDeps;
  meeting: MeetingRecord;
  speakerId: string;
  speakerIds: string[];
  system: string;
  userContent: string;
  signal: AbortSignal;
  turnCurrent: () => boolean;
  knowledgeBudget: { remaining: number };
  emit: (event: MeetingEvent) => void;
  turnId?: string;
  turnRevision?: number;
  isTurnCurrent?: () => boolean;
}

export async function speakMeetingTurn(input: SpeakTurnInput): Promise<SpeakTurnOutcome> {
  const { deps, meeting, speakerId, speakerIds, signal, turnCurrent, emit } = input;
  let storyContext: MeetingStoryRecallContext | null = null;
  let knowledgeContext: MeetingKnowledgeContext | null = null;
  try {
    if (deps.readMeetingStory && !signal.aborted) {
      try {
        storyContext = deps.readMeetingStory({
          meetingId: meeting.id, speakerId, memberIds: speakerIds, signal,
        });
      } catch {
        storyContext = null;
      }
    }
    knowledgeContext = readRunnerKnowledge(deps, input.knowledgeBudget, {
      meetingId: meeting.id, speakerId, memberIds: speakerIds,
      turnId: input.turnId, revision: input.turnRevision, signal,
      isTurnCurrent: input.isTurnCurrent,
    });
    const target = deps.resolveTarget(meeting.modelId);
    const speaker = deps.createSpeaker(target, speakerId);
    const result = await speaker.speak({
      system: input.system,
      userContent: input.userContent,
      signal,
      ...(storyContext ? { storyRecall: storyContext } : {}),
      ...(knowledgeContext ? { knowledge: knowledgeContext } : {}),
      ...(input.turnId && input.turnRevision !== undefined
        ? { turn: { id: input.turnId, revision: input.turnRevision,
          ...(input.isTurnCurrent ? { isCurrent: input.isTurnCurrent } : {}) } } : {}),
      onKnowledgePhase: (phase) => {
        if (signal.aborted || knowledgeContext?.isCurrent() === false) return;
        emit({ event: 'meeting_story_recall',
          data: { meetingId: meeting.id, speakerId, phase, kind: 'knowledge' } });
      },
      onKnowledgeDiagnostic: (diagnostic) => {
        console.warn('[meeting:knowledge]', { meetingId: meeting.id, speakerId,
          turnId: input.turnId, turnRevision: input.turnRevision, ...diagnostic });
      },
      onRecallPhase: (phase) => {
        if (signal.aborted || storyContext?.isCurrent() === false) return;
        emit({
          event: 'meeting_story_recall',
          data: { meetingId: meeting.id, speakerId, phase },
        });
      },
      onRecallDiagnostic: (diagnostic) => {
        console.warn('[meeting:story-recall]', {
          meetingId: meeting.id, speakerId, turnRevision: input.turnRevision, ...diagnostic,
        });
      },
      onDelta: (full) => {
        if (signal.aborted || !turnCurrent() || storyContext?.isCurrent() === false
          || knowledgeContext?.isCurrent() === false) return;
        emit({
          event: 'meeting_delta',
          data: { meetingId: meeting.id, speakerId, content: full },
        });
      },
    });
    if (!runnerContextsCurrent(turnCurrent, storyContext, knowledgeContext)) return { kind: 'stale' };
    // 某些 provider/测试传输会忽略 abort 并晚到成功响应；停止后不得再落库或继续下一位。
    if (signal.aborted) throw new Error('aborted');
    return { kind: 'ok', raw: result.content, storyRefs: result.storyRefs, knowledgeRefs: result.knowledgeRefs };
  } catch (error) {
    if (signal.aborted) return { kind: 'aborted', error };
    if (!runnerContextsCurrent(turnCurrent, storyContext, knowledgeContext)) return { kind: 'stale' };
    return { kind: 'speaker-error', message: error instanceof Error ? error.message : '模型调用失败' };
  }
}
