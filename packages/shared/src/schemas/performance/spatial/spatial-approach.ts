/**
 * v7.71 U4-1：SpatialTarget + approachAnchor → gaze / window-bounds 子意图组合。
 * 纯适配：no-go 或目标过期/歧义/不可达时不生成移动意图（不申请 setBounds）；不新增目标注册表。
 */
import type { AnchorDisplay, ApproachPlan } from '../../media/spatial/approach-anchor';
import { resolveApproachAnchor } from '../../media/spatial/approach-anchor';
import type { SpatialTarget } from '../../media/spatial/target';
import { spatialTargetSchema } from '../../media/spatial/target';
import type { PerformanceIntent } from '../intent';
import {
  GAZE_CHANNELS,
  READ_ONLY_PRIORITY,
  SPATIAL_MOVE_PRIORITY,
  WINDOW_CHANNELS,
  validSpatialContext,
  type SpatialIntentContext,
  type SpatialMoveSource,
} from './spatial-types';

export interface SpatialApproachOptions {
  display: AnchorDisplay;
  petSize: { width: number; height: number };
  roamingAllowed: boolean;
  gapDip?: number;
  clearRadiusDip?: number;
}

export interface SpatialApproachIntentOptions extends SpatialIntentContext {
  targetId: string;
  observationGeneration: number;
  movementId?: string;
  windowGeneration?: number;
  movementSource?: SpatialMoveSource;
  pathDip?: readonly { x: number; y: number }[];
  speedDip?: number;
  allowedDisplayId?: string | null;
}

export interface SpatialIntentBundle {
  intents: PerformanceIntent[];
  warnings: readonly string[];
}

export function adaptApproachPlanToIntents(
  plan: ApproachPlan,
  options: SpatialApproachIntentOptions,
): SpatialIntentBundle {
  if (!validSpatialContext(options) || typeof options.targetId !== 'string' || !options.targetId.trim() ||
      !Number.isInteger(options.observationGeneration) || options.observationGeneration < 0) {
    return { intents: [], warnings: ['invalid-context'] };
  }
  if (!plan || typeof plan !== 'object' || typeof plan.status !== 'string') {
    return { intents: [], warnings: ['invalid-approach-plan'] };
  }
  if (options.ttlMs !== undefined && (!Number.isFinite(options.ttlMs) || options.ttlMs <= 0)) {
    return { intents: [], warnings: ['target-expired'] };
  }
  const activityId = options.activityId ?? options.intentId;
  const base = {
    source: options.source ?? 'desktop',
    actorId: options.actorId ?? 'actor:default',
    ...(options.sceneId ? { sceneId: options.sceneId } : {}),
    ...(options.runId ? { runId: options.runId } : {}),
    ...(options.requestId ? { requestId: options.requestId } : {}),
    activityId,
    targetId: options.targetId,
    observationGeneration: options.observationGeneration,
    ...(options.ttlMs !== undefined ? { ttlMs: options.ttlMs } : {}),
    generation: options.generation,
    createdAt: options.createdAt,
  } satisfies Omit<PerformanceIntent, 'intentId' | 'kind' | 'payload' | 'channels' | 'priority' | 'interruptPolicy'>;
  const warnings: string[] = [];
  const intents: PerformanceIntent[] = [];
  if (plan.gaze) {
    intents.push({
      ...base,
      intentId: options.intentId,
      kind: 'spatial.gaze',
      payload: {
        targetId: options.targetId,
        status: plan.status,
        gaze: plan.gaze,
        ...(plan.status === 'reachable' ? { anchor: plan.anchor } : {}),
      },
      channels: GAZE_CHANNELS,
      priority: options.priority ?? READ_ONLY_PRIORITY,
      interruptPolicy: 'preempt',
    });
  }
  if (plan.status === 'reachable' && plan.movement.required) {
    const movementId = options.movementId;
    const windowGeneration = options.windowGeneration;
    if (typeof movementId !== 'string' || !movementId.trim() ||
        !Number.isInteger(windowGeneration) || (windowGeneration as number) < 0) {
      warnings.push('movement-context-missing');
    } else {
      const movementSource = options.movementSource ?? 'roam';
      intents.push({
        ...base,
        intentId: options.movementIntentId ?? `${options.intentId}:move`,
        kind: 'spatial.move',
        payload: {
          movementKind: 'window-bounds',
          movementId,
          windowGeneration,
          source: movementSource,
          priority: SPATIAL_MOVE_PRIORITY[movementSource],
          anchor: plan.anchor,
          gaze: plan.gaze,
          ...(options.pathDip ? { pathDip: options.pathDip } : {}),
          ...(options.speedDip !== undefined ? { speedDip: options.speedDip } : {}),
          ...(options.allowedDisplayId !== undefined ? { allowedDisplayId: options.allowedDisplayId } : {}),
        },
        channels: WINDOW_CHANNELS,
        priority: SPATIAL_MOVE_PRIORITY[movementSource],
        interruptPolicy: 'preempt',
        movementId,
        windowGeneration,
      });
    }
  } else if (plan.status !== 'reachable') {
    warnings.push(`movement-not-requested:${plan.reason}`);
  }
  return { intents, warnings };
}

export interface SpatialTargetIntentOptions extends SpatialIntentContext {
  approach: SpatialApproachOptions;
  movementId?: string;
  windowGeneration?: number;
  movementSource?: SpatialMoveSource;
  pathDip?: readonly { x: number; y: number }[];
  speedDip?: number;
  allowedDisplayId?: string | null;
}

export function adaptSpatialTargetToIntents(
  target: SpatialTarget,
  options: SpatialTargetIntentOptions,
): SpatialIntentBundle {
  if (!validSpatialContext(options)) return { intents: [], warnings: ['invalid-context'] };
  const parsed = spatialTargetSchema.safeParse(target);
  if (!parsed.success) return { intents: [], warnings: ['invalid-target'] };
  const s = parsed.data;
  const now = options.now ?? options.createdAt;
  if (s.expiresAt <= now || s.expiresAt <= options.createdAt) {
    return { intents: [], warnings: ['target-expired'] };
  }
  const approach = options.approach;
  if (!approach || !approach.display || !approach.petSize) {
    return { intents: [], warnings: ['invalid-approach-options'] };
  }
  const plan = resolveApproachAnchor(s, {
    display: approach.display,
    petSize: approach.petSize,
    roamingAllowed: approach.roamingAllowed,
    ...(approach.gapDip !== undefined ? { gapDip: approach.gapDip } : {}),
    ...(approach.clearRadiusDip !== undefined ? { clearRadiusDip: approach.clearRadiusDip } : {}),
    now,
  });
  return adaptApproachPlanToIntents(plan, {
    ...options,
    targetId: s.targetId,
    observationGeneration: s.observationGeneration,
    ttlMs: s.expiresAt - options.createdAt,
  });
}
