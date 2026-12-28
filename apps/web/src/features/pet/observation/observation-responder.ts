/**
 * v7.68 M1：观察事件队列状态机（单展示槽串行、优先级出队、分层冷却/门禁/过期与脱敏审计）。
 * 不抢占当前展示：入队 → 槽空闲且软门禁解除时 drain；硬门禁立即清队且不补播；不产生任何工具调用/写动作。
 */
import {
  OBSERVATION_AUDIT_RING_MAX,
  OBSERVATION_HIGH_MIN_INTERVAL_MS,
  OBSERVATION_PROACTIVE_MIN_INTERVAL_MS,
  OBSERVATION_SAME_FINGERPRINT_COOLDOWN_MS,
  enqueueObservationScene,
  isObservationAuditToken,
  resolveObservationQueuePriority,
  type ObservationQueueAuditToken,
  type ObservationQueuePriority,
  type ObservationQueueTrigger,
  type ObservationSceneSummary,
  type QueuedObservation,
} from '@wbfm/shared/schemas';

export interface ObservationResponderGates {
  // 硬门禁：立即清空队列与当前观察展示，恢复后不补播
  quiet?: boolean;
  sleeping?: boolean;
  meeting?: boolean;
  fullscreen?: boolean;
  privacy?: boolean;
  userPaused?: boolean;
  voiceActive?: boolean;
  userInteracting?: boolean;
  // 软门禁：保留队列暂缓出队，解除后按优先级继续
  typing?: boolean;
  occupied?: boolean;
  slotBusy?: boolean;
}

export interface ObservationSurfaced {
  scene: ObservationSceneSummary;
  trigger: ObservationQueueTrigger;
  priority: ObservationQueuePriority;
}

export interface ObservationResponderAuditEntry {
  at: number;
  token: ObservationQueueAuditToken;
}

export interface ObservationResponder {
  /** 场景入队并尝试出队；返回此刻应展示的场景（门禁/冷却/槽忙时返回 null，等 drain） */
  consider(
    scene: ObservationSceneSummary | null | undefined,
    now: number,
    gates?: ObservationResponderGates,
    trigger?: ObservationQueueTrigger,
  ): ObservationSurfaced | null;
  /** 展示槽空闲、软门禁解除或定时器唤醒后尝试按优先级出队 */
  drain(now: number, gates?: ObservationResponderGates): ObservationSurfaced | null;
  /** 硬门禁/清理：清空待展示队列与当前观察展示标记（冷却账本保留）；返回是否清掉了内容 */
  clearQueue(now?: number): boolean;
  /** 当前观察展示自然结束（气泡/高亮/提案关闭/到期）：释放槽位，由调用方继续 drain */
  releaseSlot(): void;
  /** 暂停/清除/卸载/敏感兜底：队列、展示标记、冷却账本与审计全部清空 */
  clear(): void;
  getQueue(): readonly QueuedObservation[];
  getAudit(): readonly ObservationResponderAuditEntry[];
  /** 队列下次需要唤醒的绝对时间（过期清理或冷却到期）；无队列/硬门禁返回 null */
  nextWakeAt(now: number, gates?: ObservationResponderGates): number | null;
}

const GATE_KEYS = [
  'quiet', 'sleeping', 'meeting', 'fullscreen', 'privacy', 'userPaused', 'voiceActive', 'userInteracting',
  'typing', 'occupied', 'slotBusy',
] as const;

/** 门禁布尔签名，供 hook 精确判断门禁变化（不依赖对象引用） */
export function observationGatesSignature(gates: ObservationResponderGates): string {
  return GATE_KEYS.map((key) => (gates[key] ? '1' : '0')).join('');
}

export function resolveObservationHardGate(gates: ObservationResponderGates): string | null {
  if (gates.quiet) return 'quiet';
  if (gates.sleeping) return 'sleeping';
  if (gates.privacy) return 'privacy';
  if (gates.meeting) return 'meeting';
  if (gates.fullscreen) return 'fullscreen';
  if (gates.userPaused) return 'user-paused';
  if (gates.voiceActive) return 'voice-active';
  if (gates.userInteracting) return 'user-interacting';
  return null;
}

function isActiveCooldown(now: number, lastAt: number | undefined, cooldownMs: number): boolean {
  return typeof lastAt === 'number' && Number.isFinite(lastAt) && now - lastAt < cooldownMs;
}

function surfacedToken(priority: ObservationQueuePriority): ObservationQueueAuditToken {
  if (priority === 'user_once') return 'surfaced-user-once';
  if (priority === 'high') return 'surfaced-high';
  return 'surfaced-normal';
}

export function createObservationResponder(): ObservationResponder {
  let lastProactiveAt: number | undefined;
  let lastHighAt: number | undefined;
  const fingerprintAt = new Map<string, number>();
  const audit: ObservationResponderAuditEntry[] = [];
  let queue: QueuedObservation[] = [];
  let presented = false;
  let nextId = 1;

  const record = (at: number, token: ObservationQueueAuditToken): void => {
    if (!isObservationAuditToken(token)) return;
    audit.push({ at, token });
    if (audit.length > OBSERVATION_AUDIT_RING_MAX) audit.shift();
  };

  const clearQueue = (now = Date.now()): boolean => {
    const had = queue.length > 0 || presented;
    queue = [];
    presented = false;
    if (had) record(now, 'hard-gate-cleared');
    return had;
  };

  const pruneExpired = (now: number): void => {
    if (queue.length === 0) return;
    const kept: QueuedObservation[] = [];
    for (const item of queue) {
      if (now > item.expiresAt) record(now, 'dropped-expired');
      else kept.push(item);
    }
    queue = kept;
  };

  const drain = (
    now: number,
    gates: ObservationResponderGates = {},
  ): ObservationSurfaced | null => {
    if (resolveObservationHardGate(gates)) {
      clearQueue(now);
      return null;
    }
    pruneExpired(now);
    if (queue.length === 0) return null;
    if (gates.typing || gates.occupied) {
      record(now, 'deferred-soft-gate');
      return null;
    }
    while (queue.length > 0) {
      const head = queue[0]!;
      const lastFingerprintAt = fingerprintAt.get(head.scene.fingerprint);
      if (isActiveCooldown(now, lastFingerprintAt, OBSERVATION_SAME_FINGERPRINT_COOLDOWN_MS)) {
        queue = queue.slice(1);
        record(now, 'cooldown-fingerprint');
        continue;
      }
      // 单展示槽：已展示观察或舞台槽忙时暂缓；显式 user_once 允许替换仅观察自身占用的旧展示
      if (head.priority !== 'user_once' && (presented || gates.slotBusy)) {
        record(now, 'deferred-slot-busy');
        return null;
      }
      if (head.priority === 'high' &&
          isActiveCooldown(now, lastHighAt, OBSERVATION_HIGH_MIN_INTERVAL_MS)) {
        record(now, 'deferred-cooldown-global');
        return null;
      }
      if (head.priority === 'normal' &&
          isActiveCooldown(now, lastProactiveAt, OBSERVATION_PROACTIVE_MIN_INTERVAL_MS)) {
        record(now, 'deferred-cooldown-global');
        return null;
      }
      queue = queue.slice(1);
      fingerprintAt.set(head.scene.fingerprint, now);
      if (head.priority !== 'user_once') {
        lastProactiveAt = now;
        if (head.priority === 'high') lastHighAt = now;
      }
      presented = true;
      record(now, surfacedToken(head.priority));
      return { scene: head.scene, trigger: head.trigger, priority: head.priority };
    }
    return null;
  };

  return {
    consider(scene, now, gates = {}, trigger = 'scheduled') {
      if (!scene) return null;
      if (scene.sensitive) {
        queue = [];
        presented = false;
        return null;
      }
      if (resolveObservationHardGate(gates)) {
        clearQueue(now);
        return null;
      }
      const normalizedTrigger: ObservationQueueTrigger = trigger === 'user_once' ? 'user_once' : 'scheduled';
      // 主动 low 只由调用方写入短 TTL 场景 store，不入展示队列
      if (!resolveObservationQueuePriority(scene, normalizedTrigger)) return null;
      const result = enqueueObservationScene(queue, {
        scene, trigger: normalizedTrigger, now, id: String(nextId++),
      });
      queue = result.queue;
      for (const token of result.audit) record(now, token);
      return drain(now, gates);
    },
    drain,
    clearQueue,
    releaseSlot() {
      presented = false;
    },
    clear() {
      queue = [];
      presented = false;
      lastProactiveAt = undefined;
      lastHighAt = undefined;
      fingerprintAt.clear();
      audit.length = 0;
    },
    getQueue: () => queue,
    getAudit: () => audit,
    nextWakeAt(now, gates = {}) {
      if (resolveObservationHardGate(gates) || queue.length === 0) return null;
      let wake: number | null = null;
      const considerWake = (value: number): void => {
        if (!Number.isFinite(value)) return;
        wake = wake === null ? value : Math.min(wake, value);
      };
      for (const item of queue) {
        considerWake(item.expiresAt + 1);
        if (item.priority === 'high' &&
            isActiveCooldown(now, lastHighAt, OBSERVATION_HIGH_MIN_INTERVAL_MS)) {
          considerWake((lastHighAt as number) + OBSERVATION_HIGH_MIN_INTERVAL_MS);
        }
        if (item.priority === 'normal' &&
            isActiveCooldown(now, lastProactiveAt, OBSERVATION_PROACTIVE_MIN_INTERVAL_MS)) {
          considerWake((lastProactiveAt as number) + OBSERVATION_PROACTIVE_MIN_INTERVAL_MS);
        }
      }
      if (wake === null) return null;
      return wake <= now ? now + 1 : wake;
    },
  };
}
