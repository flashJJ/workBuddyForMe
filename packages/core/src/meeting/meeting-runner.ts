/**
 * v1.9 M3 会议一轮发言执行器：串行模型调用 + 落库 + 事件广播。
 * 纯执行单元：调度决策（manual/all/auto 序列与校验）在 meeting-service，
 * 转录/system 构建与截断在 meeting-protocol。同一时刻单调用、单 AbortSignal。
 */
import type { MeetingMode } from '@wbfm/shared/schemas';
import { MEETING_LIMITS } from '@wbfm/shared/schemas';
import type { MeetingMessageRecord, MeetingRecord } from '@wbfm/shared/types';
import type { MeetingRepository } from '@wbfm/database';
import { zhCN } from '@wbfm/shared/i18n';
import type { RunEventBus } from '../agents/runtime/run-event-bus';
import type { MeetingServiceDeps } from './meeting-types';
import type { MeetingEvent } from './meeting-types';
import { readRunnerKnowledge } from './knowledge/runner-budget';
import { createRunnerTurnCurrent, runnerContextsCurrent } from './turn/runner-turn-current';
import {
  buildMeetingSystem,
  buildTranscriptLines,
  clipSpeech,
  extractAutoSuggestion,
  validateAutoNext,
} from './meeting-protocol';

const TEMPLATES = zhCN.meeting.system;
const USER_LABEL = TEMPLATES.userLabel;

export interface RunTurnOptions {
  meeting: MeetingRecord;
  /** 用户这一轮已落库的消息（system 转录之外的本轮锚点来源） */
  userContent: string;
  mode: MeetingMode;
  /** manual：@ 序列；all：全成员；auto：接龙首位（service 已决策） */
  initialSpeakerIds: string[];
  signal: AbortSignal;
  /** v7.1：仅用于无正文诊断；v7.3 起与 turnId 一起用于归因。 */
  turnRevision?: number;
  turnId?: string;
  /** v7.3：本次用户 turn 共享的知识检索预算，跨串行成员累计。 */
  knowledgeBudget?: { remaining: number };
  isTurnCurrent?: () => boolean;
  /** 单个成员发言失败时的错误出口（不杀会议，本轮停止） */
  onSpeakerError: (speakerId: string, message: string) => void;
}

/** 执行结果：auto 接龙是否耗尽/被拒（service 据此收回 manual） */
export interface RunTurnResult {
  endedChain: boolean;
}

/**
 * 跑一轮（可能含多位串行发言者）。
 * auto 模式每收完一条即做下一位校验，非法建议终止接龙。
 */
export async function runMeetingTurn(
  deps: MeetingServiceDeps,
  repo: MeetingRepository,
  bus: Pick<RunEventBus<MeetingEvent>, 'publish'>,
  options: RunTurnOptions,
): Promise<RunTurnResult> {
  const { meeting, mode, signal } = options;
  const queue = [...options.initialSpeakerIds];
  const speakerIds = meeting.memberIds;
  let previousAssistantSpeaker: string | null = null;
  let endedChain = false; const knowledgeBudget = options.knowledgeBudget ?? { remaining: 4 };

  const emit = (event: MeetingEvent): void => bus.publish(event);
  const statusEvent = (
    status: MeetingRecord['status'],
    nextMode: MeetingMode,
    autoRounds: number,
  ): MeetingEvent => ({
    event: 'meeting_status',
    data: { meetingId: meeting.id, status, mode: nextMode, autoRounds },
  });

  const persistAssistant = (
    speakerId: string,
    content: string,
    storyRefs?: import('@wbfm/shared/types').MeetingStoryRef[],
    knowledgeRefs?: import('@wbfm/shared/types').MeetingKnowledgeRef[],
  ): MeetingMessageRecord => {
    const name = deps.getMemberName(speakerId) ?? '';
    const clipped = clipSpeech(content);
    const message = repo.appendMessage({
      meetingId: meeting.id,
      speakerKind: 'assistant',
      speakerId,
      speakerName: name,
      content: clipped.text,
      emotionTag: null,
      truncated: clipped.truncated,
      ...(storyRefs ? { storyRefs } : {}),
      ...(knowledgeRefs ? { knowledgeRefs } : {}),
    });
    emit({ event: 'meeting_message', data: { meetingId: meeting.id, message } });
    return message;
  };

  while (queue.length > 0) {
    if (signal.aborted) throw new Error('aborted');
    const speakerId = queue.shift()!;
    const turnCurrent = createRunnerTurnCurrent(deps, speakerId, options.isTurnCurrent);
    const selfName = deps.getMemberName(speakerId);
    if (!selfName || !speakerIds.includes(speakerId)) {
      // 成员在执行期被删除/越权 id：跳过且不调模型
      endedChain = true;
      break;
    }

    const autoRoundsNow = repo.findById(meeting.id)?.autoRounds ?? meeting.autoRounds;
    // auto 首位（用户发起的接龙第一人）计第 1 轮；后续轮次由建议校验通过后累加。
    // 这样总助手发言数硬顶 8（首位 + 7 次建议），第 8 位后的任何建议都被拒绝。
    if (mode === 'auto' && previousAssistantSpeaker === null && autoRoundsNow === 0) {
      repo.addAutoRound(meeting.id);
    }
    emit({
      event: 'meeting_turn',
      data: {
        meetingId: meeting.id,
        mode,
        speakerIds: [speakerId],
        autoRounds: repo.findById(meeting.id)?.autoRounds ?? 1,
        // v2.20：落库消息数作为轮次身份，实时与快照图节点一致
        turnIndex: repo.listMessages(meeting.id).length,
      },
    });

    // 每一次调用都从落库转录重建 [system, user]，永不制造假多轮
    const transcript = buildTranscriptLines(
      repo.listMessages(meeting.id).map((m) => ({
        speakerKind: m.speakerKind,
        speakerName: m.speakerName,
        content: m.content,
      })),
    );
    const userContent = buildUserAnchor(mode, options.userContent, previousAssistantSpeaker === null);
    let memoryBlock: string | null = null;
    if (deps.readMeetingMemory) {
      try {
        const memory = await deps.readMeetingMemory({
          meetingId: meeting.id,
          topic: meeting.topic,
          speakerId,
          memberIds: speakerIds,
          userAnchor: userContent,
          recentTranscript: transcript,
          signal,
        });
        memoryBlock = memory.block;
      } catch {
        memoryBlock = null;
      }
    }
    const system = buildMeetingSystem({
      selfName,
      userLabel: USER_LABEL,
      personaBlock: deps.getPersonaBlock(speakerId),
      transcriptLines: transcript,
      identityRuleTemplate: TEMPLATES.identityRule,
      lengthRule: TEMPLATES.lengthRule,
      memoryBlock,
    });

    let raw = '';
    let storyContext: import('./meeting-types').MeetingStoryRecallContext | null = null;
    let storyRefs: import('@wbfm/shared/types').MeetingStoryRef[] | undefined;
    let knowledgeContext: import('./meeting-types').MeetingKnowledgeContext | null = null;
    let knowledgeRefs: import('@wbfm/shared/types').MeetingKnowledgeRef[] | undefined;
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
      knowledgeContext = readRunnerKnowledge(deps, knowledgeBudget, {
        meetingId: meeting.id, speakerId, memberIds: speakerIds,
        turnId: options.turnId, revision: options.turnRevision, signal,
        isTurnCurrent: options.isTurnCurrent,
      });
      const target = deps.resolveTarget(meeting.modelId);
      const speaker = deps.createSpeaker(target, speakerId);
      const result = await speaker.speak({
        system,
        userContent,
        signal,
        ...(storyContext ? { storyRecall: storyContext } : {}),
        ...(knowledgeContext ? { knowledge: knowledgeContext } : {}),
        ...(options.turnId && options.turnRevision !== undefined
          ? { turn: { id: options.turnId, revision: options.turnRevision,
            ...(options.isTurnCurrent ? { isCurrent: options.isTurnCurrent } : {}) } } : {}),
        onKnowledgePhase: (phase) => {
          if (signal.aborted || knowledgeContext?.isCurrent() === false) return;
          emit({ event: 'meeting_story_recall',
            data: { meetingId: meeting.id, speakerId, phase, kind: 'knowledge' } });
        },
        onKnowledgeDiagnostic: (diagnostic) => {
          console.warn('[meeting:knowledge]', { meetingId: meeting.id, speakerId,
            turnId: options.turnId, turnRevision: options.turnRevision, ...diagnostic });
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
            meetingId: meeting.id, speakerId, turnRevision: options.turnRevision, ...diagnostic,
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
      if (!runnerContextsCurrent(turnCurrent, storyContext, knowledgeContext)) {
        endedChain = true;
        break;
      }
      // 某些 provider/测试传输会忽略 abort 并晚到成功响应；停止后不得再落库或继续下一位。
      if (signal.aborted) throw new Error('aborted');
      raw = result.content;
      storyRefs = result.storyRefs;
      knowledgeRefs = result.knowledgeRefs;
    } catch (error) {
      if (signal.aborted) throw error;
      if (!runnerContextsCurrent(turnCurrent, storyContext, knowledgeContext)) {
        endedChain = true;
        break;
      }
      options.onSpeakerError(speakerId, error instanceof Error ? error.message : '模型调用失败');
      endedChain = mode === 'auto';
      break;
    }

    if (!turnCurrent() || signal.aborted) { endedChain = true; break; }
    // auto：剥离尾部 JSON 建议后再落库（标记块不是发言内容）
    const parsed = mode === 'auto' ? extractAutoSuggestion(raw) : { speech: raw, nextSpeakerName: null };
    persistAssistant(speakerId, parsed.speech, storyRefs, knowledgeRefs);

    if (mode === 'all') {
      previousAssistantSpeaker = speakerId;
      continue;
    }
    if (mode === 'manual') {
      // manual 队列可能含多位 @ 成员，逐位串行（不做建议、不追加），继续下一位
      previousAssistantSpeaker = speakerId;
      continue;
    }

    // auto 接龙：服务端校验下一位
    const updated = repo.findById(meeting.id)!;
    const decision = validateAutoNext({
      suggestedName: parsed.nextSpeakerName,
      members: speakerIds
        .map((id) => ({ id, name: deps.getMemberName(id) ?? '' }))
        .filter((m) => m.name),
      currentSpeakerId: speakerId,
      previousSpeakerId: previousAssistantSpeaker,
      nextRound: updated.autoRounds + 1,
    });
    previousAssistantSpeaker = speakerId;
    if (decision.ok && updated.autoRounds + 1 <= MEETING_LIMITS.AUTO_ROUNDS_MAX) {
      repo.addAutoRound(meeting.id);
      queue.push(decision.speakerId);
    } else {
      endedChain = true;
      break;
    }
  }

  const currentMeeting = repo.findById(meeting.id);
  const stillActive = currentMeeting?.status === 'active';
  if (stillActive && (mode === 'all' || (mode === 'auto' && endedChain))) {
    repo.updateMode(meeting.id, 'manual');
    emit(statusEvent('active', 'manual', repo.findById(meeting.id)?.autoRounds ?? 0));
  }
  return { endedChain };
}

/** 本轮唯一 user 锚点内容：all/auto 包调度指令，manual 原样（含 @ 文本） */
function buildUserAnchor(mode: MeetingMode, content: string, isFirst: boolean): string {
  if (mode === 'all') return `${TEMPLATES.allDirective}\n\n本轮议题/追问：${content}`;
  if (mode === 'auto') {
    return isFirst
      ? `${TEMPLATES.autoDirective}\n\n议题：${content}`
      : `${TEMPLATES.autoDirective}\n\n请就上面的最新转录继续发言。`;
  }
  return content;
}
