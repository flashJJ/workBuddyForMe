/**
 * v7.71 U4-1：AttentionTarget / SpatialTarget / movementId → 统一 PerformanceIntent。
 * 纯适配层：不读系统时钟、不写窗口、不新增目标注册表，也不生成桌面写/观察授权。
 * 红线：attention/target 只进入 gaze；window-bounds 只由窗口移动适配产生，root-local 不混用。
 */
import type { AttentionTarget } from '../../media/spatial/attention';
import { attentionTargetSchema } from '../../media/spatial/attention';
import type { ApproachAnchor, SpatialTarget } from '../../media/spatial/target';
import { approachAnchorSchema, spatialTargetSchema } from '../../media/spatial/target';
import type { PerformanceIntent, PerformanceSource } from '../intent';
import { stripUntrustedIntentFields } from '../policy';
import {
  GAZE_CHANNELS,
  READ_ONLY_PRIORITY,
  SPATIAL_MOVE_PRIORITY,
  SPATIAL_MOVE_SOURCES,
  WINDOW_CHANNELS,
  validSpatialContext,
  type SpatialIntentContext,
  type SpatialMoveSource,
} from './spatial-types';

const ATTENTION_SOURCE_MAP: Record<AttentionTarget['source'], PerformanceSource> = {
  user: 'touch', pointer: 'touch', speech: 'system', task: 'desktop',
  environment: 'system', privacy: 'system', sleep: 'system', debug: 'script',
};

/** 沿用 ATTENTION_PRIORITIES 相对次序：user 50 > speech 40 > task 30 > pointer 20 > environment 10。 */
const ATTENTION_SOURCE_PRIORITY: Record<AttentionTarget['source'], number> = {
  environment: 10, pointer: 20, task: 30, speech: 40, user: 50,
  debug: 60, sleep: 90, privacy: 100,
};

export function adaptAttentionTargetToIntent(
  target: AttentionTarget,
  ctx: SpatialIntentContext,
): PerformanceIntent | null {
  if (!validSpatialContext(ctx)) return null;
  const parsed = attentionTargetSchema.safeParse(target);
  if (!parsed.success) return null;
  const t = parsed.data;
  const now = ctx.now ?? ctx.createdAt;
  if (t.expiresAt !== null && (t.expiresAt <= now || t.expiresAt <= ctx.createdAt)) return null;
  const cleaned = stripUntrustedIntentFields(t);
  const ttlMs = t.expiresAt === null ? undefined : t.expiresAt - ctx.createdAt;
  return {
    intentId: ctx.intentId,
    source: ctx.source ?? ATTENTION_SOURCE_MAP[t.source],
    actorId: ctx.actorId ?? 'actor:default',
    ...(ctx.sceneId ? { sceneId: ctx.sceneId } : {}),
    ...(ctx.runId ? { runId: ctx.runId } : {}),
    ...(ctx.requestId ? { requestId: ctx.requestId } : {}),
    activityId: ctx.activityId ?? ctx.intentId,
    kind: 'spatial.attention',
    payload: cleaned.removed.length > 0 ? cleaned.payload : t,
    channels: GAZE_CHANNELS,
    priority: ctx.priority ?? ATTENTION_SOURCE_PRIORITY[t.source],
    interruptPolicy: 'preempt',
    ...(ttlMs !== undefined ? { ttlMs } : {}),
    generation: t.generation,
    createdAt: ctx.createdAt,
    attentionId: t.attentionId,
  };
}

export function adaptSpatialTargetToIntent(
  target: SpatialTarget,
  ctx: SpatialIntentContext,
): PerformanceIntent | null {
  if (!validSpatialContext(ctx)) return null;
  const parsed = spatialTargetSchema.safeParse(target);
  if (!parsed.success) return null;
  const s = parsed.data;
  const now = ctx.now ?? ctx.createdAt;
  if (s.expiresAt <= now || s.expiresAt <= ctx.createdAt) return null;
  const cleaned = stripUntrustedIntentFields(s);
  return {
    intentId: ctx.intentId,
    source: ctx.source ?? 'desktop',
    actorId: ctx.actorId ?? 'actor:default',
    ...(ctx.sceneId ? { sceneId: ctx.sceneId } : {}),
    ...(ctx.runId ? { runId: ctx.runId } : {}),
    ...(ctx.requestId ? { requestId: ctx.requestId } : {}),
    activityId: ctx.activityId ?? ctx.intentId,
    kind: 'spatial.gaze',
    payload: cleaned.removed.length > 0 ? cleaned.payload : s,
    channels: GAZE_CHANNELS,
    priority: ctx.priority ?? READ_ONLY_PRIORITY,
    interruptPolicy: 'preempt',
    ttlMs: s.expiresAt - ctx.createdAt,
    generation: ctx.generation,
    createdAt: ctx.createdAt,
    targetId: s.targetId,
    observationGeneration: s.observationGeneration,
  };
}

export interface SpatialMoveIntentInput {
  movementId: string;
  windowGeneration: number;
  source: SpatialMoveSource;
  priority?: number;
  targetId?: string;
  observationGeneration?: number;
  approachAnchor?: ApproachAnchor | null;
  pathDip?: readonly { x: number; y: number }[];
  speedDip?: number;
  allowedDisplayId?: string | null;
}

function validMoveInput(input: SpatialMoveIntentInput): boolean {
  if (!input || typeof input !== 'object') return false;
  if (typeof input.movementId !== 'string' || !input.movementId.trim()) return false;
  if (!Number.isInteger(input.windowGeneration) || input.windowGeneration < 0) return false;
  if (!(SPATIAL_MOVE_SOURCES as readonly string[]).includes(input.source)) return false;
  if (input.priority !== undefined && !Number.isFinite(input.priority)) return false;
  if (input.speedDip !== undefined && (!Number.isFinite(input.speedDip) || input.speedDip < 0)) return false;
  if (input.pathDip !== undefined && (!Array.isArray(input.pathDip) ||
      input.pathDip.some((p) => !p || !Number.isFinite(p.x) || !Number.isFinite(p.y)))) return false;
  if (input.allowedDisplayId !== undefined && input.allowedDisplayId !== null &&
      typeof input.allowedDisplayId !== 'string') return false;
  if (input.targetId !== undefined && (typeof input.targetId !== 'string' || !input.targetId.trim())) return false;
  if (input.observationGeneration !== undefined &&
      (!Number.isInteger(input.observationGeneration) || input.observationGeneration < 0)) return false;
  if (input.approachAnchor !== undefined && input.approachAnchor !== null &&
      !approachAnchorSchema.safeParse(input.approachAnchor).success) return false;
  return true;
}

export function adaptWindowMovementToIntent(
  input: SpatialMoveIntentInput,
  ctx: SpatialIntentContext,
): PerformanceIntent | null {
  if (!validSpatialContext(ctx) || !validMoveInput(input)) return null;
  if (ctx.ttlMs !== undefined && (!Number.isFinite(ctx.ttlMs) || ctx.ttlMs <= 0)) return null;
  const cleaned = stripUntrustedIntentFields(input);
  return {
    intentId: ctx.intentId,
    source: ctx.source ?? 'desktop',
    actorId: ctx.actorId ?? 'actor:default',
    ...(ctx.sceneId ? { sceneId: ctx.sceneId } : {}),
    ...(ctx.runId ? { runId: ctx.runId } : {}),
    ...(ctx.requestId ? { requestId: ctx.requestId } : {}),
    activityId: ctx.activityId ?? ctx.intentId,
    kind: 'spatial.move',
    payload: cleaned.removed.length > 0 ? cleaned.payload : input,
    channels: WINDOW_CHANNELS,
    priority: input.priority ?? SPATIAL_MOVE_PRIORITY[input.source],
    interruptPolicy: 'preempt',
    ...(ctx.ttlMs !== undefined ? { ttlMs: ctx.ttlMs } : {}),
    generation: ctx.generation,
    createdAt: ctx.createdAt,
    movementId: input.movementId,
    windowGeneration: input.windowGeneration,
    ...(input.targetId ? { targetId: input.targetId } : {}),
    ...(input.observationGeneration !== undefined ? { observationGeneration: input.observationGeneration } : {}),
  };
}
