/**
 * v7.22：互动 Intent 协调器的信号门、轨迹构造与动作适配（从 intent-coordinator.ts 抽出）。
 * 行为与原协调器内部实现保持一致，不持有 controller/Promise。
 */
import {
  adaptInteractionActionToIntent,
  type AvailabilitySource,
  type InteractionAction,
  type InteractionEvent,
} from '@wbfm/shared/schemas';
import {
  interactionActionTtl,
  interactionEventLabel,
  type InteractionEventTrace,
  type InteractionOrigin,
  type InteractionRoute,
} from '../interaction-session';

/** availability 边沿去重 + 同一 voice 轮次 start/end 去重（v7.71 U2-1）。 */
export class InteractionSignalGate {
  private voicePhase: 'idle' | 'active' | 'ended' = 'idle';
  private readonly availability = new Map<AvailabilitySource, boolean>();

  reset(): void {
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
}

/** 构造一次事件轨迹（intentId/activityId 同值，source 由事件类型推导）。 */
export function beginInteractionTrace(input: {
  event: InteractionEvent;
  route: InteractionRoute;
  takeover?: InteractionEventTrace['takeover'];
  origin?: InteractionOrigin;
  generation: number;
  now: number;
  id: string;
}): InteractionEventTrace {
  const { event, route, takeover, origin, generation, now, id } = input;
  return {
    intentId: id,
    activityId: id,
    source: event.kind === 'touch' || event.kind === 'drag' ? 'touch' : 'system',
    event: interactionEventLabel(event),
    route,
    ...(takeover ? { takeover } : {}),
    ...(origin ? { origin } : {}),
    generation,
    at: now,
    actions: [],
  };
}

/** 将 resolver 动作适配为表演 Intent：注入轨迹关联字段、优先级与 TTL。 */
export function adaptCoordinatorAction(
  action: InteractionAction,
  trace: InteractionEventTrace,
  index: number,
  now: number,
  priority: number,
) {
  const ttlMs = interactionActionTtl(action);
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
