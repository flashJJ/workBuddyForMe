import type {
  MeetingActionItemSource,
  MeetingActionItemStatus,
  MeetingMode,
  MeetingSpeakerKind,
  MeetingStatus,
} from '../schemas/work/meeting';

/** meetings 表行视图 */
export interface MeetingRecord {
  id: string;
  topic: string;
  /** assistants.id，2–4 个，顺序即席次 */
  memberIds: string[];
  mode: MeetingMode;
  /** models.id；null=系统默认对话模型 */
  modelId: string | null;
  status: MeetingStatus;
  /** 已用 auto 接龙轮次（硬上限 8） */
  autoRounds: number;
  createdAt: string;
  finishedAt: string | null;
  /** v6.20：缺省只用于旧备份/测试映射；服务端读取设置表获得完整值。 */
  memoryReadEnabled?: boolean;
  memoryCaptureEnabled?: boolean;
}

/** v7.1：会议发言引用的最小故事来源；禁止携带正文或授权集合。 */
export const MEETING_STORY_REF_LIMITS = {
  MAX_REFS: 8,
  JSON_MAX_CHARS: 8192,
} as const;

export const MEETING_STORY_REF_KINDS = ['review', 'event'] as const;
export type MeetingStoryRefKind = (typeof MEETING_STORY_REF_KINDS)[number];
export const MEETING_RECALL_PHASES = ['searching', 'used', 'empty', 'unavailable'] as const;
export type MeetingRecallPhase = (typeof MEETING_RECALL_PHASES)[number];

export interface MeetingStoryRef {
  kind: MeetingStoryRefKind;
  id: string;
  weekKey?: string;
  occurredAt?: string;
  sourceType?: string;
}

/** v7.3：会议级统一知识库授权；版本用于并发控制和审计，不代表不可撤销。 */
export interface MeetingKnowledgeGrant {
  enabled: boolean;
  knowledgeBaseId: string | null;
  grantVersion: number;
  updatedAt?: string;
}

/** 只保存文档定位与授权版本，禁止保存 query、片段正文或完整检索结果。 */
export interface MeetingKnowledgeRef {
  kind: 'knowledge';
  documentId: string;
  documentName: string;
  pageNo?: number | null;
  sectionPath?: string[];
  grantVersion: number;
  turnId?: string;
  /** 读取时按 documents.id 计算的可用性；不持久化、不进备份，缺失文档为 false。 */
  available?: boolean;
}

export const MEETING_KNOWLEDGE_REF_LIMITS = {
  MAX_REFS: 4,
  JSON_MAX_CHARS: 8192,
  SECTION_MAX: 8,
  SECTION_CHARS_MAX: 160,
} as const;

/** meeting_messages 表行视图（会内严格递增 seq） */
export interface MeetingMessageRecord {
  id: string;
  meetingId: string;
  seq: number;
  speakerKind: MeetingSpeakerKind;
  /** assistant id；user 为 null */
  speakerId: string | null;
  /** 渲染快照名（assistant 名 / 用户称呼），避免成员改名后历史失真 */
  speakerName: string;
  content: string;
  /** 当轮表情标签（可选，只驱动当场发言者） */
  emotionTag: string | null;
  /** auto 接龙被服务端截断的超长发言标记 */
  truncated?: boolean;
  /** v7.1：本轮实际使用的故事来源；旧消息为空数组。 */
  storyRefs?: MeetingStoryRef[];
  /** v7.3：本轮知识检索的最小文档来源；与故事来源分开持久化。 */
  knowledgeRefs?: MeetingKnowledgeRef[];
  createdAt: string;
}

/** 会议详情 = 会议行 + 全量消息（会场首屏/终态回放） */
export interface MeetingDetailView {
  meeting: MeetingRecord;
  messages: MeetingMessageRecord[];
  /** 成员实时档案（恢复后悬空成员会缺失，UI 标注） */
  members: Array<{ id: string; name: string; missing?: boolean }>;
  /** v6.19：当前是否有完整 turn 正在执行，供舞台/队列恢复 */
  turnActive?: boolean;
  /** 当前 turn 身份与单调状态版本；无执行轮次时为 null */
  turn?: { id: string; revision: number; state: 'running' | 'idle' | 'stopped' | 'interrupted' } | null;
}

/** v2.6：会议结论（一场会议至多一条当前结论） */
export interface MeetingConclusionRecord {
  meetingId: string;
  summary: string;
  decisions: string[];
  openQuestions: string[];
  /** 生成时实际使用的 models.id；null=当时系统默认 */
  modelId: string | null;
  generatedAt: string;
  editedAt: string | null;
}

/** v2.6：行动项（source=generated 随结论重生成替换；manual 保留） */
export interface MeetingActionItemRecord {
  id: string;
  meetingId: string;
  content: string;
  ownerLabel: string;
  ownerMemberId: string | null;
  dueAt: string | null;
  status: MeetingActionItemStatus;
  source: MeetingActionItemSource;
  sourceTurnId: string | null;
  linkedReminderId: string | null;
  linkedFlowRunId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** GET /api/meetings/:id/conclusion */
export interface MeetingConclusionView {
  conclusion: MeetingConclusionRecord | null;
  actionItems: MeetingActionItemRecord[];
}
