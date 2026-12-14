/**
 * 桌宠（M4 伴身）主进程 ↔ 渲染进程契约。
 *
 * 架构要点（见 docs/plan/v1.0/06-桌宠伴身方案.md）：
 * - 主窗保持唯一 chat/stream 订阅者与唯一 AudioContext；
 * - 桌宠窗是「瘦终端」：无麦克风、无聊天请求，表现数据全部经 IPC 中继；
 * - 主进程只做单窗转发，不缓存表现事件。
 *
 * 仅类型 + 一个纯函数，无运行时依赖（模型白名单为 voice schema 的 const 数组）。
 */
import { EXPRESSION_TAGS, type ExpressionTag } from './schemas/emotion/expression';
import { MOTION_MOODS, type MotionMood } from './schemas/media/motion-asset';
import {
  CONTEXT_TRIGGERS,
  DRAG_PHASES,
  DRAG_REGIONS,
  SYSTEM_SIGNALS,
  TOUCH_GESTURES,
  TOUCH_REGIONS,
  type ContextTrigger,
  type DragPhase,
  type DragRegion,
  type InteractionEvent,
  type SystemSignal,
  type TouchGesture,
  type TouchRegion,
} from './schemas/interaction/interaction-events';
import { RELATIONSHIP_LEVEL_NAMES, type RelationshipLevel } from './schemas/chat/relationship-level';
import { RELATIONSHIP_LEVEL_MAX } from './constants/relationship';

export {
  PET_CHAT_PROMPT_KEYS,
  PET_CHAT_REQUEST_CHANNEL,
  PET_CHAT_TITLE,
  PET_QUICK_ACTIONS,
  isPetChatPromptKey,
  normalizeAvatarModelId,
} from './schemas/pet';
export type { PetChatPromptKey, PetQuickAction } from './schemas/pet';
/** v6.3 M1：桌宠表演指令通道与请求/回执类型 */
export {
  PET_DIRECTIVE_CANCEL_CHANNEL,
  PET_DIRECTIVE_CHANNEL,
  PET_DIRECTIVE_RECEIPT_CHANNEL,
  PET_DIRECTIVE_REQUEST_CHANNEL,
  PET_DIRECTIVE_TIMEOUT_MARGIN_MS,
  PET_DIRECTIVE_TIMEOUT_MS,
  PET_PERFORM_REQUEST_TIMEOUT_MS,
  directiveTimeoutMs,
} from './pet/directive';
export type { PetPerformanceReceipt, PetPerformanceRequest } from './schemas/pet/performance';
/** v6.4 M0：语音出口、私聊窗 query 与跨窗广播契约（子域 barrel 直出，避免主 barrel 超行数） */
export * from './pet/window';
/** v6.3 M4：桌宠字幕优先级与舞台说明过滤 */
export {
  isStageDirectionFragment,
  resolvePetSubtitle,
  stripStageDirections,
  type PetSubtitleInput,
} from './pet/subtitle';
export {
  PET_FIRST_INTERACTION_KINDS,
  PET_OPACITY_MAX,
  PET_OPACITY_MIN,
  PET_PRESENCE_SENSITIVITIES,
  PET_PRESENCE_STATES,
  PET_PRIVACY_MODES,
  PET_SCALE_MAX,
  PET_SCALE_MIN,
  sanitizePetComfortSettings,
  sanitizePetFirstInteraction,
  sanitizePetPresenceEvent,
  sanitizePetPresenceSettings,
  sanitizePetPrivacyMode,
} from './pet/presence';
export type {
  PetActivitySample,
  PetComfortSettings,
  PetFirstInteraction,
  PetFirstInteractionKind,
  PetPresenceEvent,
  PetPresenceSettings,
  PetPresenceSensitivity,
  PetPresenceState,
  PetPrivacyMode,
} from './pet/presence';
export {
  PET_ENDPOINTS_FILE,
  PET_ENDPOINT_TOKEN_BYTES,
  PET_ENDPOINT_TOKEN_MIN_LENGTH,
  createDefaultPetEndpoints,
  isValidPetEndpointToken,
  sanitizePetEndpointsState,
} from './pet/endpoints';
export type {
  PetEndpointToken,
  PetEndpointsState,
  PetObsEndpoint,
} from './pet/endpoints';

/** 桌宠共享类型与 IPC 上限（v5.6 抽到 pet/types.ts，避免 bridge 反向导入 barrel） */
import {
  PET_HIT_PROXY_MAX_POINTS,
  PET_HIT_PROXY_MAX_POLYGONS,
  type PetHitPolygon,
  type PetHitProxy,
  type PetPerformanceEvent,
} from './pet/types';
export type {
  PetCompanionSettings,
  PetHitPolygon,
  PetHitProxy,
  PetPerformanceEvent,
  PetVoiceState,
  AppWindowRole,
} from './pet/types';
export { PET_HIT_PROXY_MAX_POINTS, PET_HIT_PROXY_MAX_POLYGONS } from './pet/types';

const HIT_POLYGON_IDS = new Set<string>(['head', 'body', 'tail', 'ui']);

export type { PetCloseReason, PetOpenChange } from './pet/close-reason';
export { isPetCloseReason } from './pet/close-reason';
/**
 * preload 通过 contextBridge 暴露的桌宠桥（window.wbfm.pet）。
 * 主窗调用 open/close/isOpen/relayPerformance/onOpenChange；
 * 桌宠窗调用 reportHover/focusMain/onPerformance。
 * 不开放任何文件系统/壳能力。
 */
export type { WbfmPetBridge } from './pet/bridge';
const PET_VOICE_STATES = ['idle', 'listening', 'thinking', 'speaking'] as const;
/** 中继字幕限长（调用方也会限；主进程兜底防异常长文本刷 IPC） */
export const PET_SUBTITLE_MAX = 120;
const TAG_SET = new Set<string>(EXPRESSION_TAGS);
const MOOD_SET = new Set<string>(MOTION_MOODS);
const REGION_SET = new Set<string>(TOUCH_REGIONS);
const DRAG_REGION_SET = new Set<string>(DRAG_REGIONS);
const DRAG_PHASE_SET = new Set<string>(DRAG_PHASES);
const GESTURE_SET = new Set<string>(TOUCH_GESTURES);
const CONTEXT_SET = new Set<string>(CONTEXT_TRIGGERS);
const SIGNAL_SET = new Set<string>(SYSTEM_SIGNALS);
const LEVEL_SET = new Set<string>(RELATIONSHIP_LEVEL_NAMES);

/**
 * 中继载荷里的 InteractionEvent 净化（IPC 是不可信边界，只放行枚举内的取值）。
 * 对话事件本版不接，一律丢弃。
 */
function sanitizeInteractionEvent(input: unknown): InteractionEvent | null {
  if (typeof input !== 'object' || input === null) return null;
  const record = input as Record<string, unknown>;
  switch (record.kind) {
    case 'touch':
      return typeof record.region === 'string' &&
        REGION_SET.has(record.region) &&
        typeof record.gesture === 'string' &&
        GESTURE_SET.has(record.gesture)
        ? {
            kind: 'touch',
            region: record.region as TouchRegion,
            gesture: record.gesture as TouchGesture,
          }
        : null;
    case 'drag':
      return typeof record.region === 'string' && DRAG_REGION_SET.has(record.region) &&
        typeof record.phase === 'string' && DRAG_PHASE_SET.has(record.phase)
        ? { kind: 'drag', region: record.region as DragRegion, phase: record.phase as DragPhase }
        : null;
    case 'context':
      return typeof record.trigger === 'string' && CONTEXT_SET.has(record.trigger)
        ? { kind: 'context', trigger: record.trigger as ContextTrigger }
        : null;
    case 'system':
      return typeof record.signal === 'string' && SIGNAL_SET.has(record.signal)
        ? { kind: 'system', signal: record.signal as SystemSignal }
        : null;
    case 'relationship': {
      if (typeof record.level !== 'string' || !LEVEL_SET.has(record.level)) return null;
      const delta = Number(record.delta);
      if (!Number.isFinite(delta)) return null;
      return { kind: 'relationship', level: record.level as RelationshipLevel, delta };
    }
    default:
      return null;
  }
}

/**
 * 净化渲染进程中继上来的表现事件（主进程安全边界：不信任 IPC 载荷）。
 * 非法结构/未知 kind/越界数值一律丢弃（返回 null），不抛错。
 */
export function sanitizePetEvent(input: unknown): PetPerformanceEvent | null {
  if (typeof input !== 'object' || input === null) return null;
  const record = input as Record<string, unknown>;
  switch (record.kind) {
    case 'level': {
      const value = Number(record.value);
      if (!Number.isFinite(value)) return null;
      return { kind: 'level', value: Math.min(1, Math.max(0, value)) };
    }
    case 'state': {
      return typeof record.state === 'string' &&
        (PET_VOICE_STATES as readonly string[]).includes(record.state)
        ? { kind: 'state', state: record.state as (typeof PET_VOICE_STATES)[number] }
        : null;
    }
    case 'subtitle': {
      return typeof record.text === 'string'
        ? { kind: 'subtitle', text: record.text.slice(0, PET_SUBTITLE_MAX) }
        : null;
    }
    case 'expression': {
      return typeof record.tag === 'string' && TAG_SET.has(record.tag)
        ? { kind: 'expression', tag: record.tag as ExpressionTag }
        : null;
    }
    case 'conversation':
      return { kind: 'conversation' };
    case 'interaction': {
      const event = sanitizeInteractionEvent(record.event);
      return event ? { kind: 'interaction', event } : null;
    }
    case 'relationship': {
      const level = Number(record.level);
      if (!Number.isFinite(level)) return null;
      if (typeof record.mood !== 'string' || !MOOD_SET.has(record.mood)) return null;
      return {
        kind: 'relationship',
        level: Math.min(RELATIONSHIP_LEVEL_MAX, Math.max(0, Math.round(level))),
        mood: record.mood as MotionMood,
      };
    }
    default:
      return null;
  }
}

/** 射线法：点是否在多边形内（坐标同尺度，支持任意凸/凹多边形） */
export function pointInPolygon(
  x: number,
  y: number,
  points: Array<[number, number]>,
): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i]!;
    const [xj, yj] = points[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/** 归一化点是否落在任一命中多边形内 */
export function isPointInPetHitProxy(
  nx: number,
  ny: number,
  proxy: PetHitProxy | null | undefined,
): boolean {
  if (!proxy || proxy.polygons.length === 0) return false;
  return proxy.polygons.some((polygon) => pointInPolygon(nx, ny, polygon.points));
}

/**
 * 净化渲染层上报的命中轮廓（主进程安全边界：不信任 IPC 载荷）。
 * 多边形/点数超限截断，非法点整条丢弃；无有效多边形返回 null（调用方回落矩形）。
 */
export function sanitizePetHitProxy(input: unknown): PetHitProxy | null {
  if (typeof input !== 'object' || input === null) return null;
  const record = input as Record<string, unknown>;
  if (record.version !== 1 || !Array.isArray(record.polygons)) return null;
  const polygons: PetHitPolygon[] = [];
  for (const raw of record.polygons.slice(0, PET_HIT_PROXY_MAX_POLYGONS)) {
    if (typeof raw !== 'object' || raw === null) continue;
    const polygon = raw as Record<string, unknown>;
    if (typeof polygon.id !== 'string' || !HIT_POLYGON_IDS.has(polygon.id)) continue;
    if (!Array.isArray(polygon.points)) continue;
    const rawPoints = polygon.points.slice(0, PET_HIT_PROXY_MAX_POINTS);
    if (rawPoints.length < 3) continue;
    const points: Array<[number, number]> = [];
    let valid = true;
    for (const point of rawPoints) {
      if (!Array.isArray(point) || point.length !== 2) {
        valid = false;
        break;
      }
      const [x, y] = point;
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        valid = false;
        break;
      }
      points.push([Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))]);
    }
    if (valid) polygons.push({ id: polygon.id as PetHitPolygon['id'], points });
  }
  return polygons.length > 0 ? { version: 1, polygons } : null;
}
