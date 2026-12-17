/** v7.71 U4-1：空间 Intent 适配的共享类型与优先级常量（纯契约）。 */
import { PERFORMANCE_PRIORITY, type PerformanceSource } from '../intent';

export interface SpatialIntentContext {
  intentId: string;
  movementIntentId?: string;
  actorId?: string;
  sceneId?: string;
  runId?: string;
  requestId?: string;
  activityId?: string;
  generation: number;
  createdAt: number;
  now?: number;
  source?: PerformanceSource;
  priority?: number;
  ttlMs?: number;
}

export const SPATIAL_MOVE_SOURCES = ['drag', 'throw', 'sit', 'roam', 'task'] as const;
export type SpatialMoveSource = (typeof SPATIAL_MOVE_SOURCES)[number];

/** 与 v7.8 PET_MOTION_PRIORITY 同值；主进程仲裁者仍是唯一窗口写者。 */
export const SPATIAL_MOVE_PRIORITY: Record<SpatialMoveSource, number> = {
  drag: 100, throw: 80, sit: 60, task: 40, roam: 20,
};

export const GAZE_CHANNELS = ['gaze'] as const;
export const WINDOW_CHANNELS = ['window-bounds'] as const;
export const READ_ONLY_PRIORITY = PERFORMANCE_PRIORITY.idle;

export function validSpatialContext(ctx: SpatialIntentContext): boolean {
  return Boolean(
    ctx && typeof ctx.intentId === 'string' && ctx.intentId.trim() &&
    Number.isInteger(ctx.generation) && ctx.generation >= 0 &&
    typeof ctx.createdAt === 'number' && Number.isFinite(ctx.createdAt),
  );
}
