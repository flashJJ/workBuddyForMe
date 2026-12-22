/** v7.71 U4-2：只读观察与非拦截指示组合（类型契约见 ./readonly/spatial-readonly-model）。 */
import { evaluateObservationRequest } from '../../media/spatial/observation-policy';
import { spatialTargetSchema } from '../../media/spatial/target';
import type { PerformanceChannel, PerformanceIntent } from '../intent';
import { adaptSpatialTargetToIntents } from './spatial-approach';
import { adaptSpatialTargetToIntent } from './spatial-intents';
import { READ_ONLY_PRIORITY, validSpatialContext } from './spatial-types';
import {
  INVALIDATION_REASONS,
  baseIntentFields,
  emptyComposition,
  type ReadonlySubActivity,
  type ReadonlySubActivityKind,
  type ReadonlyTargetComposition,
  type ReadonlyTargetCompositionInput,
} from './readonly/spatial-readonly-model';
export type {
  ReadonlyCompositionStatus,
  ReadonlyIndicatorSurface,
  ReadonlyObservationAuthorization,
  ReadonlySubActivity,
  ReadonlySubActivityKind,
  ReadonlyTargetComposition,
  ReadonlyTargetCompositionInput,
} from './readonly/spatial-readonly-model';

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
