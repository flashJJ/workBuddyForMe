/**
 * v7.9 Task 5：ApproachController 纯状态机（不读时钟、不建定时器、不调用 setBounds）。
 * 复用 resolveApproachAnchor 与 adaptApproachPlanToIntents；旧目标/旧 movement/旧 Promise 回调一律拒绝。
 */
import { resolveApproachAnchor } from '../../media/spatial/approach-anchor';
import type { SpatialTarget } from '../../media/spatial/target';
import { spatialTargetSchema } from '../../media/spatial/target';
import type { PerformanceIntent } from '../intent';
import { adaptApproachPlanToIntents, type SpatialApproachOptions } from './spatial-approach';
import { checkSpatialMovementCallback, checkSpatialTargetCallback } from './spatial-policy';
import { validSpatialContext, type SpatialIntentContext } from './spatial-types';
import {
  APPROACH_PAUSE_REASONS, clone, correlationMismatch, finite, identityKey, positionMatches,
  validApproach, validBinding, validPosition,
  type ApproachArrivalCallback, type ApproachBeginInput, type ApproachDecision, type ApproachIndication,
  type ApproachMoveBinding, type ApproachObservationOptions, type ApproachOutcome, type ApproachPauseReason,
  type ApproachPhase, type ApproachStateSnapshot, type ApproachWindowPosition, type StoredSession,
} from './approach-controller-support';

export type {
  ApproachArrivalCallback, ApproachBeginInput, ApproachCorrelation, ApproachDecision, ApproachIndication,
  ApproachMoveBinding, ApproachObservationOptions, ApproachOutcome, ApproachPauseReason, ApproachPhase,
  ApproachStateSnapshot, ApproachWindowPosition,
} from './approach-controller-support';
export { APPROACH_PAUSE_REASONS, APPROACH_POSITION_TOLERANCE_DIP } from './approach-controller-support';

/** 单实例状态机：每次 begin/目标更新/重观察产生新 epoch 与新 movementId，旧回调无法命中当前 session。 */
export class ApproachController {
  private session: StoredSession | null = null;
  private sequence = 0;
  private phase: ApproachPhase = 'idle';
  private stopReason: string | null = null;

  begin(input: ApproachBeginInput): ApproachDecision {
    this.session = null;
    if (this.phase !== 'idle') this.phase = 'stopped';
    const context = input?.context;
    if (!validSpatialContext(context)) return this.fail('invalid-context');
    const at = context.now ?? context.createdAt;
    if (!finite(at)) return this.fail('invalid-context');
    const approach = input?.approach;
    if (!validApproach(approach)) return this.fail('invalid-approach-options');
    const movement = input?.movement;
    if (!validBinding(movement)) return this.fail('invalid-movement-context');
    const parsed = spatialTargetSchema.safeParse(input?.target);
    if (!parsed.success) return this.fail('invalid-target');
    if (parsed.data.expiresAt <= at || parsed.data.expiresAt <= context.createdAt) return this.fail('target-expired');
    return this.planSession(parsed.data, approach, context, movement, at);
  }

  onTarget(target: unknown, now?: number): ApproachDecision {
    const session = this.session;
    if (!session) return this.build('rejected', false, 'no-active-session');
    return this.applyTarget(session, target, now, false);
  }

  reobserve(target: unknown, now?: number): ApproachDecision {
    const session = this.session;
    if (!session) return this.build('rejected', false, 'no-active-session');
    return this.applyTarget(session, target, now, true);
  }

  onArrival(callback: ApproachArrivalCallback, now?: number): ApproachDecision {
    const session = this.session;
    if (!session) return this.build('rejected', false, 'no-active-session');
    const at = this.nowFor(now, session);
    if (session.target.expiresAt <= at) return this.stopSession('target-expired');
    if (!callback || typeof callback !== 'object') return this.build('rejected', false, 'invalid-arrival');
    const staleReason = correlationMismatch(session, callback);
    if (staleReason) return this.build('rejected', false, staleReason);
    if (session.phase !== 'approaching') {
      const reason = session.phase === 'looking' ? 'no-active-movement' : 'arrival-already-handled';
      return this.build('rejected', false, reason);
    }
    const movement = checkSpatialMovementCallback(
      { movementId: callback.movementId, windowGeneration: callback.windowGeneration },
      { movementId: session.movementId, windowGeneration: session.windowGeneration },
      session.windowGeneration,
    );
    if (!movement.accepted) return this.build('rejected', false, movement.reason);
    const target = checkSpatialTargetCallback({
      targetId: callback.targetId ?? session.target.targetId,
      observationGeneration: callback.observationGeneration ?? session.target.observationGeneration,
      expiresAt: session.target.expiresAt,
    }, {
      targetId: session.target.targetId, observationGeneration: session.target.observationGeneration,
      expiresAt: session.target.expiresAt,
    }, at);
    if (!target.accepted) return this.build('rejected', false, target.reason);
    if (callback.position !== undefined && !validPosition(callback.position)) {
      return this.build('rejected', false, 'invalid-position');
    }
    if (callback.position !== undefined) session.lastPosition = clone(callback.position);
    session.phase = 'arrived';
    this.phase = 'arrived';
    if (session.lastPosition && !positionMatches(session, session.lastPosition)) {
      return this.degradeToLook(session, 'position-mismatch');
    }
    return this.build('arrived', true, 'arrival-pending-confirmation');
  }

  onPosition(position: ApproachWindowPosition, options: ApproachObservationOptions = {}): ApproachDecision {
    const session = this.session;
    if (!session) return this.build('rejected', false, 'no-active-session');
    const at = this.nowFor(options?.now, session);
    if (session.target.expiresAt <= at) return this.stopSession('target-expired');
    const staleReason = correlationMismatch(session, options?.correlation);
    if (staleReason) return this.build('rejected', false, staleReason);
    if (!validPosition(position)) return this.build('rejected', false, 'invalid-position');
    const next = clone(position);
    session.lastPosition = next;
    const arrivedPhase = session.phase === 'arrived' || session.phase === 'indicating';
    if (arrivedPhase && !positionMatches(session, next)) return this.degradeToLook(session, 'position-mismatch');
    return this.build('recorded', true, 'position-recorded');
  }

  confirmArrival(position?: ApproachWindowPosition | null, options: ApproachObservationOptions = {}): ApproachDecision {
    const session = this.session;
    if (!session) return this.build('rejected', false, 'no-active-session');
    const at = this.nowFor(options?.now, session);
    if (session.target.expiresAt <= at) return this.stopSession('target-expired');
    const staleReason = correlationMismatch(session, options?.correlation);
    if (staleReason) return this.build('rejected', false, staleReason);
    if (session.phase !== 'arrived') {
      return this.build('rejected', false, session.phase === 'indicating' ? 'already-indicating' : 'arrival-not-signaled');
    }
    if (position !== undefined && position !== null) {
      if (!validPosition(position)) return this.build('rejected', false, 'invalid-position');
      session.lastPosition = clone(position);
    }
    const pos = session.lastPosition;
    if (!pos) return this.build('rejected', false, 'position-missing');
    if (!positionMatches(session, pos)) return this.degradeToLook(session, 'position-mismatch');
    const gaze = session.intents.find((intent) => intent.kind === 'spatial.gaze');
    if (!gaze || session.plan.status !== 'reachable' || !session.plan.anchor || !session.plan.gaze) {
      return this.degradeToLook(session, 'indication-unavailable');
    }
    const indication: ApproachIndication = {
      targetId: session.target.targetId, observationGeneration: session.target.observationGeneration,
      epoch: session.epoch, sessionId: session.sessionId, activityId: session.activityId,
      anchor: clone(session.plan.anchor), gaze: clone(session.plan.gaze),
    };
    session.phase = 'indicating'; session.indication = indication; this.phase = 'indicating';
    return this.build('indicate', true, 'arrival-confirmed', [gaze]);
  }

  cancel(reason = 'cancelled'): ApproachDecision {
    if (!this.session) return this.build('rejected', false, 'no-active-session');
    const safe = typeof reason === 'string' && reason.trim() ? reason.trim() : 'cancelled';
    return this.stopSession(safe);
  }

  pause(reason: ApproachPauseReason = 'user-paused'): ApproachDecision {
    if (!this.session) return this.build('rejected', false, 'no-active-session');
    const safe = (APPROACH_PAUSE_REASONS as readonly string[]).includes(reason) ? reason : 'user-paused';
    return this.stopSession(safe);
  }

  onUserTakeover(): ApproachDecision {
    if (!this.session) return this.build('rejected', false, 'no-active-session');
    return this.stopSession('user-takeover');
  }

  onWindowClosed(windowGeneration?: number): ApproachDecision {
    const session = this.session;
    if (!session) return this.build('rejected', false, 'no-active-session');
    if (windowGeneration !== undefined) {
      if (!Number.isInteger(windowGeneration) || windowGeneration < 0) {
        return this.build('rejected', false, 'invalid-window-generation');
      }
      if (windowGeneration !== session.windowGeneration) {
        return this.build('rejected', false, 'stale-window-generation');
      }
    }
    return this.stopSession('window-closed');
  }

  snapshot(): ApproachStateSnapshot {
    const s = this.session;
    return clone({
      phase: this.phase, epoch: s?.epoch ?? this.sequence, sessionId: s?.sessionId ?? null,
      activityId: s?.activityId ?? null, target: s?.target ?? null, plan: s?.plan ?? null,
      indication: s?.indication ?? null, movementId: s?.movementId ?? null,
      windowGeneration: s?.windowGeneration ?? null, lastPosition: s?.lastPosition ?? null,
      stopReason: this.stopReason, intents: s?.intents ?? [],
    });
  }

  private applyTarget(session: StoredSession, target: unknown, now: number | undefined,
    sameTargetOnly: boolean): ApproachDecision {
    const parsed = spatialTargetSchema.safeParse(target);
    if (!parsed.success) return this.build('rejected', false, 'invalid-target');
    const next = parsed.data;
    const sameId = next.targetId === session.target.targetId;
    if (sameTargetOnly && !sameId) return this.build('rejected', false, 'target-mismatch');
    if (sameId && identityKey(next) !== identityKey(session.target)) {
      return this.build('rejected', false, 'identity-conflict');
    }
    if (sameId && next.observationGeneration <= session.target.observationGeneration) {
      return this.build('rejected', false, 'stale-target-generation');
    }
    const at = this.nowFor(now, session);
    if (next.expiresAt <= at || next.expiresAt <= session.context.createdAt) return this.stopSession('target-expired');
    return this.planSession(next, session.approach, session.context, session.binding, at);
  }

  private planSession(target: SpatialTarget, approach: SpatialApproachOptions, context: SpatialIntentContext,
    binding: ApproachMoveBinding, now: number): ApproachDecision {
    const sequence = this.sequence + 1;
    const intentId = `${context.intentId}:s${sequence}`;
    const activityId = `${context.activityId ?? context.intentId}:s${sequence}`;
    const movementId = `${binding.movementId}:s${sequence}`;
    const plan = resolveApproachAnchor(target, {
      display: approach.display, petSize: approach.petSize, roamingAllowed: approach.roamingAllowed,
      ...(approach.gapDip !== undefined ? { gapDip: approach.gapDip } : {}),
      ...(approach.clearRadiusDip !== undefined ? { clearRadiusDip: approach.clearRadiusDip } : {}), now,
    });
    const bundle = adaptApproachPlanToIntents(plan, {
      ...context, intentId, activityId, movementIntentId: `${intentId}:move`,
      targetId: target.targetId, observationGeneration: target.observationGeneration,
      ttlMs: target.expiresAt - context.createdAt, movementId,
      windowGeneration: binding.windowGeneration,
      ...(binding.movementSource !== undefined ? { movementSource: binding.movementSource } : {}),
      ...(binding.pathDip !== undefined ? { pathDip: binding.pathDip } : {}),
      ...(binding.speedDip !== undefined ? { speedDip: binding.speedDip } : {}),
      ...(binding.allowedDisplayId !== undefined ? { allowedDisplayId: binding.allowedDisplayId } : {}),
    });
    const hasMove = bundle.intents.some((intent) => intent.kind === 'spatial.move');
    if (plan.status === 'reachable' && !hasMove) {
      this.session = null;
      this.phase = 'stopped';
      this.stopReason = 'invalid-movement-context';
      return this.build('rejected', false, 'invalid-movement-context', [], ['movement-context-missing']);
    }
    const phase = hasMove ? 'approaching' : 'looking';
    this.sequence = sequence;
    this.session = {
      epoch: sequence, sessionId: `${target.targetId}@${target.observationGeneration}:s${sequence}`,
      intentId, activityId, movementId, windowGeneration: binding.windowGeneration,
      target: clone(target), plan: clone(plan), approach: clone(approach), context: clone(context),
      binding: clone(binding), phase, intents: clone(bundle.intents),
      lastPosition: null, indication: null, lastNow: now,
    };
    this.phase = phase;
    this.stopReason = null;
    const reason = phase === 'approaching' ? 'approach-requested'
      : plan.status === 'reachable' ? 'no-movement' : plan.reason;
    return this.build(phase === 'approaching' ? 'approach' : 'look', true, reason, bundle.intents, bundle.warnings);
  }

  private nowFor(now: number | undefined, session: StoredSession): number {
    if (!finite(now)) return session.lastNow;
    session.lastNow = now;
    return now;
  }

  private fail(reason: string): ApproachDecision {
    this.session = null; this.stopReason = reason;
    this.phase = this.sequence > 0 ? 'stopped' : 'idle';
    return this.build('rejected', false, reason);
  }

  private stopSession(reason: string): ApproachDecision {
    const had = this.session !== null;
    this.session = null; this.stopReason = reason;
    if (had) this.phase = 'stopped';
    return this.build('stopped', had, reason);
  }

  private build(outcome: ApproachOutcome, accepted: boolean, reason: string,
    intents: PerformanceIntent[] = [], warnings: readonly string[] = []): ApproachDecision {
    const s = this.session;
    return {
      outcome, accepted, phase: this.phase, reason, epoch: s?.epoch ?? this.sequence,
      sessionId: s?.sessionId ?? null, activityId: s?.activityId ?? null, targetId: s?.target.targetId ?? null,
      observationGeneration: s?.target.observationGeneration ?? null, movementId: s?.movementId ?? null,
      windowGeneration: s?.windowGeneration ?? null, plan: s ? clone(s.plan) : null,
      indication: s?.indication ? clone(s.indication) : null, intents: clone(intents), warnings: [...warnings],
    };
  }

  private degradeToLook(session: StoredSession, reason: string): ApproachDecision {
    const lookPlan = {
      status: 'look_in_place' as const, reason, anchor: null, movement: { required: false as const },
      gaze: session.plan.gaze,
    };
    const bundle = adaptApproachPlanToIntents(lookPlan, {
      ...session.context, intentId: session.intentId, activityId: session.activityId,
      movementIntentId: `${session.intentId}:move`, targetId: session.target.targetId,
      observationGeneration: session.target.observationGeneration,
      ttlMs: session.target.expiresAt - session.context.createdAt,
    });
    session.plan = clone(lookPlan);
    session.phase = 'looking';
    session.intents = clone(bundle.intents);
    session.indication = null;
    this.phase = 'looking';
    return this.build('look', true, reason, bundle.intents, [...bundle.warnings, 'degraded-from-arrival']);
  }
}
