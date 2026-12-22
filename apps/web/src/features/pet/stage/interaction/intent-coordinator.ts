/**
 * v7.71 U2-1：resolver 输出动作的 Intent 归一与本地仲裁。
 * 本地记录负责同交互事件间的 TTL/chain priority；共享 petSession claim 负责
 * 与 script/directive/presence 的跨来源通道互斥，不持有 controller/Promise。
 */
import {
  evaluateIntent,
  type InteractionAction,
  type InteractionEvent,
  type PerformanceIntent,
} from '@wbfm/shared/schemas';
import {
  INTERACTION_CHAIN_PRIORITY,
  InteractionSessionClaims,
  interactionSessionOwner,
  type InteractionCoordinatorSnapshot,
  type InteractionEventTrace,
  type InteractionOrigin,
  type InteractionRoute,
  type InteractionSessionRuntimeLike,
} from './interaction-session';
import {
  InteractionSignalGate,
  adaptCoordinatorAction,
  beginInteractionTrace,
} from './coordinator/intent-coordinator-support';

export type {
  InteractionActionStatus, InteractionActionTrace, InteractionCoordinatorSnapshot,
  InteractionEventTrace, InteractionOrigin, InteractionRoute, InteractionSessionRuntimeLike,
} from './interaction-session';

interface CurrentRecord {
  intent: PerformanceIntent;
  expiresAt: number;
  sessionIntentIds: string[];
  timer?: ReturnType<typeof setTimeout>;
}

const RECENT_LIMIT = 12;

export class InteractionIntentCoordinator {
  private generation = 0;
  private readonly current = new Map<string, CurrentRecord>();
  private readonly recent: InteractionEventTrace[] = [];
  private readonly claims: InteractionSessionClaims;
  private readonly signals = new InteractionSignalGate();

  constructor(private readonly options: {
    now?: () => number;
    createId?: () => string;
    recentLimit?: number;
    session?: InteractionSessionRuntimeLike;
  } = {}) {
    this.claims = new InteractionSessionClaims(options.session);
  }

  reset(): void {
    this.dispose();
    this.generation += 1;
    this.signals.reset();
  }

  /** 释放本协调器持有的共享 session claims 与计时器；不推进 generation。 */
  dispose(): void {
    for (const record of this.current.values()) this.releaseRecord(record);
    this.current.clear();
  }

  /** 运行时接管：释放当前互动 claims/定时器，保留最近轨迹与去重状态。 */
  cancelActive(): void { this.dispose(); }

  /** 同一语音轮次的 IPC 中继与本地状态边沿只处理一次；voice-end 后允许下一轮。 */
  resetVoice(): void {
    this.signals.resetVoice();
  }

  shouldProcess(event: InteractionEvent): boolean {
    return this.signals.shouldProcess(event);
  }

  recordDirector(
    event: InteractionEvent,
    takeover?: 'voice',
    origin?: InteractionOrigin,
  ): InteractionEventTrace {
    return this.record(event, 'director', takeover, origin);
  }

  recordTakeover(
    event: InteractionEvent,
    takeover: InteractionEventTrace['takeover'],
    origin?: InteractionOrigin,
  ): InteractionEventTrace {
    return this.record(event, 'takeover', takeover, origin);
  }

  recordLifecycle(event: InteractionEvent, origin?: InteractionOrigin): InteractionEventTrace {
    return this.record(event, 'lifecycle', undefined, origin);
  }

  private record(
    event: InteractionEvent,
    route: InteractionRoute,
    takeover?: InteractionEventTrace['takeover'],
    origin?: InteractionOrigin,
  ): InteractionEventTrace {
    const trace = this.begin(event, route, takeover, origin);
    this.push(trace);
    return this.clone(trace);
  }

  dispatch(
    event: InteractionEvent,
    actions: readonly InteractionAction[],
    execute: (action: InteractionAction) => void,
    chainPriority: 'low' | 'normal' | 'high' = 'normal',
    takeover?: 'voice',
    origin?: InteractionOrigin,
  ): InteractionEventTrace {
    const trace = this.begin(event, 'resolver', takeover, origin);
    const priority = INTERACTION_CHAIN_PRIORITY[chainPriority];
    const now = this.now();
    actions.forEach((action, index) => {
      const adapted = adaptCoordinatorAction(action, trace, index, now, priority);
      if (!adapted) {
        trace.actions.push({
          index, type: action.type, intentId: null, channels: [], status: 'lifecycle',
        });
        execute(action);
        return;
      }
      const { intent } = adapted;
      const channel = intent.channels[0]!;
      const key = `${intent.actorId}:${channel}`;
      const previous = this.current.get(key);
      if (previous && previous.expiresAt <= now) this.dropRecord(key, previous);
      const decision = evaluateIntent({
        candidate: intent,
        current: this.current.get(key)?.intent,
        now,
      });
      const base = {
        index,
        type: action.type,
        intentId: intent.intentId,
        channels: intent.channels,
        status: 'completed' as const,
        priority: intent.priority,
        ...(intent.ttlMs !== undefined ? { ttlMs: intent.ttlMs } : {}),
      };
      if (decision.conflict) {
        trace.actions.push({ ...base, status: 'rejected', reason: decision.reason });
        return;
      }
      const current = this.current.get(key);
      if (current) this.dropRecord(key, current);
      const claim = this.claims.claim(intent, interactionSessionOwner(trace.intentId), now);
      if (!claim.accepted) {
        trace.actions.push({
          ...base, status: 'rejected', reason: claim.reason ?? 'channel-busy',
        });
        return;
      }
      const record: CurrentRecord = {
        intent,
        expiresAt: now + (intent.ttlMs ?? 0),
        sessionIntentIds: claim.intentIds,
      };
      if (this.claims.enabled && intent.ttlMs !== undefined && intent.ttlMs > 0) {
        record.timer = setTimeout(() => {
          if (this.current.get(key) === record) this.dropRecord(key, record);
        }, intent.ttlMs);
      }
      this.current.set(key, record);
      try {
        execute(action);
        trace.actions.push(base);
      } catch (error) {
        trace.actions.push({ ...base, status: 'failed', reason: 'executor-throw' });
        this.push(trace);
        throw error;
      }
    });
    this.push(trace);
    return this.clone(trace);
  }

  snapshot(): InteractionCoordinatorSnapshot {
    const now = this.now();
    for (const [key, record] of this.current) {
      if (record.expiresAt <= now) this.dropRecord(key, record);
    }
    const current = [...this.current.entries()].map(([key, record]) => ({
      channel: key.slice(key.lastIndexOf(':') + 1),
      intentId: record.intent.intentId,
      priority: record.intent.priority,
      expiresAt: record.expiresAt,
    }));
    return {
      generation: this.generation,
      current,
      recent: this.recent.map((trace) => this.clone(trace)),
    };
  }

  private begin(
    event: InteractionEvent,
    route: InteractionRoute,
    takeover?: InteractionEventTrace['takeover'],
    origin?: InteractionOrigin,
  ): InteractionEventTrace {
    return beginInteractionTrace({
      event, route, takeover, origin, generation: this.generation, now: this.now(), id: this.id(),
    });
  }

  private dropRecord(key: string, record: CurrentRecord): void {
    if (this.current.get(key) === record) this.current.delete(key);
    this.releaseRecord(record);
  }

  private releaseRecord(record: CurrentRecord): void {
    if (record.timer !== undefined) clearTimeout(record.timer);
    record.timer = undefined;
    this.claims.release(record.sessionIntentIds);
    record.sessionIntentIds = [];
  }

  private push(trace: InteractionEventTrace): void {
    this.recent.push(trace);
    const limit = this.options.recentLimit ?? RECENT_LIMIT;
    if (this.recent.length > limit) this.recent.shift();
  }

  private clone(trace: InteractionEventTrace): InteractionEventTrace {
    return { ...trace, actions: trace.actions.map((action) => ({ ...action, channels: [...action.channels] })) };
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  private id(): string {
    if (this.options.createId) return this.options.createId();
    return `pet-interaction-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
}
