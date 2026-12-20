/**
 * v7.71 U5-1：安全门前的授权任务角色反馈契约 mock（提交校验与 Intent 工厂）。
 * 不接真实桌面写路由、input handler 或票据签发；伪造 trusted 字段一律拒绝，
 * 表现层只允许 gaze/face/subtitle 等非写通道。
 */
import { TRUSTED_ARG_FIELDS } from '../../agent/desktop-action';
import { isPlainObject } from '../../agent/desktop-action-json';
import {
  PERFORMANCE_PRIORITY,
  type PerformanceChannel,
  type PerformanceIntent,
  type PerformanceSource,
} from '../intent';
import {
  TASK_PERFORMANCE_TERMINALS,
  validTaskPerformanceAssociation,
  type TaskPerformanceAssociation,
  type TaskPerformanceTerminal,
} from './types';

/** 演出/模型侧 payload 不得出现的可信字段（复用 v7.10 denylist，另含审批/票据别名）。 */
export const TASK_PERFORMANCE_FORGERY_FIELDS = Object.freeze([
  ...TRUSTED_ARG_FIELDS, 'grantRef', 'ticketRef',
] as const);
const FORGERY_FIELD_SET: ReadonlySet<string> = new Set<string>(TASK_PERFORMANCE_FORGERY_FIELDS);

/** 本契约允许表现层使用的通道；desktop-write 永不允许。 */
const ALLOWED_CHANNELS = {
  'pre-action': ['gaze', 'face'],
  'result-expression': ['subtitle', 'face'],
} as const;

export type TaskPerformanceSubmissionKind = keyof typeof ALLOWED_CHANNELS;

export interface TaskPerformanceSubmissionCheck {
  accepted: boolean;
  reason?: string;
  forgedFields: string[];
  cleaned: Record<string, unknown>;
}

function collectForgedFields(root: unknown, found: string[] = [], path = '', depth = 0): string[] {
  if (depth > 8 || found.length >= 16) return found;
  if (Array.isArray(root)) {
    root.forEach((item, index) => collectForgedFields(item, found, `${path}[${index}]`, depth + 1));
    return found;
  }
  if (!isPlainObject(root)) return found;
  for (const key of Object.keys(root)) {
    if (FORGERY_FIELD_SET.has(key)) found.push(path === '' ? key : `${path}.${key}`);
  }
  for (const key of Object.keys(root)) {
    if (!FORGERY_FIELD_SET.has(key)) {
      collectForgedFields(root[key], found, path === '' ? key : `${path}.${key}`, depth + 1);
    }
  }
  return found;
}

/**
 * 校验演出侧提交：只接受 pre-action / result-expression，禁止 desktop-write 通道，
 * 任何位置出现受信任字段（approved/grantId/ticketId/...）一律拒绝而非静默剥离。
 */
export function checkTaskPerformanceSubmission(submission: unknown): TaskPerformanceSubmissionCheck {
  const deny = (reason: string, forgedFields: string[] = []): TaskPerformanceSubmissionCheck => ({
    accepted: false, reason, forgedFields, cleaned: {},
  });
  if (!submission || typeof submission !== 'object' || Array.isArray(submission)) {
    return deny('invalid-submission');
  }
  const record = submission as Record<string, unknown>;
  if (record.kind !== 'pre-action' && record.kind !== 'result-expression') {
    return deny('kind-not-allowed');
  }
  const allowed: readonly string[] = ALLOWED_CHANNELS[record.kind];
  if (record.channels !== undefined) {
    if (!Array.isArray(record.channels) || record.channels.some((item) => typeof item !== 'string')) {
      return deny('invalid-channels');
    }
    if (record.channels.includes('desktop-write')) return deny('write-channel-forbidden');
    if (record.channels.some((item) => !allowed.includes(item as string))) {
      return deny('channel-not-allowed');
    }
  }
  const forgedFields = collectForgedFields(submission);
  if (forgedFields.length > 0) return deny('forged-trusted-fields', forgedFields);
  const payload = record.payload === undefined ? {} : record.payload;
  if (!isPlainObject(payload)) return deny('invalid-payload');
  return { accepted: true, forgedFields: [], cleaned: { ...payload } };
}

export interface TaskIntentContext {
  actorId?: string;
  sceneId?: string;
  source?: PerformanceSource;
  createdAt: number;
  ttlMs?: number;
}

export function validIntentContext(context: unknown): context is TaskIntentContext {
  if (!context || typeof context !== 'object' || Array.isArray(context)) return false;
  const record = context as Record<string, unknown>;
  if (typeof record.createdAt !== 'number' || !Number.isFinite(record.createdAt)) return false;
  if (record.actorId !== undefined && (typeof record.actorId !== 'string' || !record.actorId.trim())) {
    return false;
  }
  if (record.sceneId !== undefined && (typeof record.sceneId !== 'string' || !record.sceneId.trim())) {
    return false;
  }
  if (record.ttlMs !== undefined &&
      (typeof record.ttlMs !== 'number' || !Number.isFinite(record.ttlMs) || record.ttlMs <= 0)) {
    return false;
  }
  return true;
}

function taskIntentBase(
  association: TaskPerformanceAssociation,
  context: TaskIntentContext,
  intentId: string,
  kind: string,
  payload: Record<string, unknown>,
  channels: readonly PerformanceChannel[],
): PerformanceIntent {
  return {
    intentId,
    source: context.source ?? 'desktop',
    actorId: context.actorId ?? 'actor:default',
    ...(context.sceneId ? { sceneId: context.sceneId } : {}),
    runId: association.runId,
    callId: association.callId,
    activityId: association.activityId,
    kind,
    payload,
    channels,
    priority: PERFORMANCE_PRIORITY.task,
    interruptPolicy: 'preempt',
    ...(context.ttlMs !== undefined ? { ttlMs: context.ttlMs } : {}),
    generation: association.generation,
    createdAt: context.createdAt,
    targetId: association.targetId,
    observationGeneration: association.observationGeneration,
  };
}

/** 预动作 Intent：只含 gaze/face，不带任何可信授权字段或 desktop-write 通道。 */
export function createTaskPreActionIntent(
  association: TaskPerformanceAssociation,
  context: TaskIntentContext,
  payload: Record<string, unknown> = {},
): PerformanceIntent | null {
  if (!validTaskPerformanceAssociation(association) || !validIntentContext(context)) return null;
  return taskIntentBase(
    association,
    context,
    `${association.intentId}:pre-action`,
    'task.pre-action',
    { ...payload, phase: 'pre-action' },
    ['gaze', 'face'],
  );
}

/** 结果表达 Intent：只按真实 resolution 表达，payload 仅 outcome/tone，不含文案或凭证。 */
export function createTaskResultExpressionIntent(
  association: TaskPerformanceAssociation,
  context: TaskIntentContext,
  outcome: TaskPerformanceTerminal,
): PerformanceIntent | null {
  if (!validTaskPerformanceAssociation(association) || !validIntentContext(context)) return null;
  if (!(TASK_PERFORMANCE_TERMINALS as readonly string[]).includes(outcome)) return null;
  const tone = outcome === 'completed' ? 'success'
    : outcome === 'failed' || outcome === 'denied' || outcome === 'expired' ? 'failure'
      : 'neutral';
  return taskIntentBase(
    association,
    context,
    `${association.intentId}:result-expression`,
    'task.result-expression',
    { outcome, tone },
    ['subtitle', 'face'],
  );
}
