import type { SseEvent } from '@wbfm/shared/api';
import type {
  MeetingActionItemCreateInput,
  MeetingActionItemUpdateInput,
  MeetingConclusionUpdateInput,
  MeetingCreateInput,
  MeetingMode,
} from '@wbfm/shared/schemas';
import type {
  MeetingActionItemRecord,
  MeetingConclusionView,
  MeetingDetailView,
  MeetingMessageRecord,
  MeetingRecord,
  MeetingMemorySettings,
  MeetingKnowledgeGrant,
  MeetingMemoryCandidateView,
  MeetingMemoryConfirmationResult,
  MeetingRecallPhase,
} from '@wbfm/shared/types';
import type { DatabaseInstance } from '@wbfm/database';
import type { ResolvedChatTarget } from '../chat/context/model-resolver';
import type { MeetingStoryRef } from '@wbfm/shared/types';
import type { MeetingStoryRecallInput } from '@wbfm/shared/schemas';

/** 由服务端装配的单用途故事回忆；身份和会议成员集合在闭包内固定。 */
export interface MeetingStoryRecallContext {
  recall: (input: MeetingStoryRecallInput, signal?: AbortSignal) => MeetingStoryRecallExecution;
  /** 会议仍 active、speaker 仍在最新成员集合且启用记忆；关闭开关不改变此项。 */
  isCurrent: () => boolean;
  /** 开关仍允许发起新查询；缺省沿用 isCurrent（旧测试/轻量装配）。 */
  canRecall?: () => boolean;
}

export interface MeetingStoryRecallExecution {
  output: string;
  refs: MeetingStoryRef[];
  count: number;
  truncated: boolean;
}

/** 服务端绑定的单库知识检索；模型参数不能覆盖身份或库。 */
export interface MeetingKnowledgeContext {
  grantVersion: number;
  remainingCalls: () => number;
  consumeCall: () => boolean;
  isCurrent: () => boolean;
  /** 全局/策略允许；与会议成员、授权版本和 turn 当前性分开，拒绝时不冒充旧 turn。 */
  isAllowed?: () => boolean;
  retrieve: (input: { query: string; topK?: number; callId?: string }, signal?: AbortSignal)
    => Promise<MeetingKnowledgeExecution>;
}

export interface MeetingKnowledgeExecution {
  output: string;
  refs: import('@wbfm/shared/types').MeetingKnowledgeRef[];
  count: number;
  truncated: boolean;
  outputBytes: number;
}

export type { MeetingRecallPhase };

export interface MeetingSpeakerResult {
  content: string;
  storyRefs?: MeetingStoryRef[];
  knowledgeRefs?: import('@wbfm/shared/types').MeetingKnowledgeRef[];
  recallPhase?: MeetingRecallPhase;
}

/** 会议线上事件（机械派生于 SSE 真源，service/总线/舞台共用） */
export type MeetingEvent = SseEvent<
  | 'meeting_turn' | 'meeting_delta' | 'meeting_story_recall' | 'meeting_message'
  | 'meeting_status' | 'meeting_turn_state' | 'error'
>;

/** 单次模型发言请求；仅显式启用故事回忆时允许一次只读工具。 */
export interface SpeakParams {
  system: string;
  userContent: string;
  signal?: AbortSignal;
  /** 流式回调：参数为该成员本轮累计全文 */
  onDelta?: (fullText: string) => void;
  storyRecall?: MeetingStoryRecallContext;
  knowledge?: MeetingKnowledgeContext;
  /** v7.3：当前活动 turn 的可信身份；由 runner 注入，不接受模型参数。 */
  turn?: { id: string; revision: number; isCurrent?: () => boolean };
  onKnowledgePhase?: (phase: MeetingRecallPhase) => void;
  onKnowledgeDiagnostic?: (diagnostic: {
    reason: 'invalid-args' | 'query-failed' | 'timeout' | 'stale' | 'budget' | 'denied';
    count?: number; outputBytes?: number;
  }) => void;
  onRecallPhase?: (phase: MeetingRecallPhase) => void;
  /** 只携带固定失败类别与数量/字节；禁止传上游错误原文、参数或故事正文。 */
  onRecallDiagnostic?: (diagnostic: {
    reason: 'invalid-args' | 'query-failed' | 'stale' | 'truncated';
    count?: number;
    outputBytes?: number;
    truncated?: boolean;
  }) => void;
}

export interface MeetingSpeaker {
  speak(params: SpeakParams): Promise<MeetingSpeakerResult>;
}

export type { MeetingStoryRef };

/** submitTurn 结果（manual 无 @ 时 triggered=false，不产生模型调用） */
export interface SubmitTurnResult {
  triggered: boolean;
  speakerIds: string[];
  /** v6.19：true=相同 clientRequestId 的首次结果重放，未创建新 turn */
  replayed?: boolean;
  /** v7.2：该请求对应的旧进程 turn 已中断，未自动重放模型。 */
  interrupted?: boolean;
}

export interface MeetingServiceDeps {
  db: DatabaseInstance;
  /** v7.3：授权变更/拒绝审计；生产应提供，测试缺省沿用 auditCritical 兼容语义 */
  audit?: import('../governance/audit').AuditService;
  permissions?: import('../services/base/deps').ServiceDeps['permissions'];
  agentPolicy?: import('../services/base/deps').ServiceDeps['agentPolicy'];
  retrieveKnowledge?: import('../retrieval/retrieval-service').RetrievalService['retrieve'];
  /** 会议共用模型解析（null=系统默认对话模型；成员模型不参与，人格只来自角色卡） */
  resolveTarget: (modelId: string | null) => ResolvedChatTarget;
  /** 发言客户端工厂（测试注入脚本化 speaker；memberId 供人格/脚本路由，模型会议共用） */
  createSpeaker: (target: ResolvedChatTarget, memberId: string) => MeetingSpeaker;
  /** v2.6：一次性文本补全（结论生成/长转录分段压缩），无工具 */
  complete: (
    target: ResolvedChatTarget,
    params: { system: string; user: string; signal?: AbortSignal },
  ) => Promise<string>;
  /** 成员实时姓名；成员已删除返回 null（创建时校验，执行期兜底） */
  getMemberName: (assistantId: string) => string | null;
  /** 成员角色卡正文（buildPersonaBlock 结果；无卡/缺失返回 null） */
  getPersonaBlock: (assistantId: string) => string | null;
  /** v6.20：逐发言者读取授权记忆；未提供时保持 v6.19 的纯转录行为。 */
  readMeetingMemory?: (params: {
    meetingId: string;
    topic: string;
    speakerId: string;
    memberIds: string[];
    userAnchor: string;
    recentTranscript: string[];
    signal?: AbortSignal;
  }) => Promise<{ block: string | null }>;
  /** v7.1：按当前 speaker 创建故事回忆上下文；关闭/不可用时返回 null。 */
  readMeetingStory?: (params: {
    meetingId: string;
    speakerId: string;
    memberIds: string[];
    signal?: AbortSignal;
  }) => MeetingStoryRecallContext | null;
  /** v7.3：按当前会议授权创建知识上下文；未启用/预算耗尽返回 null。 */
  readMeetingKnowledge?: (params: {
    meetingId: string;
    speakerId: string;
    memberIds: string[];
    turnId: string;
    revision: number;
    remainingCalls: () => number;
    consumeCall: () => boolean;
    signal?: AbortSignal;
    /** 由活动 turn 登记表注入；旧 turn 不得在新代际继续检索或落来源。 */
    isTurnCurrent?: () => boolean;
  }) => MeetingKnowledgeContext | null;
  /** v6.20：长期记忆服务；未注入时候选整理/确认不可用。 */
  memory?: import('../memory/memory-service').MemoryService;
  /** v6.20：助手记忆总开关；生产由助手服务提供，测试默认开启。 */
  isMemoryEnabled?: (assistantId: string) => boolean;
  /** finished 且当前 turn 收尾后触发；实现必须自行吞错，不得阻塞会议主链路。 */
  onMeetingFinished?: (meetingId: string) => void;
  /** v2.20：事件写入回调（best-effort；用于 session_events 的 meeting scope） */
  onEvent?: (meetingId: string, event: MeetingEvent) => void;
}

export interface MeetingService {
  /** 创建会议：成员必须全部存在且共用模型可解析，否则抛 ApiError */
  create(input: MeetingCreateInput): MeetingRecord;
  list(): MeetingRecord[];
  getDetail(id: string): MeetingDetailView | null;
  /** 用户发言/调度动作；异步执行（不绑 SSE 生命周期），active 会议重复提交 409 */
  submitTurn(meetingId: string, content: string, clientRequestId?: string): SubmitTurnResult;
  updateMode(meetingId: string, mode: MeetingMode): void;
  /** 手动结束（active→finished）；活跃发言先 abort */
  finish(meetingId: string): void;
  /** 打断（active→aborted）；活跃发言 abort，running 未执行直接收敛 */
  abort(meetingId: string): void;
  /** v6.19：停止当前完整 turn，保留会议 active；等待执行锁释放，幂等 */
  stopCurrentTurn(meetingId: string): Promise<{ stopped: boolean }>;
  isActive(meetingId: string): boolean;
  /** 只读观察（会场页/舞台）；非活跃返回 null，调用方回落落库回放 */
  observe(meetingId: string): AsyncIterableIterator<MeetingEvent> | null;
  /** v2.6：读取结论 + 行动项（无结论时 conclusion=null） */
  getConclusion(meetingId: string): MeetingConclusionView;
  /** v2.6：对 finished 会议生成结构化结论；失败不落伪结论 */
  generateConclusion(meetingId: string): Promise<MeetingConclusionView>;
  /** v2.6：编辑结论正文（summary/decisions/openQuestions） */
  updateConclusion(meetingId: string, input: MeetingConclusionUpdateInput): MeetingConclusionView;
  /** v2.6：行动项列表/新增/更新（取消=status=cancelled，不物理删除） */
  listActionItems(meetingId: string): MeetingActionItemRecord[];
  createActionItem(meetingId: string, input: MeetingActionItemCreateInput): MeetingActionItemRecord;
  updateActionItem(
    meetingId: string,
    itemId: string,
    input: MeetingActionItemUpdateInput,
  ): MeetingActionItemRecord;
  getMemorySettings(meetingId: string): MeetingMemorySettings;
  updateMemorySettings(
    meetingId: string,
    patch: { readEnabled?: boolean; captureEnabled?: boolean; storyRecallEnabled?: boolean },
  ): MeetingMemorySettings;
  getKnowledgeGrant(meetingId: string): MeetingKnowledgeGrant;
  updateKnowledgeGrant(
    meetingId: string,
    input: import('@wbfm/shared/schemas').MeetingKnowledgeGrantUpdateInput,
  ): MeetingKnowledgeGrant;
  getMemoryCandidates(meetingId: string): MeetingMemoryCandidateView;
  generateMemoryCandidates(meetingId: string, force?: boolean): Promise<MeetingMemoryCandidateView>;
  editMemoryCandidate(
    meetingId: string,
    candidateId: string,
    patch: {
      editVersion: number; content?: string; kind?: 'fact' | 'preference' | 'event' | 'relationship';
      eventType?: import('@wbfm/shared/types').MeetingMemoryEventType;
      importance?: number; selected?: boolean; recipientIds?: string[];
    },
  ): import('@wbfm/shared/types').MeetingMemoryCandidate | null;
  discardMemoryCandidate(
    meetingId: string, candidateId: string, editVersion: number,
  ): import('@wbfm/shared/types').MeetingMemoryCandidate | null;
  confirmMemoryCandidates(
    meetingId: string,
    input: { requestId: string; candidates: Array<{ candidateId: string; editVersion: number }> },
  ): Promise<MeetingMemoryConfirmationResult>;
  updateMemoryGrants(memoryId: string, assistantIds: string[]): void;
  getMemoryGrants(memoryId: string): import('@wbfm/shared/types').MeetingMemoryGrant[];
  getMemorySources(memoryId: string): import('@wbfm/shared/types').MeetingMemorySourceView[];
}

export type {
  MeetingActionItemRecord,
  MeetingConclusionView,
  MeetingCreateInput,
  MeetingDetailView,
  MeetingMessageRecord,
  MeetingRecord,
};
