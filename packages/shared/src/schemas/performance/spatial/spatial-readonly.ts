/**
 * v7.71 U4-2：只读观察与非拦截指示组合（纯契约）。
 * 复用 v7.9 观察授权策略（evaluateObservationRequest）与 U4-1 空间 Intent 适配器；
 * 不新增第二套 target registry / 观察策略 / 授权或写路径，不生成任何桌面写意图。
 * observe / attention / highlight / subtitle / approach 共享同 targetId + observationGeneration + activityId。
 */
import {
  evaluateObservationRequest,
  type ObservationContext, type ObservationKind, type ObservationSettings,
} from '../../media/spatial/observation-policy';
import { spatialTargetSchema, type SpatialTarget } from '../../media/spatial/target';
import type { PerformanceChannel, PerformanceIntent } from '../intent';
import { adaptSpatialTargetToIntents, type SpatialApproachOptions } from './spatial-approach';
import { adaptSpatialTargetToIntent } from './spatial-intents';
import { READ_ONLY_PRIORITY, validSpatialContext, type SpatialIntentContext } from './spatial-types';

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

const INVALIDATION_REASONS: ReadonlySet<string> = new Set([
  'window-closed', 'target-closed', 'expired', 'scroll-gone', 'occluded', 'user-cancelled',
  'reselect', 'cleared', 'model-change', 'geometry-changed', 'target-stale',
]);

function emptyComposition(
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

function baseIntentFields(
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

/**
 * 组合同一目标代际下的只读子活动。任何未授权/不安全/失效/非法状态 fail-closed：
 * 返回空子活动与空意图，不产生半截观察或指示/移动意图。
 */
export function composeReadonlyTargetActivities(
  input: ReadonlyTargetCompositionInput,
): ReadonlyTargetComposition {
  if (!input || typeof input !== 'object' || !validSpatialContext(input.context)) {
    return emptyComposition('blocked', 'invalid-context');
  }
  const parsed = spatialTargetSchema.safeParse(input.target);
  if (!parsed.success) return emptyComposition('blocked', 'invalid-target');
  const target = parsed.data;
  const ctx = input.context;
  const now = ctx.now ?? ctx.createdAt;
  const invalidation = typeof input.invalidation === 'string' && input.invalidation.trim()
    ? input.invalidation.trim() : null;
  if (invalidation !== null) {
    return emptyComposition('cleared', INVALIDATION_REASONS.has(invalidation) ? invalidation : 'invalidated');
  }
  if (!Number.isFinite(now) || target.expiresAt <= now) return emptyComposition('cleared', 'target-expired');
  if (target.verificationState === 'stale') return emptyComposition('cleared', 'target-stale');
  if (target.verificationState === 'unlocated') return emptyComposition('blocked', 'target-unlocated');

  const indicator = input.indicator;
  if (!indicator || indicator.pointerEventsNone !== true || indicator.focusable !== false) {
    return emptyComposition('blocked', 'indicator-unsafe');
  }
  const observation = input.observation;
  if (!observation || typeof observation !== 'object') {
    return emptyComposition('blocked', 'observation-unauthorized');
  }
  const decision = evaluateObservationRequest({
    kind: observation.kind,
    mode: observation.mode,
    ...(observation.settings ? { settings: observation.settings } : {}),
    ...(observation.context ? { context: observation.context } : {}),
  });
  if (!decision.allowed) return emptyComposition('blocked', decision.reason);

  const activityId = ctx.activityId ?? ctx.intentId;
  const ambiguous = target.verificationState === 'needs_confirmation' || (input.candidates?.length ?? 0) > 1;
  const uncertain = ambiguous || target.verificationState !== 'verified' || target.confidence < 0.6;
  const ttlMs = target.expiresAt - ctx.createdAt;
  const base = baseIntentFields(ctx, activityId, target);
  const intents: PerformanceIntent[] = [];
  const subActivities: ReadonlySubActivity[] = [];
  const warnings: string[] = [];

  // observe：只有通过 evaluateObservationRequest 才存在，且不包含标题/正文/路径。
  const observeIntent: PerformanceIntent = {
    ...base,
    intentId: `${activityId}:observe`,
    kind: 'spatial.observe',
    payload: {
      targetId: target.targetId,
      observationGeneration: target.observationGeneration,
      observationKind: observation.kind,
      observationMode: observation.mode,
    },
    channels: ['desktop-observe'],
    priority: READ_ONLY_PRIORITY,
    interruptPolicy: 'preempt',
    ttlMs,
  };
  const sub = (
    kind: ReadonlySubActivityKind,
    intentId: string,
    channels: readonly PerformanceChannel[],
    state: ReadonlySubActivity['state'],
    extra: Pick<ReadonlySubActivity, 'tone' | 'nonIntercepting'> = {},
  ): ReadonlySubActivity => ({
    kind, intentId, activityId, targetId: target.targetId,
    observationGeneration: target.observationGeneration, channels, state, ...extra,
  });
  intents.push(observeIntent);
  subActivities.push(sub('observe', observeIntent.intentId, observeIntent.channels, 'active'));

  // attention：复用 U4-1 空间目标 → gaze 适配（只读，不写窗口）。
  const attentionIntent = adaptSpatialTargetToIntent(target, {
    ...ctx,
    activityId,
    intentId: `${activityId}:attention`,
  });
  if (!attentionIntent) return emptyComposition('blocked', 'invalid-target');
  intents.push(attentionIntent);
  subActivities.push(sub(
    'attention', attentionIntent.intentId, attentionIntent.channels, 'active',
    { tone: uncertain ? 'uncertain' : 'confident' },
  ));

  // highlight：非拦截指示层描述（不拦截鼠标、不抢焦点；由 indicator 能力门保证）。
  subActivities.push(sub(
    'highlight', `${activityId}:highlight`, [], ambiguous ? 'awaiting-selection' : 'active',
    { tone: uncertain ? 'uncertain' : 'confident', nonIntercepting: true },
  ));

  // subtitle：只读提示（不确定语气提示；不携带原始标题/正文）。
  const subtitleIntent: PerformanceIntent = {
    ...base,
    intentId: `${activityId}:subtitle`,
    kind: 'spatial.subtitle',
    payload: {
      targetId: target.targetId,
      observationGeneration: target.observationGeneration,
      uncertainty: uncertain,
      selectionRequired: ambiguous,
    },
    channels: ['subtitle'],
    priority: READ_ONLY_PRIORITY,
    interruptPolicy: 'preempt',
    ttlMs,
  };
  intents.push(subtitleIntent);
  subActivities.push(sub(
    'subtitle', subtitleIntent.intentId, subtitleIntent.channels, 'active',
    { tone: uncertain ? 'uncertain' : 'confident' },
  ));

  // approach：多义时只进入选择、不生成移动意图；否侧复用 U4-1 适配器生成 window-bounds 意图。
  if (input.approach) {
    if (ambiguous) {
      subActivities.push(sub('approach', `${activityId}:approach`, ['window-bounds'], 'awaiting-selection'));
      warnings.push('selection-required');
    } else {
      const bundle = adaptSpatialTargetToIntents(target, {
        ...ctx,
        activityId,
        intentId: `${activityId}:approach`,
        approach: input.approach,
        ...(input.movementId ? { movementId: input.movementId } : {}),
        ...(input.windowGeneration !== undefined ? { windowGeneration: input.windowGeneration } : {}),
        ...(input.movementSource ? { movementSource: input.movementSource } : {}),
      });
      const moveIntent = bundle.intents.find((intent) => intent.kind === 'spatial.move');
      warnings.push(...bundle.warnings);
      if (moveIntent) {
        intents.push(moveIntent);
        subActivities.push(sub('approach', moveIntent.intentId, moveIntent.channels, 'active'));
      } else {
        subActivities.push(sub('approach', `${activityId}:approach`, ['window-bounds'], 'degraded'));
      }
    }
  }

  return {
    status: ambiguous ? 'needs-confirmation' : 'active',
    ...(ambiguous ? { reason: 'ambiguous-target' } : {}),
    activityId,
    targetId: target.targetId,
    observationGeneration: target.observationGeneration,
    selectionRequired: ambiguous,
    subActivities,
    intents,
    intentIds: intents.map((intent) => intent.intentId),
    warnings,
  };
}
