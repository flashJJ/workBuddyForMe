/**
 * 主进程 ↔ 渲染进程中继的 InteractionEvent 净化。
 * IPC 是不可信边界：只放行枚举内字段，对话事件本版不接。
 */
import { RELATIONSHIP_LEVEL_NAMES, type RelationshipLevel } from '../schemas/chat/relationship-level';
import {
  AVAILABILITY_SOURCES,
  CONTEXT_TRIGGERS,
  DRAG_PHASES,
  DRAG_REGIONS,
  SYSTEM_SIGNALS,
  TOUCH_GESTURES,
  TOUCH_REGIONS,
  type AvailabilitySource,
  type ContextTrigger,
  type DragPhase,
  type DragRegion,
  type InteractionEvent,
  type SystemSignal,
  type TouchGesture,
  type TouchRegion,
} from '../schemas/interaction/interaction-events';

const REGION_SET = new Set<string>(TOUCH_REGIONS);
const DRAG_REGION_SET = new Set<string>(DRAG_REGIONS);
const DRAG_PHASE_SET = new Set<string>(DRAG_PHASES);
const AVAILABILITY_SOURCE_SET = new Set<string>(AVAILABILITY_SOURCES);
const GESTURE_SET = new Set<string>(TOUCH_GESTURES);
const CONTEXT_SET = new Set<string>(CONTEXT_TRIGGERS);
const SIGNAL_SET = new Set<string>(SYSTEM_SIGNALS);
const LEVEL_SET = new Set<string>(RELATIONSHIP_LEVEL_NAMES);

export function sanitizeInteractionEvent(input: unknown): InteractionEvent | null {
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
    case 'availability':
      return typeof record.source === 'string' && AVAILABILITY_SOURCE_SET.has(record.source) &&
        typeof record.active === 'boolean'
        ? { kind: 'availability', source: record.source as AvailabilitySource, active: record.active }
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
