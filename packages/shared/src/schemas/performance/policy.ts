import type { CancelRequest, PerformanceIntent } from './intent';

/** 同 actor 同通道的最小冲突判定；不同通道默认可并行。 */
export function channelsOverlap(
  left: readonly string[],
  right: readonly string[],
): boolean {
  return left.some((channel) => right.includes(channel));
}

export type IntentConflict =
  | { conflict: false }
  | { conflict: true; reason: 'channel-busy' | 'stale-generation' | 'expired' };

/**
 * 纯仲裁：只比较显式状态，不读取时钟/全局变量。
 * current 为 null 表示通道空闲；同 intentId 视为重试，可覆盖。
 */
export function evaluateIntent(args: {
  candidate: PerformanceIntent;
  current?: PerformanceIntent | null;
  now: number;
}): IntentConflict {
  const { candidate, current, now } = args;
  if (candidate.ttlMs !== undefined && now > candidate.createdAt + candidate.ttlMs) {
    return { conflict: true, reason: 'expired' };
  }
  if (current && candidate.generation < current.generation) {
    return { conflict: true, reason: 'stale-generation' };
  }
  if (!current || current.intentId === candidate.intentId) return { conflict: false };
  if (!channelsOverlap(candidate.channels, current.channels)) return { conflict: false };
  if (candidate.interruptPolicy === 'parallel') return { conflict: false };
  if (candidate.interruptPolicy === 'reject') return { conflict: true, reason: 'channel-busy' };
  if (candidate.interruptPolicy === 'queue') return { conflict: true, reason: 'channel-busy' };
  // preempt：高/同优先级可抢占；低优先级仍拒绝，避免 idle 打断 script。
  return candidate.priority >= current.priority
    ? { conflict: false }
    : { conflict: true, reason: 'channel-busy' };
}

/** 取消范围匹配；generation 提供时必须一致，避免旧取消请求波及新代际。 */
export function cancelMatchesIntent(
  request: CancelRequest,
  intent: PerformanceIntent,
): boolean {
  if (request.actorId && request.actorId !== intent.actorId) return false;
  if (request.generation !== undefined && request.generation !== intent.generation) return false;
  switch (request.scope) {
    case 'intent':
      return request.id === intent.intentId;
    case 'activity':
      return intent.activityId !== undefined && request.id === intent.activityId;
    case 'run':
      return intent.runId === request.id;
    case 'scene':
      return intent.sceneId === request.id;
    case 'actor':
      return intent.actorId === request.id;
    case 'session':
      return true;
  }
}

/**
 * 模型可见 payload 顶层不得携带的可信字段。
 * 仅做顶层审计/剥离，不是递归安全清洗；任何授权消费者都不得从 payload 读取这些字段。
 * 旧 zod strict 入口会在更早阶段拒绝额外字段。
 */
export const TRUSTED_INTENT_FIELDS = [
  'approved', 'grantId', 'ticketId', 'policyHash', 'runGeneration', 'observationGeneration',
] as const;

export function stripUntrustedIntentFields(payload: unknown): {
  payload: unknown;
  removed: string[];
} {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { payload, removed: [] };
  }
  const record = { ...(payload as Record<string, unknown>) };
  const removed: string[] = [];
  for (const field of TRUSTED_INTENT_FIELDS) {
    if (field in record) {
      delete record[field];
      removed.push(field);
    }
  }
  return { payload: record, removed };
}
