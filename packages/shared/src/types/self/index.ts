import type { Timestamped } from '../domain';

export type { SelfSettingsFields } from './settings';

/**
 * v5.8 桌宠自我体系（「有自己」）领域类型。
 *
 * 与操作者记忆（memory.ts）严格分离：
 * - 这里记录的是「她自己的经历、感受、心愿与做法」，第一人称；
 * - 用户事实/偏好/约束仍归 memories，不得写入本域。
 */

/** 自我记忆类别：经历 / 感受 / 她自己的偏好 / 承诺 / 边界 / 信念 */
export const SELF_MEMORY_KINDS = [
  'experience',
  'feeling',
  'preference',
  'promise',
  'boundary',
  'belief',
] as const;
export type SelfMemoryKind = (typeof SELF_MEMORY_KINDS)[number];

/** active=参与注入；candidate=待用户确认；archived=软遗忘；superseded=被新版本取代 */
export const SELF_MEMORY_STATUSES = ['candidate', 'active', 'archived', 'superseded'] as const;
export type SelfMemoryStatus = (typeof SELF_MEMORY_STATUSES)[number];

export const SELF_MEMORY_SOURCES = ['extract', 'reflect', 'relation', 'manual'] as const;
export type SelfMemorySource = (typeof SELF_MEMORY_SOURCES)[number];

/** 自我档案状态：active=启用；paused=暂停（不注入、不抽取、不发起）；archived=归档 */
export const SELF_PROFILE_STATUSES = ['active', 'paused', 'archived'] as const;
export type SelfProfileStatus = (typeof SELF_PROFILE_STATUSES)[number];

/** 心愿类别：想做什么 / 想知道 / 想照顾 / 打算怎么做 */
export const SELF_DESIRE_KINDS = ['want', 'curiosity', 'care', 'plan'] as const;
export type SelfDesireKind = (typeof SELF_DESIRE_KINDS)[number];

export const SELF_DESIRE_STATUSES = ['open', 'pursuing', 'satisfied', 'dropped', 'expired'] as const;
export type SelfDesireStatus = (typeof SELF_DESIRE_STATUSES)[number];

export const SELF_DESIRE_SOURCES = ['extract', 'reflect', 'conversation', 'manual'] as const;
export type SelfDesireSource = (typeof SELF_DESIRE_SOURCES)[number];

/** 反思记录状态：applied=已生效；pending=待用户确认；rejected=用户拒绝 */
export const SELF_REFLECTION_STATUSES = ['applied', 'pending', 'rejected'] as const;
export type SelfReflectionStatus = (typeof SELF_REFLECTION_STATUSES)[number];

export const SELF_REFLECTION_KINDS = ['daily', 'milestone', 'corrective'] as const;
export type SelfReflectionKind = (typeof SELF_REFLECTION_KINDS)[number];

/** 自学习策略域：时机 / 话题 / 语气 / 主动性 */
export const SELF_STRATEGY_DOMAINS = ['timing', 'topic', 'tone', 'initiative'] as const;
export type SelfStrategyDomain = (typeof SELF_STRATEGY_DOMAINS)[number];

export const SELF_STRATEGY_STATUSES = ['active', 'retired'] as const;
export type SelfStrategyStatus = (typeof SELF_STRATEGY_STATUSES)[number];

/** v5.10 纪念日类别：生日 / 纪念日 / 自定义 */
export const SELF_DATE_KINDS = ['birthday', 'anniversary', 'custom'] as const;
export type SelfDateKind = (typeof SELF_DATE_KINDS)[number];

export const SELF_EVENT_ACTORS = ['self', 'user', 'system'] as const;
export type SelfEventActor = (typeof SELF_EVENT_ACTORS)[number];

/** 审计动作（与 contracts.md 第 6 节同源） */
export const SELF_EVENT_ACTIONS = [
  'profile.create',
  'profile.update',
  'profile.reset',
  'memory.extract',
  'memory.extract_failed',
  'memory.relation',
  'memory.confirm',
  'memory.archive',
  'memory.delete',
  'memory.supersede',
  'desire.create',
  'desire.update',
  'desire.satisfy',
  'desire.drop',
  'desire.express',
  'reflect.run',
  'reflect.failed',
  'reflect.apply',
  'reflect.reject',
  'strategy.create',
  'strategy.update',
  'strategy.retire',
  'initiative.send',
  'initiative.blocked',
  'initiative.replied',
  'initiative.ignored',
  'export',
  'import',
  'date.create',
  'date.update',
  'date.delete',
  'date.remind',
  'review.remind',
  'pause',
  'resume',
] as const;
export type SelfEventAction = (typeof SELF_EVENT_ACTIONS)[number];

/** 自我档案：一个形象（avatarModelId）一份 */
export interface SelfProfile extends Timestamped {
  id: string;
  selfKey: string;
  displayName: string;
  selfReference: string | null;
  /** 她记得的来历（首次生成，可编辑） */
  origin: string | null;
  /** 当前自我叙事（第一人称短叙事） */
  narrative: string;
  narrativeVersion: number;
  traits: string[];
  likes: string[];
  dislikes: string[];
  boundaries: string[];
  status: SelfProfileStatus;
  originStoryAt: string | null;
  lastReflectedAt: string | null;
}

/** 自传体记忆：第一人称经历/感受/承诺/信念 */
export interface SelfMemory extends Timestamped {
  id: string;
  selfKey: string;
  kind: SelfMemoryKind;
  content: string;
  importance: number;
  confidence: number;
  status: SelfMemoryStatus;
  source: SelfMemorySource;
  sourceConversationId: string | null;
  sourceMessageId: string | null;
  subjectKey: string | null;
  occurredAt: string | null;
  recallCount: number;
  lastRecalledAt: string | null;
  reviewRequired: boolean;
}

/** 心愿：她现在想做的事 */
export interface SelfDesire extends Timestamped {
  id: string;
  selfKey: string;
  kind: SelfDesireKind;
  content: string;
  intensity: number;
  status: SelfDesireStatus;
  source: SelfDesireSource;
  originMemoryId: string | null;
  cooldownUntil: string | null;
  expiresAt: string | null;
  lastActedAt: string | null;
  actCount: number;
}

/** 反思记录：叙事版本与回滚依据 */
export interface SelfReflection {
  id: string;
  selfKey: string;
  kind: SelfReflectionKind;
  summary: string;
  narrativeBefore: string | null;
  narrativeAfter: string;
  narrativeVersion: number;
  status: SelfReflectionStatus;
  memoryCount: number;
  watermarkMemoryId: string | null;
  createdAt: string;
}

/** 自学习策略：从行为结果里长出来的做法 */
export interface SelfStrategy extends Timestamped {
  id: string;
  selfKey: string;
  domain: SelfStrategyDomain;
  key: string;
  statement: string;
  confidence: number;
  trials: number;
  successes: number;
  status: SelfStrategyStatus;
  lastUsedAt: string | null;
  lastOutcomeAt: string | null;
  /** 用户编辑过文案：反思 hints 不再覆盖 statement */
  locked: boolean;
  /** 最后一次用户编辑时间 */
  editedAt: string | null;
}

/** 审计事件 */
export interface SelfEvent {
  id: string;
  selfKey: string;
  actor: SelfEventActor;
  action: SelfEventAction;
  targetKind: string | null;
  targetId: string | null;
  summary: string | null;
  createdAt: string;
}

/** v5.10 纪念日：公历月日，按年重复 */
export interface SelfDate extends Timestamped {
  id: string;
  selfKey: string;
  kind: SelfDateKind;
  title: string;
  month: number;
  day: number;
  /** 起始年；为空时只记月日，不算第 N 个 */
  year: number | null;
  leadDays: number;
  enabled: boolean;
  /** 最近一次提醒对应的发生日（本地 YYYY-MM-DD） */
  lastAnnouncedOn: string | null;
}

/** 面板视图：附带下一次发生信息 */
export interface SelfDateView extends SelfDate {
  /** 距离下一次发生日的自然日差；停用或未来起始年为 null */
  daysUntil: number | null;
  /** 第 N 个；无 year 时 null */
  ordinal: number | null;
  /** 下一次发生日（本地 YYYY-MM-DD）；停用或未来起始年为 null */
  nextOn: string | null;
}

export interface SelfDateInput {
  kind?: SelfDateKind;
  title: string;
  month: number;
  day: number;
  year?: number | null;
  leadDays?: number;
  enabled?: boolean;
}

/** 时间线来源：档案 / 关系里程碑 / 自我记忆 / 纪念日 */
export type SelfTimelineKind = 'profile' | 'milestone' | 'memory' | 'date';

export interface SelfTimelineEntry {
  id: string;
  kind: SelfTimelineKind;
  at: string;
  title: string;
  refKind: string | null;
  refId: string | null;
}

/** 面板时间信息：相处天数、上次聊天、下一个日子、本周统计 */
export interface SelfTemporalOverview {
  daysTogether: number;
  lastChatAt: string | null;
  nextDate: SelfDateView | null;
  weekly: {
    memories: number;
    milestones: number;
    initiatives: number;
    replies: number;
  };
}

/** v5.9 导入：请求体即导出文件（反思/审计接受但忽略） */
export interface SelfImportPayload {
  format: 'wbfm-self-export';
  version: 1;
  exportedAt?: string;
  self: {
    selfKey: string;
    displayName?: string;
    profile?: Partial<SelfProfile> | null;
  };
  memories?: SelfMemory[];
  desires?: SelfDesire[];
  strategies?: SelfStrategy[];
  /** v5.10：纪念日（缺省视为空；只导入可重建字段） */
  dates?: Array<Pick<SelfDate, 'kind' | 'title' | 'month' | 'day' | 'year' | 'leadDays' | 'enabled'>>;
  reflections?: unknown[];
  events?: unknown[];
}

export interface SelfImportResult {
  sourceSelfKey: string;
  imported: { memories: number; desires: number; strategies: number; dates: number };
  skipped: { memories: number; desires: number; strategies: number; dates: number };
  profileUpdated: boolean;
}
