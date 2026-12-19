import {
  UIA_ELEMENT_OCCLUSIONS,
  type ObservationContext, type ObservationSettings, type SpatialTarget,
  type SpatialTargetRegistry, type UiaElement, type WindowInfo,
} from '@wbfm/shared/schemas';
import type { ComputerChannelClient } from './channel-client';
import { isObservationArea, type ObservationArea } from './observation';

/** v7.9 Task 2：只读观察只允许这两条控制通道路由；其余写/激活能力在类型与运行时均不可达。 */
export type ObservationChannel = Pick<ComputerChannelClient, 'windowList' | 'uiaList'>;

export type DesktopObservationQuery =
  | { kind: 'window'; targetId?: string; titleQuery: string; area?: ObservationArea }
  | {
      kind: 'uia-element'; targetId?: string; windowHandle?: string; windowTitleQuery?: string;
      name?: string; controlType?: string; maxNodes?: number; area?: ObservationArea;
    };

export interface DesktopObservationOptions {
  signal?: AbortSignal;
  mode?: 'user_once' | 'scheduled';
  settings?: ObservationSettings;
  context?: ObservationContext;
  ttlMs?: number;
}

/** 多义/截断候选绝不冒充已确认目标：固定低于 unverified unique（0.5）。 */
export const CANDIDATE_CONFIDENCE = 0.4;

export interface ObservationCandidate {
  label: string;
  detail: string;
  handle?: string;
  foreground?: boolean;
  confidence: number;
  rect: { x: number; y: number; width: number; height: number };
}

export type ObservationAudit = Record<string, unknown>;

/** v7.10 Task 4：唯一观察目标的只读绑定元数据（仅 core 服务端参数↔目标绑定用，不进入工具文本） */
export interface ObservationTargetMeta {
  label?: string;
  role?: string;
}

export type DesktopObservationResult =
  | { status: 'unique'; target: SpatialTarget; meta?: ObservationTargetMeta; audit: ObservationAudit }
  | { status: 'needs_confirmation'; reason: string; candidates: ObservationCandidate[]; audit: ObservationAudit }
  | { status: 'unavailable'; reason: string; candidates: ObservationCandidate[]; audit: ObservationAudit };

export interface DesktopObservationProviderOptions {
  channel: ObservationChannel;
  registry?: SpatialTargetRegistry;
  now?: () => number;
  ttlMs?: number;
  maxCandidates?: number;
  auditLimit?: number;
}

export interface PendingTarget {
  targetId: string;
  build: (generation: number) => SpatialTarget | null;
  meta?: ObservationTargetMeta;
}

export interface Outcome {
  status: 'unique' | 'needs_confirmation' | 'unavailable';
  reason?: string;
  pending?: PendingTarget;
  candidates?: ObservationCandidate[];
}

export type ResolvedOutcome =
  | { status: 'unique'; target: SpatialTarget; meta?: ObservationTargetMeta }
  | { status: 'needs_confirmation'; reason: string; candidates: ObservationCandidate[] }
  | { status: 'unavailable'; reason: string; candidates?: ObservationCandidate[] };

export const AUDIT_PROVIDER = 'window-uia';

export interface AuditDecision { allowed: boolean; reason: string; }
export interface RequestContext { epoch: number; seq: number; now: number; }

export function positiveInt(value: number | undefined, fallback: number): number {
  return Number.isInteger(value) && (value as number) > 0 ? (value as number) : fallback;
}

function finiteRect(value: unknown): value is { x: number; y: number; width: number; height: number } {
  if (!value || typeof value !== 'object') return false;
  const rect = value as Record<string, unknown>;
  return [rect.x, rect.y, rect.width, rect.height]
    .every((part) => typeof part === 'number' && Number.isFinite(part));
}

export function isWindowInfo(value: unknown): value is WindowInfo {
  if (!value || typeof value !== 'object') return false;
  const win = value as Record<string, unknown>;
  return typeof win.handle === 'string' && win.handle.length > 0 &&
    typeof win.title === 'string' && typeof win.processName === 'string' &&
    finiteRect(win.rect) && typeof win.isForeground === 'boolean' &&
    (win.isMinimized === undefined || typeof win.isMinimized === 'boolean');
}

export function isUiaElement(value: unknown): value is UiaElement {
  if (!value || typeof value !== 'object') return false;
  const element = value as Record<string, unknown>;
  if (!(typeof element.name === 'string' && typeof element.controlType === 'string' &&
    typeof element.automationId === 'string' && finiteRect(element.rect) &&
    typeof element.interactable === 'boolean')) return false;
  if (element.occlusion !== undefined &&
      !UIA_ELEMENT_OCCLUSIONS.includes(element.occlusion as (typeof UIA_ELEMENT_OCCLUSIONS)[number])) {
    return false;
  }
  if (element.isOffscreen !== undefined && typeof element.isOffscreen !== 'boolean') return false;
  if (element.virtualized !== undefined && typeof element.virtualized !== 'boolean') return false;
  return true;
}

export function windowCandidate(win: WindowInfo): ObservationCandidate {
  return {
    label: win.title, detail: win.processName, handle: win.handle,
    foreground: win.isForeground, confidence: CANDIDATE_CONFIDENCE, rect: { ...win.rect },
  };
}

export function uiaCandidate(element: UiaElement): ObservationCandidate {
  return {
    label: element.name, detail: element.controlType, handle: element.windowHandle,
    confidence: CANDIDATE_CONFIDENCE, rect: { ...element.rect },
  };
}

function fnv1a32(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

const QUERY_KEYS = new Set([
  'kind', 'targetId', 'titleQuery', 'windowHandle', 'windowTitleQuery', 'name', 'controlType',
  'maxNodes', 'area',
]);

/** 运行时字段类型校验：非法类型直接 invalid-query，不让 helper 抛错被误报为通道故障。 */
export function isDesktopObservationQuery(value: unknown): value is DesktopObservationQuery {
  if (!value || typeof value !== 'object') return false;
  const query = value as Record<string, unknown>;
  if (query.kind !== 'window' && query.kind !== 'uia-element') return false;
  if (Object.keys(query).some((key) => !QUERY_KEYS.has(key))) return false;
  if (['targetId', 'windowHandle', 'windowTitleQuery', 'name', 'controlType']
    .some((key) => query[key] !== undefined && typeof query[key] !== 'string')) return false;
  if (query.area !== undefined && !isObservationArea(query.area)) return false;
  if (query.kind === 'window') return typeof query.titleQuery === 'string';
  return query.maxNodes === undefined ||
    (typeof query.maxNodes === 'number' && Number.isInteger(query.maxNodes));
}

export function boundedTargetId(prefix: string, raw: string): string {
  const full = `${prefix}:${raw}`;
  return full.length <= 160 ? full : `${prefix}:h:${fnv1a32(raw)}`;
}

/** 畸形响应整包拒绝，避免丢弃坏条目后误判为“唯一”。 */
export function readWindowListPayload(value: unknown): WindowInfo[] | null {
  if (!value || typeof value !== 'object') return null;
  const windows = (value as { windows?: unknown }).windows;
  return Array.isArray(windows) && windows.every(isWindowInfo) ? windows : null;
}

export interface UiaListPayload {
  windowTitle: string;
  windowHandle?: string;
  elements: UiaElement[];
  totalNodes: number;
  truncated?: boolean;
  customDrawn?: boolean;
  offscreenNodes?: number;
  virtualizedNodes?: number;
}

function nonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function readUiaListPayload(value: unknown): UiaListPayload | null {
  if (!value || typeof value !== 'object') return null;
  const payload = value as Record<string, unknown>;
  if (typeof payload.windowTitle !== 'string' ||
      (payload.windowHandle !== undefined && typeof payload.windowHandle !== 'string') ||
      (payload.truncated !== undefined && typeof payload.truncated !== 'boolean') ||
      (payload.customDrawn !== undefined && typeof payload.customDrawn !== 'boolean') ||
      (payload.offscreenNodes !== undefined && !nonNegativeInt(payload.offscreenNodes)) ||
      (payload.virtualizedNodes !== undefined && !nonNegativeInt(payload.virtualizedNodes)) ||
      !nonNegativeInt(payload.totalNodes) ||
      !Array.isArray(payload.elements) || !payload.elements.every(isUiaElement)) return null;
  return {
    windowTitle: payload.windowTitle, windowHandle: payload.windowHandle as string | undefined,
    elements: payload.elements as UiaElement[], totalNodes: payload.totalNodes as number,
    ...(payload.truncated !== undefined ? { truncated: payload.truncated as boolean } : {}),
    ...(payload.customDrawn !== undefined ? { customDrawn: payload.customDrawn as boolean } : {}),
    ...(payload.offscreenNodes !== undefined ? { offscreenNodes: payload.offscreenNodes as number } : {}),
    ...(payload.virtualizedNodes !== undefined ? { virtualizedNodes: payload.virtualizedNodes as number } : {}),
  };
}

/** 控制通道/UIA 错误映射到脱敏观察原因；权限不足与关闭窗口单独区分，其余归通道不可用。 */
export function observationErrorReason(error: unknown): string {
  const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined;
  const message = error instanceof Error ? error.message
    : (typeof error === 'string' ? error : '');
  if (code === 'uia_permission_denied' || message.includes('uia_permission_denied')) {
    return 'permission-denied';
  }
  if (code === 'uia_window_not_available' || message.includes('uia_window_not_available')) {
    return 'window-not-available';
  }
  return 'channel-unavailable';
}

/**
 * 元素级遮挡与前台联合决定验证态：只有前台且遮挡明确可见（或旧响应缺省）才 verified。
 * 遮挡信号仅比较命中点顶层根 HWND 与目标根 HWND，不覆盖同窗裁剪、兄弟控件覆盖或 owned popup 归属；
 * 仅作用于元素级目标，窗口级 kind='window' 不建模遮挡。
 */
export function uiaObservationVerification(
  foreground: boolean,
  element: Pick<UiaElement, 'occlusion'>,
): { verificationState: 'verified' | 'unverified'; confidence: number } {
  const occlusionClear = element.occlusion === undefined || element.occlusion === 'visible';
  return foreground && occlusionClear
    ? { verificationState: 'verified', confidence: 0.8 }
    : { verificationState: 'unverified', confidence: 0.5 };
}
