/** 只读观察与非拦截指示类型契约与基础构造（批次 24 从 spatial-readonly.ts 外提，守 260 行预警） */
import type {
  ObservationContext,
  ObservationKind,
  ObservationSettings,
} from '../../../media/spatial/observation-policy';
import type { SpatialTarget } from '../../../media/spatial/target';
import type { PerformanceChannel, PerformanceIntent } from '../../intent';
import type { SpatialApproachOptions } from '../spatial-approach';
import type { SpatialIntentContext } from '../spatial-types';

export type ReadonlySubActivityKind = 'observe' | 'attention' | 'highlight' | 'subtitle' | 'approach';

export interface ReadonlySubActivity {
  kind: ReadonlySubActivityKind;
  intentId: string;
  activityId: string;
  targetId: string;
  observationGeneration: number;
  channels: readonly PerformanceChannel[];
  state: 'active' | 'awaiting-selection' | 'degraded';
  tone?: 'confident' | 'uncertain';
  /** 仅 highlight 使用：指示层必须不拦截鼠标/不抢焦点（由 UI 层能力声明）。 */
  nonIntercepting?: boolean;
}

export interface ReadonlyIndicatorSurface {
  pointerEventsNone: boolean;
  focusable: boolean;
}

export interface ReadonlyObservationAuthorization {
  kind: ObservationKind;
  mode: 'user_once' | 'scheduled';
  settings?: ObservationSettings;
  context?: ObservationContext;
}

export interface ReadonlyTargetCompositionInput {
  context: SpatialIntentContext;
  target: SpatialTarget;
  /** 省略表示未授权/未请求观察 → 默认 fail-closed，observe 子活动数量为 0。 */
  observation?: ReadonlyObservationAuthorization;
  /** 指示层安全能力；不满足不拦截鼠标/不抢焦点时 fail-closed。 */
  indicator?: ReadonlyIndicatorSurface;
  approach?: SpatialApproachOptions;
  /** 可选窗口移动上下文：缺省时不生成 window-bounds 意图（approach 子活动降级并给出 warning）。 */
  movementId?: string;
  windowGeneration?: number;
  movementSource?: 'drag' | 'throw' | 'sit' | 'roam' | 'task';
  /** 多义候选（与主目标同窗口/代际由调用方按 v7.9 候选契约校验；此处只决定是否进入选择）。 */
  candidates?: readonly SpatialTarget[];
  /** 关闭/过期/滚动消失/遮挡/取消等失效原因；非空即清理全部子活动且不生成新意图。 */
  invalidation?: string | null;
}

export type ReadonlyCompositionStatus = 'active' | 'needs-confirmation' | 'cleared' | 'blocked';

export interface ReadonlyTargetComposition {
  status: ReadonlyCompositionStatus;
  reason?: string;
  activityId: string | null;
  targetId: string | null;
  observationGeneration: number | null;
  selectionRequired: boolean;
  subActivities: ReadonlySubActivity[];
  intents: PerformanceIntent[];
  intentIds: string[];
  warnings: string[];
}

export const INVALIDATION_REASONS: ReadonlySet<string> = new Set([
  'window-closed', 'target-closed', 'expired', 'scroll-gone', 'occluded', 'user-cancelled',
  'reselect', 'cleared', 'model-change', 'geometry-changed', 'target-stale',
]);

export function emptyComposition(
  status: 'cleared' | 'blocked',
  reason: string,
  warnings: string[] = [],
): ReadonlyTargetComposition {
  return {
    status,
    reason,
    activityId: null,
    targetId: null,
    observationGeneration: null,
    selectionRequired: false,
    subActivities: [],
    intents: [],
    intentIds: [],
    warnings,
  };
}

export function baseIntentFields(
  context: SpatialIntentContext,
  activityId: string,
  target: SpatialTarget,
): Pick<PerformanceIntent, 'source' | 'actorId' | 'sceneId' | 'runId' | 'requestId' | 'activityId'
  | 'generation' | 'createdAt' | 'targetId' | 'observationGeneration'> {
  return {
    source: context.source ?? 'desktop',
    actorId: context.actorId ?? 'actor:default',
    ...(context.sceneId ? { sceneId: context.sceneId } : {}),
    ...(context.runId ? { runId: context.runId } : {}),
    ...(context.requestId ? { requestId: context.requestId } : {}),
    activityId,
    generation: context.generation,
    createdAt: context.createdAt,
    targetId: target.targetId,
    observationGeneration: target.observationGeneration,
  };
}
