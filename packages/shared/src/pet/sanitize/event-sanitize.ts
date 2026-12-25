/**
 * v7.35 M2：从 shared/src/pet.ts 纯搬运拆出的 IPC 安全边界净化纯函数
 * （表现事件 / 命中轮廓 / 点在多边形内），经 pet.ts 再导出保持 @wbfm/shared/pet 公开面不变。
 */
import { EXPRESSION_TAGS, type ExpressionTag } from '../../schemas/emotion/expression';
import { MOTION_MOODS, type MotionMood } from '../../schemas/media/motion-asset';
import { RELATIONSHIP_LEVEL_MAX } from '../../constants/relationship';
import { sanitizeInteractionEvent } from '../interaction-event';
import {
  PET_HIT_PROXY_MAX_POINTS,
  PET_HIT_PROXY_MAX_POLYGONS,
  type PetHitPolygon,
  type PetHitProxy,
  type PetPerformanceEvent,
} from '../types';

const HIT_POLYGON_IDS = new Set<string>(['head', 'body', 'tail', 'ui']);

const PET_VOICE_STATES = ['idle', 'listening', 'thinking', 'speaking'] as const;
/** 中继字幕限长（调用方也会限；主进程兜底防异常长文本刷 IPC） */
export const PET_SUBTITLE_MAX = 120;
const TAG_SET = new Set<string>(EXPRESSION_TAGS);
const MOOD_SET = new Set<string>(MOTION_MOODS);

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
