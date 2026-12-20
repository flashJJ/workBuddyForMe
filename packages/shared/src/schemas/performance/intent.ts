/**
 * v7.71 U1-1：跨端表现 Intent 最小契约。
 * 内部归一化类型；模型可见输入仍是旧 Cue / PetPerformanceAction，不在这里开放授权字段。
 */

export const PERFORMANCE_SOURCES = ['touch', 'system', 'script', 'ai', 'desktop', 'meeting'] as const;
export type PerformanceSource = (typeof PERFORMANCE_SOURCES)[number];

export const PERFORMANCE_CHANNELS = [
  'face', 'gaze', 'body', 'prop', 'scene', 'scale', 'lighting',
  'root-local', 'window-bounds', 'subtitle', 'camera', 'audio',
  'desktop-observe', 'desktop-write',
] as const;
export type PerformanceChannel = (typeof PERFORMANCE_CHANNELS)[number];

export const INTERRUPT_POLICIES = ['reject', 'queue', 'preempt', 'parallel'] as const;
export type InterruptPolicy = (typeof INTERRUPT_POLICIES)[number];

export const CANCEL_SCOPES = ['intent', 'activity', 'run', 'scene', 'actor', 'session'] as const;
export type CancelScope = (typeof CANCEL_SCOPES)[number];

export interface PerformanceIntent {
  intentId: string;
  source: PerformanceSource;
  actorId: string;
  sceneId?: string;
  runId?: string;
  requestId?: string;
  /** v7.71 U5-1：v7.10 工具调用关联；仅可信适配器写入，不读取模型 payload。 */
  callId?: string;
  activityId?: string;
  kind: string;
  /** 旧 cue/action 原样保留；适配器不得改写其时间、文本、道具或坐标。 */
  payload: unknown;
  channels: readonly PerformanceChannel[];
  priority: number;
  interruptPolicy: InterruptPolicy;
  ttlMs?: number;
  generation: number;
  createdAt: number;
  /** v7.71 U4-1：空间/移动关联由可信适配器写入；移动与 attention 不共享 root-local。 */
  attentionId?: string;
  targetId?: string;
  observationGeneration?: number;
  movementId?: string;
  windowGeneration?: number;
}

export interface CancelRequest {
  scope: CancelScope;
  id: string;
  actorId?: string;
  generation?: number;
  reason: string;
  /** 仅可信运行时可设置；模型 payload 中的同名字段一律忽略。 */
  trusted?: true;
}

export type ExecutionStatus =
  | 'accepted'
  | 'started'
  | 'completed'
  | 'rejected'
  | 'aborted'
  | 'failed'
  | 'outcome_unknown';

export interface ExecutionReceipt {
  intentId: string;
  activityId?: string;
  requestId?: string;
  status: ExecutionStatus;
  reason?: string;
  capability?: string;
  missing?: readonly { kind: string; id: string }[];
  startedAt?: number;
  finishedAt?: number;
  generation: number;
}

export interface IntentEnvelope {
  intent: PerformanceIntent;
  /** 旧协议来源类型，供调试与兼容审计。 */
  legacy: 'cue' | 'pet-action' | 'interaction-action';
  /** 无法安全映射的控制类 cue 显式列出，不伪造为可执行表现。 */
  warnings?: readonly string[];
}

export const PERFORMANCE_PRIORITY = {
  idle: 5,
  interaction: 12,
  script: 15,
  ai: 15,
  task: 20,
  safety: 100,
} as const;
