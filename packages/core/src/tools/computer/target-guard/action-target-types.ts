import type {
  ProviderIdentity,
  SpatialRect,
  TargetKind,
  TargetVerificationState,
  UiaElementOcclusion,
} from '@wbfm/shared/schemas';

/** v7.10 Task 3：执行前目标复核失败原因（fail-closed，绝不退化为随机坐标）。 */
export const TARGET_GUARD_FAILURE_CODES = [
  'TARGET_NOT_FOUND',
  'TARGET_EXPIRED',
  'TARGET_GENERATION_MISMATCH',
  'TARGET_NOT_VERIFIED',
  'TARGET_IDENTITY_MISMATCH',
  'UNSUPPORTED_PROVIDER',
  'WINDOW_NOT_AVAILABLE',
  'WINDOW_MINIMIZED',
  'WINDOW_NOT_FOREGROUND',
  'TARGET_NOT_VISIBLE',
  'TARGET_DISABLED',
  'TARGET_OCCLUDED',
  'TARGET_RECT_MISSING',
  'TARGET_RECT_CHANGED',
  'GEOMETRY_VERSION_MISMATCH',
  'DISPLAY_CHANGED',
  'DISPLAY_SCALE_MISMATCH',
  'DISPLAY_UNAVAILABLE',
  'OUTSIDE_DISPLAY',
  'IMAGE_COORDINATES_UNBOUND',
  'DOM_NAVIGATED',
  'ELEMENT_REF_INVALID',
  'COORDINATE_MAPPING_UNAVAILABLE',
  'TARGET_RECHECK_UNAVAILABLE',
  'TARGET_RECHECK_INVALID',
] as const;
export type TargetGuardFailureCode = (typeof TARGET_GUARD_FAILURE_CODES)[number];

/** 只读重新观察得到的最新目标状态（不含任何写权限或授权消耗）。 */
export interface ObservedActionTarget {
  providerIdentity: ProviderIdentity;
  kind: TargetKind;
  verificationState: TargetVerificationState;
  rect: SpatialRect | null;
  visible: boolean;
  disabled?: boolean;
  foreground?: boolean;
  occlusion?: UiaElementOcclusion;
  windowState?: 'normal' | 'minimized' | 'closed' | 'unknown';
  browser?: {
    runId: string;
    frameId?: string;
    pageGeneration?: number;
    elementRef?: string;
    scroll?: { x: number; y: number };
    coordinateMapping?: 'screen' | 'dom-only';
  };
  observedAt: number;
  expiresAt: number;
}

export type TargetReobserveResult =
  | { ok: true; snapshot: ObservedActionTarget }
  | { ok: false; reasonCode: TargetGuardFailureCode; message?: string };

export interface ActionTargetReobserveRequest {
  providerIdentity: ProviderIdentity;
  targetId: string;
  targetKind: TargetKind;
  expectedGeneration: number;
  toolName: string;
  normalizedArgs?: Readonly<Record<string, unknown>>;
  now: number;
  ttlMs?: number;
  signal?: AbortSignal;
}

export type ActionTargetReobservePort = (
  request: ActionTargetReobserveRequest,
) => Promise<TargetReobserveResult>;
