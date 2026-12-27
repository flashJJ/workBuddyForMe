/** v7.9 Task 1：只读观察授权纯函数；不启动定时器、不调用 provider、不保存正文。 */
import {
  OBSERVATION_INTERVAL_MAX_SEC,
  OBSERVATION_INTERVAL_MIN_SEC,
} from './observation-scene';

export const OBSERVATION_KINDS = ['foreground_metadata', 'uia_tree', 'screenshot', 'cloud_vision'] as const;
export type ObservationKind = (typeof OBSERVATION_KINDS)[number];
export const OBSERVATION_PAUSE_REASONS = [
  'locked', 'sleeping', 'meeting', 'fullscreen', 'privacy', 'user-paused',
  'low-battery', 'sensitive-app',
] as const;
export type ObservationPauseReason = (typeof OBSERVATION_PAUSE_REASONS)[number];

export interface ObservationSettings {
  petObservationEnabled?: boolean;
  petObservationIntervalSec?: number;
  petObservationScreenshot?: boolean;
  petCloudVision?: boolean;
}

export interface ObservationContext {
  locked?: boolean;
  sleeping?: boolean;
  meeting?: boolean;
  fullscreen?: boolean;
  privacy?: boolean;
  userPaused?: boolean;
  lowBattery?: boolean;
  sensitiveApp?: boolean;
}

export type ObservationDecision =
  | { allowed: true; reason: 'user-once' | 'scheduled' }
  | { allowed: false; reason: ObservationPauseReason | 'scheduled-disabled' | 'interval-invalid'
    | 'screenshot-disabled' | 'cloud-disabled' };

const PAUSE_ORDER: ReadonlyArray<[keyof ObservationContext, ObservationPauseReason]> = [
  ['locked', 'locked'], ['sleeping', 'sleeping'], ['meeting', 'meeting'],
  ['fullscreen', 'fullscreen'], ['privacy', 'privacy'], ['userPaused', 'user-paused'],
  ['lowBattery', 'low-battery'], ['sensitiveApp', 'sensitive-app'],
];

export function evaluateObservationRequest(input: {
  kind: ObservationKind;
  mode: 'user_once' | 'scheduled';
  settings?: ObservationSettings;
  context?: ObservationContext;
}): ObservationDecision {
  for (const [key, reason] of PAUSE_ORDER) {
    if (input.context?.[key]) return { allowed: false, reason };
  }
  const settings = input.settings ?? {};
  if (input.mode === 'scheduled') {
    if (settings.petObservationEnabled !== true) {
      return { allowed: false, reason: 'scheduled-disabled' };
    }
    const interval = settings.petObservationIntervalSec;
    // 与 schema 的 int 边界一致：非整数/NaN/Infinity 与越界同样拒绝。
    if (interval !== undefined &&
        (!Number.isInteger(interval) || interval < OBSERVATION_INTERVAL_MIN_SEC ||
          interval > OBSERVATION_INTERVAL_MAX_SEC)) {
      return { allowed: false, reason: 'interval-invalid' };
    }
  }
  // 即使用户主动单次请求，截图/云端也必须有独立开关；默认 false。
  if (input.kind === 'screenshot' && settings.petObservationScreenshot !== true) {
    return { allowed: false, reason: 'screenshot-disabled' };
  }
  // v7.67 双锁：云端视觉必须先具备截图授权，再具备云端视觉授权。
  if (input.kind === 'cloud_vision' && settings.petCloudVision !== true) {
    return { allowed: false, reason: 'cloud-disabled' };
  }
  if (input.kind === 'cloud_vision' && settings.petObservationScreenshot !== true) {
    return { allowed: false, reason: 'screenshot-disabled' };
  }
  return { allowed: true, reason: input.mode === 'scheduled' ? 'scheduled' : 'user-once' };
}

const AUDIT_TOKEN = /^[a-z0-9.:-]{1,40}$/;

/** 只保留枚举/计数；provider 结果、标题、正文、URL 和路径不进入审计摘要。 */
export function observationAuditEvent(input: {
  at: number;
  provider: string;
  kind: ObservationKind;
  decision: { allowed: boolean; reason: string };
  result: 'success' | 'empty' | 'unavailable' | 'invalid';
}): Record<string, unknown> {
  const reason = typeof input.decision?.reason === 'string' && AUDIT_TOKEN.test(input.decision.reason)
    ? input.decision.reason : 'invalid-reason';
  return {
    at: Number.isFinite(input.at) ? input.at : null,
    provider: typeof input.provider === 'string' && AUDIT_TOKEN.test(input.provider)
      ? input.provider : 'invalid-provider',
    kind: input.kind,
    allowed: input.decision.allowed === true,
    reason,
    result: input.result,
  };
}
