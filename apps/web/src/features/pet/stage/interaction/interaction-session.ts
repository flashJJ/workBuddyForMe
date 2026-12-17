/**
 * v7.71 U2-1：interaction 意图轨迹类型、动作辅助与共享 petSession claim 桥。
 * 不改变 resolver/graph、关系门控或执行顺序；只把本地协调器接受的动作
 * 映射为 pet 全局资源 claim，并在 TTL、替换、卸载时按 intentId 精确归还。
 */
import type {
  AvailabilitySource,
  ChainPriority,
  InteractionAction,
  InteractionEvent,
  PerformanceIntent,
  PerformanceSource,
  SessionChannel,
  SessionIntent,
} from '@wbfm/shared/schemas';

export type InteractionRoute = 'director' | 'resolver' | 'takeover' | 'lifecycle';
export type InteractionActionStatus = 'completed' | 'rejected' | 'failed' | 'lifecycle';
export type InteractionOrigin = 'local' | 'relay';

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
  /** 本窗输入为 local，主窗经 pet IPC 中继为 relay；仅用于同源审计。 */
  origin?: InteractionOrigin;
  generation: number;
  at: number;
  actions: InteractionActionTrace[];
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

export const DEFAULT_INTERACTION_TTL_MS: Partial<Record<InteractionAction['type'], number>> = {
  'controller.tap': 900,
  'controller.playSquash': 600,
  'controller.flashExpression': 1_200,
  'controller.setExpression': 2_400,
  'subtitle.show': 3_200,
  'subtitle.pick': 3_200,
};
export const INTERACTION_CHAIN_PRIORITY: Record<ChainPriority, number> = {
  low: 5, normal: 12, high: 20,
};

export function interactionActionTtl(action: InteractionAction): number | undefined {
  if (action.type === 'interaction.start' || action.type === 'interaction.end') return undefined;
  if ('durationMs' in action && typeof action.durationMs === 'number') return action.durationMs;
  return DEFAULT_INTERACTION_TTL_MS[action.type];
}

export function interactionEventLabel(event: InteractionEvent): string {
  if (event.kind === 'touch') return `touch:${event.region}:${event.gesture}`;
  if (event.kind === 'drag') return `drag:${event.region}:${event.phase}`;
  if (event.kind === 'availability') return `availability:${event.source}:${event.active ? 'on' : 'off'}`;
  if (event.kind === 'context') return `context:${event.trigger}`;
  if (event.kind === 'system') return `system:${event.signal}`;
  if (event.kind === 'relationship') return `relationship:${event.delta > 0 ? 'up' : 'down'}`;
  return `chat:${event.subtype}`;
}

export interface InteractionSessionRuntimeLike {
  submit(intent: SessionIntent, options?: { runWriter?: boolean }): {
    accepted: boolean;
    entry?: { kind?: string; reason?: string };
  };
  release(owner: string): boolean;
  releaseIntent(intentId: string): boolean;
}

export interface InteractionSessionClaimResult {
  accepted: boolean;
  reason?: string;
  intentIds: string[];
}

/** 与 pet script/directive 同一资源键：表情/字幕/道具/root 全局单资源，body 上半身。 */
const CHANNEL_MAP: Readonly<Record<string, SessionChannel>> = {
  body: 'body',
  face: 'face',
  subtitle: 'subtitle',
  gaze: 'gaze',
  prop: 'prop',
  scene: 'scene',
  scale: 'scale',
  'root-local': 'root-local',
  camera: 'camera',
  audio: 'audio',
};

export function interactionSessionOwner(eventIntentId: string): string {
  return `pet-interaction:${eventIntentId}`;
}

export function interactionSessionIntents(
  intent: PerformanceIntent,
  owner: string,
  at: number,
): SessionIntent[] {
  const result: SessionIntent[] = [];
  for (const sourceChannel of intent.channels) {
    const channel = CHANNEL_MAP[sourceChannel];
    if (!channel) continue;
    const base = {
      id: `${intent.intentId}:${channel}`,
      owner,
      at,
      priority: intent.priority,
      payload: {
        intentId: intent.intentId,
        ...(intent.activityId ? { activityId: intent.activityId } : {}),
        kind: intent.kind,
      },
    };
    if (channel === 'body') result.push({ ...base, channel, regions: ['upperBody'] });
    else if (channel === 'scene' || channel === 'scale') {
      result.push({ ...base, channel, key: `${channel}:pet` });
    } else {
      result.push({ ...base, channel, key: channel });
    }
  }
  return result;
}

export class InteractionSessionClaims {
  constructor(private readonly session?: InteractionSessionRuntimeLike) {}

  get enabled(): boolean {
    return Boolean(this.session);
  }

  /** 单动作多通道全有或全无：任一通道被拒绝即回滚本动作已受理 claim。 */
  claim(intent: PerformanceIntent, owner: string, at: number): InteractionSessionClaimResult {
    if (!this.session) return { accepted: true, intentIds: [] };
    const accepted: string[] = [];
    for (const sessionIntent of interactionSessionIntents(intent, owner, at)) {
      const decision = this.session.submit(sessionIntent, { runWriter: false });
      if (!decision.accepted) {
        this.release(accepted);
        return {
          accepted: false,
          reason: decision.entry?.reason ?? 'channel-busy',
          intentIds: [],
        };
      }
      accepted.push(sessionIntent.id);
    }
    return { accepted: true, intentIds: accepted };
  }

  release(intentIds: readonly string[]): void {
    if (!this.session) return;
    for (const intentId of intentIds) this.session.releaseIntent(intentId);
  }
}
