/**
 * v7.71 U2-1：resolver 输出动作的 Intent 归一与本地仲裁。
 * 仅记录 pet-interaction 自己的当前记录，不冒充 script/directive 的统一占用；
 * 不持有 controller/Promise，也不改变 resolver 的选择、关系门控和冷却。
 */
import {
  adaptInteractionActionToIntent,
  evaluateIntent,
  type IntentEnvelope,
  type InteractionEvent,
  type InteractionAction,
  type AvailabilitySource,
  type ChainPriority,
  type PerformanceIntent,
  type PerformanceSource,
} from '@wbfm/shared/schemas';

export type InteractionRoute = 'director' | 'resolver' | 'takeover' | 'lifecycle';
export type InteractionActionStatus = 'completed' | 'rejected' | 'failed' | 'lifecycle';

export interface InteractionActionTrace {
  index: number;
  type: InteractionAction['type'];
  intentId: string | null;
  channels: readonly string[];
  status: InteractionActionStatus;
  reason?: string;
  priority?: number;
  ttlMs?: number;
}

export interface InteractionEventTrace {
  intentId: string;
  activityId: string;
  source: PerformanceSource;
  event: string;
  route: InteractionRoute;
  /** 进入旧路由前已执行的接管动作；不代表后续场景被替换。 */
  takeover?: 'voice' | 'drag' | AvailabilitySource;
  generation: number;
  at: number;
  actions: InteractionActionTrace[];
}

interface CurrentRecord {
  intent: PerformanceIntent;
  expiresAt: number;
}

export interface InteractionCoordinatorSnapshot {
  generation: number;
  current: Array<{
    channel: string;
    intentId: string;
    priority: number;
    expiresAt: number;
  }>;
  recent: InteractionEventTrace[];
}

const DEFAULT_TTL_MS: Partial<Record<InteractionAction['type'], number>> = {
  'controller.tap': 900,
  'controller.playSquash': 600,
  'controller.flashExpression': 1_200,
  'controller.setExpression': 2_400,
  'subtitle.show': 3_200,
  'subtitle.pick': 3_200,
};
const RECENT_LIMIT = 12;
const CHAIN_PRIORITY: Record<ChainPriority, number> = { low: 5, normal: 12, high: 20 };

export class InteractionIntentCoordinator {
  private generation = 0;
  private readonly current = new Map<string, CurrentRecord>();
  private readonly recent: InteractionEventTrace[] = [];
  private voicePhase: 'idle' | 'active' | 'ended' = 'idle';
  private readonly availability = new Map<AvailabilitySource, boolean>();

  constructor(private readonly options: {
    now?: () => number;
    createId?: () => string;
    recentLimit?: number;
  } = {}) {}

  reset(): void {
    this.generation += 1;
    this.current.clear();
    this.voicePhase = 'idle';
    this.availability.clear();
  }

  /** 同一语音轮次的 IPC 中继与本地状态边沿只处理一次；voice-end 后允许下一轮。 */
  resetVoice(): void {
    // conversation 复位不能清掉已处理 end 的墓碑，否则同轮迟到 IPC end 会再走旧路由。
    if (this.voicePhase === 'active') this.voicePhase = 'idle';
  }

  shouldProcess(event: InteractionEvent): boolean {
    if (event.kind === 'availability') {
      const previous = this.availability.get(event.source);
      if (previous === event.active) return false;
      this.availability.set(event.source, event.active);
      return true;
    }
    if (event.kind !== 'system') return true;
    if (event.signal === 'voice-start') {
      if (this.voicePhase === 'active') return false;
      this.voicePhase = 'active';
      return true;
    }
    if (event.signal === 'voice-end') {
      // 首次孤立 end 仍交给旧 graph；同一轮重复 end 抑制，start 后恢复。
      if (this.voicePhase === 'ended') return false;
      this.voicePhase = 'ended';
    }
    return true;
  }

  recordDirector(event: InteractionEvent, takeover?: 'voice'): InteractionEventTrace {
    return this.record(event, 'director', takeover);
  }

  recordTakeover(event: InteractionEvent, takeover: InteractionEventTrace['takeover']): InteractionEventTrace {
    return this.record(event, 'takeover', takeover);
  }

  recordLifecycle(event: InteractionEvent): InteractionEventTrace {
    return this.record(event, 'lifecycle');
  }

  private record(event: InteractionEvent, route: InteractionRoute, takeover?: InteractionEventTrace['takeover']): InteractionEventTrace {
    const trace = this.begin(event, route, takeover);
    this.push(trace);
    return this.clone(trace);
  }

  dispatch(
    event: InteractionEvent,
    actions: readonly InteractionAction[],
    execute: (action: InteractionAction) => void,
    chainPriority: ChainPriority = 'normal',
    takeover?: 'voice',
  ): InteractionEventTrace {
    const trace = this.begin(event, 'resolver', takeover);
    const priority = CHAIN_PRIORITY[chainPriority];
    const now = this.now();
    actions.forEach((action, index) => {
      const adapted = this.adapt(action, trace, index, now, priority);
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
      if (previous && previous.expiresAt <= now) this.current.delete(key);
      const decision = evaluateIntent({
        candidate: intent,
        current: this.current.get(key)?.intent,
        now,
      });
      const base: InteractionActionTrace = {
        index,
        type: action.type,
        intentId: intent.intentId,
        channels: intent.channels,
        status: 'completed',
        priority: intent.priority,
        ...(intent.ttlMs !== undefined ? { ttlMs: intent.ttlMs } : {}),
      };
      if (decision.conflict) {
        trace.actions.push({ ...base, status: 'rejected', reason: decision.reason });
        return;
      }
      // 同优先级的新触摸按旧语义接管；不回溯取消已执行动作。
      this.current.set(key, { intent, expiresAt: now + (intent.ttlMs ?? 0) });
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
    const current = [...this.current.entries()]
      .filter(([, record]) => record.expiresAt > now)
      .map(([key, record]) => ({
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
  ): InteractionEventTrace {
    const intentId = this.id();
    return {
      intentId,
      activityId: intentId,
      source: event.kind === 'touch' || event.kind === 'drag' ? 'touch' : 'system',
      event: eventLabel(event),
      route,
      ...(takeover ? { takeover } : {}),
      generation: this.generation,
      at: this.now(),
      actions: [],
    };
  }

  private adapt(
    action: InteractionAction,
    trace: InteractionEventTrace,
    index: number,
    now: number,
    priority: number,
  ): IntentEnvelope | null {
    const ttlMs = actionTtl(action);
    const adapted = adaptInteractionActionToIntent(action, {
      intentId: `${trace.intentId}:action:${index}`,
      activityId: trace.activityId,
      requestId: trace.intentId,
      generation: trace.generation,
      createdAt: now,
      source: trace.source,
      ...(ttlMs !== undefined ? { ttlMs } : {}),
    });
    if (adapted) adapted.intent.priority = priority;
    return adapted;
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

function actionTtl(action: InteractionAction): number | undefined {
  if (action.type === 'interaction.start' || action.type === 'interaction.end') return undefined;
  if ('durationMs' in action && typeof action.durationMs === 'number') return action.durationMs;
  return DEFAULT_TTL_MS[action.type];
}

function eventLabel(event: InteractionEvent): string {
  if (event.kind === 'touch') return `touch:${event.region}:${event.gesture}`;
  if (event.kind === 'drag') return `drag:${event.region}:${event.phase}`;
  if (event.kind === 'availability') return `availability:${event.source}:${event.active ? 'on' : 'off'}`;
  if (event.kind === 'context') return `context:${event.trigger}`;
  if (event.kind === 'system') return `system:${event.signal}`;
  if (event.kind === 'relationship') return `relationship:${event.delta > 0 ? 'up' : 'down'}`;
  return `chat:${event.subtype}`;
}
