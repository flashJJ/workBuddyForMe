import {
  createCharacterCardRepository,
  createMeetingMemorySourceRepo,
  createMeetingMemorySettingsRepo,
  createMeetingRepository,
  createMemoryRepository,
} from '@wbfm/database';
import { parseCharacterCard } from '@wbfm/shared/character-card';
import {
  createMeetingSpeaker,
  completeMeetingText,
  createMeetingMemoryReader,
  type MeetingServiceDeps,
} from '@wbfm/core/meeting';
import { buildPersonaBlock, resolveChatTargetForModelId } from '@wbfm/core/chat';
import { recallMeetingStory } from '@wbfm/core/story-line';
import { createRetrievalService } from '@wbfm/core/retrieval';
import { createMeetingKnowledgeContext } from '@wbfm/core/meeting';
import type { MemoryService } from '@wbfm/core/memory';
import type { ServiceDeps } from '@wbfm/core/services';
import type { AssistantsService } from '@wbfm/core/services';

/**
 * v1.9 M3 会议服务生产装配（web 容器）：
 * - 共用模型：会议 model_id → 系统默认；
 * - 发言客户端：无工具纯对话；
 * - 成员姓名取助手表；人格只取该成员自己的 v1.8 角色卡（绝不注入其他成员卡）。
 */
export function createMeetingDeps(
  deps: ServiceDeps,
  assistants: AssistantsService,
  memories: MemoryService,
  getMeetings?: () => { generateMemoryCandidates: (id: string) => Promise<unknown> },
): MeetingServiceDeps {
  const getAssistant = (id: string) => assistants.list().find((a) => a.id === id) ?? null;
  const settings = createMeetingMemorySettingsRepo(deps.db);
  const meetingRepo = createMeetingRepository(deps.db, {
    onInvalidStoryRefs: (diagnostic) => {
      console.warn('[meeting:story-refs]', diagnostic);
    },
  });
  const reader = createMeetingMemoryReader({
    memory: memories,
    repo: createMemoryRepository(deps.db),
    sources: createMeetingMemorySourceRepo(deps.db),
  });
  const retrieval = createRetrievalService(deps);
  const retrieveKnowledge = retrieval.retrieve.bind(retrieval);

  return {
    db: deps.db,
    ...(deps.audit ? { audit: deps.audit } : {}),
    permissions: deps.permissions,
    agentPolicy: deps.agentPolicy,
    retrieveKnowledge,
    memory: memories,
    isMemoryEnabled: (id) => getAssistant(id)?.memoryEnabled === true,
    onMeetingFinished: (meetingId) => {
      // 只自动整理候选，不直接写正式记忆；错误由候选批次状态与手动重试承接。
      void getMeetings?.().generateMemoryCandidates(meetingId).catch(() => {
        // 自动整理是 best-effort：失败批次/手动重试由候选服务与页面承接，不影响会议收尾。
      });
    },
    resolveTarget: (modelId) => resolveChatTargetForModelId(deps, modelId),
    createSpeaker: (target) => createMeetingSpeaker(target),
    complete: (target, params) => completeMeetingText(target, params),
    getMemberName: (id) => getAssistant(id)?.name ?? null,
    getPersonaBlock: (id) => {
      const assistant = getAssistant(id);
      const cardId = assistant?.cardId;
      if (!cardId) return null;
      const card = createCharacterCardRepository(deps.db).findById(cardId);
      if (!card) return null;
      const parsed = parseCharacterCard(card.rawMarkdown);
      return parsed.ok ? buildPersonaBlock(parsed.card) : null;
    },
    readMeetingMemory: async (params) => {
      if (!settings.get(params.meetingId).readEnabled) return { block: null };
      const enabled = params.memberIds.filter((id) => getAssistant(id)?.memoryEnabled === true);
      if (!enabled.includes(params.speakerId)) return { block: null };
      return reader.read({ ...params, memberIds: enabled });
    },
    readMeetingStory: (params) => {
      // 成员关系以数据库最新行为准；params.memberIds 只用于本轮其他会议语义。
      const enabledMembers = () => (meetingRepo.findById(params.meetingId)?.memberIds ?? [])
        .filter((id) => getAssistant(id)?.memoryEnabled === true);
      const current = () => {
        const meeting = meetingRepo.findById(params.meetingId);
        if (!meeting || meeting.status !== 'active') return false;
        return enabledMembers().includes(params.speakerId);
      };
      const canRecall = () => current() && settings.get(params.meetingId).storyRecallEnabled;
      if (!canRecall()) return null;
      return {
        isCurrent: current,
        canRecall,
        recall: (input, signal) => {
          if (signal?.aborted || !canRecall()) throw new Error('meeting story recall unavailable');
          return recallMeetingStory(deps.db, {
            assistantId: params.speakerId,
            // 每次执行重新读取会议成员与助手开关，避免首轮快照扩大授权集合。
            meetingMemberIds: enabledMembers(),
            signal,
          }, input);
        },
      };
    },
    readMeetingKnowledge: (knowledgeParams) => createMeetingKnowledgeContext({
      deps,
      retrieveChunks: retrieveKnowledge,
      getMeeting: (id) => meetingRepo.findById(id),
    }, knowledgeParams),
    onEvent: (meetingId, event) => {
      // v2.20：只落图需要的事件；delta 是流式帧，error 不进入图
      if (event.event === 'meeting_delta' || event.event === 'meeting_story_recall' || event.event === 'error') return;
      deps.events?.record({
        scope: 'meeting',
        scopeId: meetingId,
        type: event.event === 'meeting_turn' ? 'meeting_turn_start' : event.event,
        payload: event.data,
      });
    },
  };
}
