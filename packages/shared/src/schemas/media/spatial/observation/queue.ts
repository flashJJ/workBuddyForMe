/** v7.68 M0：观察展示队列纯契约（优先级/上限/去重/过期/审计 token）；仅渲染层内存使用，不持久化。 */
import {
  OBSERVATION_SCENE_TTL_MS,
  type ObservationSceneSummary,
} from './contracts';

/** 待展示队列上限（内存单实例） */
export const OBSERVATION_QUEUE_MAX = 8;
/** `high` 展示的最短全局间隔（秒级防抖，不受 normal 的 5 分钟主动冷却约束） */
export const OBSERVATION_HIGH_MIN_INTERVAL_MS = 30_000;

export const OBSERVATION_QUEUE_PRIORITIES = ['user_once', 'high', 'normal'] as const;
export type ObservationQueuePriority = (typeof OBSERVATION_QUEUE_PRIORITIES)[number];
export type ObservationQueueTrigger = 'scheduled' | 'user_once';

/** 队列调度审计 token（均满足 observationAuditEvent 的 token 白名单正则） */
export const OBSERVATION_QUEUE_AUDIT_TOKENS = [
  'queued',
  'deferred-soft-gate',
  'deferred-slot-busy',
  'deferred-cooldown-global',
  'dropped-expired',
  'dropped-lower-priority',
  'cooldown-fingerprint',
  'hard-gate-cleared',
  'surfaced-high',
  'surfaced-normal',
  'surfaced-user-once',
] as const;
export type ObservationQueueAuditToken = (typeof OBSERVATION_QUEUE_AUDIT_TOKENS)[number];

export interface QueuedObservation {
  /** 仅调试/审计的递增内存 id */
  id: string;
  scene: ObservationSceneSummary;
  priority: ObservationQueuePriority;
  trigger: ObservationQueueTrigger;
  enqueuedAt: number;
  /** 默认 scene.at + OBSERVATION_SCENE_TTL_MS；过期丢弃，不补播 */
  expiresAt: number;
}

export interface ObservationQueueEnqueueInput {
  scene: ObservationSceneSummary;
  trigger: ObservationQueueTrigger;
  now: number;
  id: string;
}

export interface ObservationQueueEnqueueResult {
  queue: QueuedObservation[];
  /** 新事件是否最终留在队列中（重复被忽略或自身被上限丢弃时为 false） */
  queued: boolean;
  audit: ObservationQueueAuditToken[];
}

const PRIORITY_RANK: Record<ObservationQueuePriority, number> = {
  user_once: 0,
  high: 1,
  normal: 2,
};

export function observationQueuePriorityRank(priority: ObservationQueuePriority): number {
  return PRIORITY_RANK[priority];
}

/** 显式 user_once 独立最优先；主动 high > normal；low 与敏感场景不入展示队列。 */
export function resolveObservationQueuePriority(
  scene: Pick<ObservationSceneSummary, 'salience' | 'sensitive'>,
  trigger: ObservationQueueTrigger,
): ObservationQueuePriority | null {
  if (scene.sensitive) return null;
  if (trigger === 'user_once') return 'user_once';
  if (scene.salience === 'high') return 'high';
  if (scene.salience === 'normal') return 'normal';
  return null;
}

export function observationQueueExpiresAt(scene: Pick<ObservationSceneSummary, 'at'>): number {
  return scene.at + OBSERVATION_SCENE_TTL_MS;
}

export function isObservationQueueExpired(
  item: Pick<QueuedObservation, 'expiresAt'>,
  now: number,
): boolean {
  return now > item.expiresAt;
}

/** 排序：user_once > high > normal；同级按入队先后 FIFO，id 仅作稳定次序兜底。 */
export function sortObservationQueue(items: readonly QueuedObservation[]): QueuedObservation[] {
  return [...items].sort((a, b) =>
    observationQueuePriorityRank(a.priority) - observationQueuePriorityRank(b.priority) ||
    a.enqueuedAt - b.enqueuedAt ||
    a.id.localeCompare(b.id));
}

/** 同指纹只保留一条：更高优先级替换；同级且新场景更晚则刷新场景与过期时间（保留原入队位置）。 */
function mergeDuplicate(
  existing: QueuedObservation,
  incoming: QueuedObservation,
  candidate: QueuedObservation,
): QueuedObservation | null {
  const existingRank = observationQueuePriorityRank(existing.priority);
  const incomingRank = observationQueuePriorityRank(incoming.priority);
  if (incomingRank < existingRank) return candidate;
  if (incomingRank === existingRank && incoming.scene.at > existing.scene.at) {
    return { ...existing, scene: incoming.scene, trigger: incoming.trigger, expiresAt: incoming.expiresAt };
  }
  return null;
}

/** 满队列时选出应丢弃项：最低优先级（rank 最大）中最旧入队者。 */
function pickVictimIndex(items: readonly QueuedObservation[]): number {
  let victimIndex = 0;
  for (let index = 1; index < items.length; index += 1) {
    const candidate = items[index]!;
    const victim = items[victimIndex]!;
    const candidateRank = observationQueuePriorityRank(candidate.priority);
    const victimRank = observationQueuePriorityRank(victim.priority);
    if (candidateRank > victimRank ||
        (candidateRank === victimRank && candidate.enqueuedAt < victim.enqueuedAt)) {
      victimIndex = index;
    }
  }
  return victimIndex;
}

/**
 * 入队纯函数：过滤 low/敏感、过期丢弃、同指纹去重、上限丢弃最低优先级最旧项。
 * 返回新数组与脱敏审计 token，不修改入参。
 */
export function enqueueObservationScene(
  existing: readonly QueuedObservation[],
  input: ObservationQueueEnqueueInput,
): ObservationQueueEnqueueResult {
  const { scene, trigger, now, id } = input;
  const priority = resolveObservationQueuePriority(scene, trigger);
  if (!priority) return { queue: [...existing], queued: false, audit: [] };
  const expiresAt = observationQueueExpiresAt(scene);
  if (now > expiresAt) return { queue: [...existing], queued: false, audit: ['dropped-expired'] };

  const next = [...existing];
  const incoming: QueuedObservation = { id, scene, priority, trigger, enqueuedAt: now, expiresAt };
  const duplicateIndex = next.findIndex((item) => item.scene.fingerprint === scene.fingerprint);
  let inserted: QueuedObservation;
  if (duplicateIndex >= 0) {
    const merged = mergeDuplicate(next[duplicateIndex]!, incoming, incoming);
    if (!merged) return { queue: sortObservationQueue(next), queued: false, audit: [] };
    next[duplicateIndex] = merged;
    inserted = merged;
  } else {
    next.push(incoming);
    inserted = incoming;
  }

  const audit: ObservationQueueAuditToken[] = [];
  let queued = true;
  if (next.length > OBSERVATION_QUEUE_MAX) {
    const [victim] = next.splice(pickVictimIndex(next), 1);
    if (victim === inserted) queued = false;
    audit.push('dropped-lower-priority');
  }
  if (queued) audit.unshift('queued');
  return { queue: sortObservationQueue(next), queued, audit };
}
