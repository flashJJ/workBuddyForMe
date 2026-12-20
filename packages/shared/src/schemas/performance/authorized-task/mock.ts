/**
 * v7.71 U5-1：安全门前的授权任务角色反馈契约 mock（提交校验与 Intent 工厂）。
 * 不接真实桌面写路由、input handler 或票据签发；伪造 trusted 字段一律拒绝，
 * 表现层只允许 gaze/face/subtitle 等非写通道；结果表达 outcome 只从可信状态派生。
 */
import { isPlainObject } from '../../agent/desktop-action-json';
import {
  PERFORMANCE_PRIORITY,
  type PerformanceChannel,
  type PerformanceIntent,
  type PerformanceSource,
} from '../intent';
import { resolveTaskPerformanceOutcome } from './resolve';
import {
  TASK_PERFORMANCE_FORGERY_FIELDS,
  validTaskPerformanceAssociation,
  type TaskPerformanceAssociation,
  type TaskPerformanceState,
} from './types';

const FORGERY_FIELD_SET: ReadonlySet<string> = new Set<string>(TASK_PERFORMANCE_FORGERY_FIELDS);

/** 本契约允许表现层使用的通道；desktop-write 永不允许。 */
const ALLOWED_CHANNELS = {
  'pre-action': ['gaze', 'face'],
  'result-expression': ['subtitle', 'face'],
} as const;

export type TaskPerformanceSubmissionKind = keyof typeof ALLOWED_CHANNELS;

interface PreActionPayload {
  lookAt?: string;
}

export interface TaskPerformanceSubmissionCheck {
  accepted: boolean;
  reason?: string;
  forgedFields: string[];
  cleaned: Record<string, unknown>;
}

const MAX_SCAN_NODES = 512;

function collectForgedFields(
  root: unknown,
  found: string[] = [],
  path = '',
  ancestors: Set<object> = new Set<object>(),
  budget: { nodes: number } = { nodes: 0 },
): string[] {
  budget.nodes += 1;
  if (budget.nodes > MAX_SCAN_NODES) {
    found.push(path === '' ? '[limit]' : `${path}.[limit]`);
    return found;
  }
  if (Array.isArray(root)) {
    if (ancestors.has(root)) return found;
    ancestors.add(root);
    root.forEach((item, index) => collectForgedFields(item, found, `${path}[${index}]`, ancestors, budget));
    ancestors.delete(root);
    return found;
  }
  if (!isPlainObject(root)) return found;
  if (ancestors.has(root)) return found;
  ancestors.add(root);
  for (const key of Object.keys(root)) {
    if (FORGERY_FIELD_SET.has(key)) found.push(path === '' ? key : `${path}.${key}`);
  }
  for (const key of Object.keys(root)) {
    if (!FORGERY_FIELD_SET.has(key)) {
      collectForgedFields(root[key], found, path === '' ? key : `${path}.${key}`, ancestors, budget);
    }
  }
  ancestors.delete(root);
  return found;
}

function validPreActionPayload(payload: unknown): PreActionPayload | null {
  if (!isPlainObject(payload)) return null;
  for (const key of Object.keys(payload)) {
    if (key !== 'lookAt') return null;
  }
  if (payload.lookAt !== undefined) {
    if (typeof payload.lookAt !== 'string' || !payload.lookAt.trim() ||
        payload.lookAt.length > 128) return null;
    return { lookAt: payload.lookAt };
  }
  return {};
}

/**
 * 校验演出侧提交：只接受 pre-action / result-expression，禁止 desktop-write 通道，
 * 任何位置（不限深度、含数组/循环保护）出现受信任字段一律拒绝而非静默剥离；
 * payload 走最小白名单，结果表达不接受任何不可信载荷覆盖。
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
  if (record.kind === 'result-expression') {
    return Object.keys(payload).length === 0
      ? { accepted: true, forgedFields: [], cleaned: {} }
      : deny('payload-field-not-allowed');
  }
  const cleaned = validPreActionPayload(payload);
  if (!cleaned) return deny('payload-field-not-allowed');
  return { accepted: true, forgedFields: [], cleaned: { ...cleaned } };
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

function sameAssociation(
  left: TaskPerformanceAssociation,
  right: TaskPerformanceAssociation,
): boolean {
  return left.runId === right.runId && left.callId === right.callId &&
    left.intentId === right.intentId && left.activityId === right.activityId &&
    left.targetId === right.targetId &&
    left.observationGeneration === right.observationGeneration &&
    left.generation === right.generation && left.stopEpoch === right.stopEpoch;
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

/** 预动作 Intent：只含 gaze/face，payload 仅允许不透明 lookAt，不带可信字段或写通道。 */
export function createTaskPreActionIntent(
  association: TaskPerformanceAssociation,
  context: TaskIntentContext,
  payload: unknown = {},
): PerformanceIntent | null {
  if (!validTaskPerformanceAssociation(association) || !validIntentContext(context)) return null;
  if (collectForgedFields(payload).length > 0) return null;
  const cleaned = validPreActionPayload(payload);
  if (!cleaned) return null;
  return taskIntentBase(
    association,
    context,
    `${association.intentId}:pre-action`,
    'task.pre-action',
    { ...cleaned, phase: 'pre-action' },
    ['gaze', 'face'],
  );
}

/**
 * 结果表达 Intent：outcome 只能由服务端状态解析（resolveTaskPerformanceOutcome），
 * 不接受调用方直接指定；payload 仅 outcome/tone，不含文案或凭证。
 */
export function createTaskResultExpressionIntent(
  association: TaskPerformanceAssociation,
  context: TaskIntentContext,
  state: TaskPerformanceState,
): PerformanceIntent | null {
  if (!validTaskPerformanceAssociation(association) || !validIntentContext(context)) return null;
  if (!state || typeof state !== 'object' || state.stage !== 'result-expression') return null;
  if (!sameAssociation(association, state.association)) return null;
  const outcome = resolveTaskPerformanceOutcome(state);
  if (!outcome) return null;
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
