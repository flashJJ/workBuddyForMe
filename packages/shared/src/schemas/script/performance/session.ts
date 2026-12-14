/**
 * v6.13 M0：演出会话契约与纯函数仲裁。
 *
 * 本阶段只记录意图并给出裁决，不驱动渲染；写者切换在 v6.13 M2。
 * - 骨相通道：按区域重叠 + `FRAME_PRIORITY` 数值仲裁（同优先级先到先得）；
 * - 资源通道：scene/prop/scale/camera/audio/cast 按资源键独占，第二个 owner 记冲突。
 */

/** 与 apps/web animation/frame/regions.ts 的 FRAME_PRIORITY 保持一致（有对齐测试） */
export const SESSION_PRIORITY = {
  base: 0,
  idle: 5,
  motion: 10,
  accent: 12,
  script: 15,
  seat: 20,
  prop: 20,
  overlay: 30,
} as const;

export type SessionPriority = (typeof SESSION_PRIORITY)[keyof typeof SESSION_PRIORITY];

export type SessionChannel =
  | 'body' | 'scene' | 'prop' | 'scale' | 'camera' | 'audio' | 'cast'
  // v7.71 U1-3：pet directive 的独立表现通道；资源键由提交方显式提供。
  | 'face' | 'subtitle' | 'gaze' | 'lighting' | 'root-local';

/** 骨相通道以外的资源通道 */
export type SessionResourceChannel = Exclude<SessionChannel, 'body'>;

export interface SessionIntent {
  /** 幂等/去重标识（同 owner 可覆盖） */
  id: string;
  /** 写入者：script / presence / behavior:<id> / director */
  owner: string;
  channel: SessionChannel;
  /** 相对场景开始的毫秒 */
  at: number;
  /** body：声明的骨区（如 upperBody / leftArm） */
  regions?: readonly string[];
  /** 资源通道键：scene:<slot> / prop:<slot> / scale:<slot> / camera / audio / cast */
  key?: string;
  /** body：缺省按 motion 级；显式传入时以传入为准 */
  priority?: number;
  payload?: unknown;
  /** 已判定无法执行（未知动作/场景等），直接进降级清单 */
  degraded?: { reason: string; kind?: string };
}

export interface SessionClaim {
  owner: string;
  priority: number;
  at: number;
  intentId: string;
  regions?: readonly string[];
  payload?: unknown;
}

export type SessionEntryKind = 'conflict' | 'degraded';

export interface SessionEntry {
  kind: SessionEntryKind;
  channel: SessionChannel;
  owner: string;
  other?: string;
  region?: string;
  at: number;
  reason: string;
}

export interface PerformanceSessionState {
  sceneId: string | null;
  /** key：body:<region> 或资源键 */
  claims: Readonly<Record<string, SessionClaim>>;
  entries: readonly SessionEntry[];
  applied: number;
  rejected: number;
}

export interface SessionDecision {
  accepted: boolean;
  state: PerformanceSessionState;
}

const RESOURCE_CHANNELS: readonly SessionResourceChannel[] = [
  'scene',
  'prop',
  'scale',
  'camera',
  'audio',
  'cast',
  'face',
  'subtitle',
  'gaze',
  'lighting',
  'root-local',
];

export function createPerformanceSession(sceneId: string | null = null): PerformanceSessionState {
  return { sceneId, claims: {}, entries: [], applied: 0, rejected: 0 };
}

function entryKey(entry: SessionEntry): string {
  return [entry.kind, entry.channel, entry.owner, entry.other ?? '', entry.region ?? '', entry.reason].join('|');
}

/** 追加冲突/降级条目；同 kind+channel+owner+other+region+reason 只记一次 */
function withEntry(state: PerformanceSessionState, entry: SessionEntry): PerformanceSessionState {
  if (state.entries.some((item) => entryKey(item) === entryKey(entry))) return state;
  return { ...state, entries: [...state.entries, entry] };
}

function reject(state: PerformanceSessionState, entry: SessionEntry): SessionDecision {
  return { accepted: false, state: { ...withEntry(state, entry), rejected: state.rejected + 1 } };
}

function resourceKey(intent: SessionIntent): string | null {
  if (intent.key) return intent.key;
  if (intent.channel === 'camera' || intent.channel === 'audio' || intent.channel === 'cast') {
    return intent.channel;
  }
  return null;
}

function applyBody(state: PerformanceSessionState, intent: SessionIntent): SessionDecision {
  const regions = intent.regions?.filter(Boolean) ?? [];
  if (regions.length === 0) {
    return reject(state, {
      kind: 'degraded',
      channel: 'body',
      owner: intent.owner,
      at: intent.at,
      reason: 'missing-regions',
    });
  }
  const priority = intent.priority ?? SESSION_PRIORITY.motion;
  let next = state;
  let claims = state.claims;
  let accepted = 0;

  for (const region of regions) {
    const key = `body:${region}`;
    const current = claims[key];
    const wins =
      !current ||
      current.owner === intent.owner ||
      priority > current.priority ||
      (priority === current.priority && intent.at < current.at);
    if (wins) {
      claims = {
        ...claims,
        [key]: { owner: intent.owner, priority, at: intent.at, intentId: intent.id, regions, payload: intent.payload },
      };
      accepted += 1;
      continue;
    }
    next = withEntry(next, {
      kind: 'conflict',
      channel: 'body',
      owner: intent.owner,
      other: current.owner,
      region,
      at: intent.at,
      reason: 'region-busy',
    });
  }

  return {
    accepted: accepted > 0,
    state: {
      ...next,
      claims,
      applied: next.applied + accepted,
      rejected: next.rejected + (regions.length - accepted),
    },
  };
}

function applyResource(state: PerformanceSessionState, intent: SessionIntent): SessionDecision {
  const key = resourceKey(intent);
  if (!key) {
    return reject(state, {
      kind: 'degraded',
      channel: intent.channel,
      owner: intent.owner,
      at: intent.at,
      reason: 'missing-key',
    });
  }
  const current = state.claims[key];
  if (current && current.owner !== intent.owner) {
    return reject(state, {
      kind: 'conflict',
      channel: intent.channel,
      owner: intent.owner,
      other: current.owner,
      at: intent.at,
      reason: 'resource-owned',
    });
  }
  return {
    accepted: true,
    state: {
      ...state,
      claims: {
        ...state.claims,
        [key]: {
          owner: intent.owner,
          priority: intent.priority ?? SESSION_PRIORITY.prop,
          at: intent.at,
          intentId: intent.id,
          payload: intent.payload,
        },
      },
      applied: state.applied + 1,
    },
  };
}

/** 纯函数：提交一个意图，返回裁决与新的会话状态 */
export function applySessionIntent(
  state: PerformanceSessionState,
  intent: SessionIntent,
): SessionDecision {
  if (intent.degraded) {
    return reject(state, {
      kind: 'degraded',
      channel: intent.channel,
      owner: intent.owner,
      at: intent.at,
      reason: intent.degraded.reason,
    });
  }
  if (intent.channel === 'body') return applyBody(state, intent);
  return applyResource(state, intent);
}

/** v6.13 M0：只读快照（M4 面板/debug 消费）；v6.16 M1：附当前幕次 */
export function sessionSnapshot(state: PerformanceSessionState, act: string | null = null) {
  return {
    sceneId: state.sceneId,
    /** 当前幕 id；单幕场景为 null */
    act,
    applied: state.applied,
    rejected: state.rejected,
    claims: Object.entries(state.claims).map(([key, claim]) => ({ key, ...claim })),
    entries: [...state.entries],
  };
}

export type SessionSnapshot = ReturnType<typeof sessionSnapshot>;
export const SESSION_RESOURCE_CHANNELS = RESOURCE_CHANNELS;
