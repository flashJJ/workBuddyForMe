import {
  OBSERVATION_PAUSE_REASONS,
  SpatialTargetRegistry,
  evaluateObservationRequest,
  observationAuditEvent,
  type ObservationKind,
} from '@wbfm/shared/schemas';
import {
  AUDIT_PROVIDER, isDesktopObservationQuery, observationErrorReason,
  positiveInt,
  type AuditDecision, type DesktopObservationOptions, type DesktopObservationProviderOptions,
  type DesktopObservationQuery, type DesktopObservationResult, type ObservationAudit,
  type ObservationChannel, type Outcome, type RequestContext, type ResolvedOutcome,
} from './observation-provider-support';
import { observeUiaTarget, observeWindowTarget } from './provider/observe-targets';

export type {
  DesktopObservationOptions, DesktopObservationProviderOptions, DesktopObservationQuery,
  DesktopObservationResult, ObservationCandidate, ObservationAudit, ObservationChannel,
  ObservationTargetMeta,
} from './observation-provider-support';
export type { ObservationArea } from './observation';

/** 只读窗口/UIA 观察编排：授权门 → 只读路由 → 身份/前台复核 → 目标代际登记 → 脱敏审计。 */
export class WindowUiaObservationProvider {
  readonly registry: SpatialTargetRegistry;
  private readonly channel: ObservationChannel;
  private readonly now: () => number;
  private readonly ttlMs: number;
  private readonly maxCandidates: number;
  private readonly auditLimit: number;
  private readonly generations = new Map<string, number>();
  private readonly active = new Map<string, number>();
  private readonly latestSeq = new Map<string, number>();
  private readonly audits: ObservationAudit[] = [];
  private epoch = 0;
  private requestSeq = 0;

  constructor(options: DesktopObservationProviderOptions) {
    this.channel = options.channel;
    this.registry = options.registry ?? new SpatialTargetRegistry();
    this.now = options.now ?? Date.now;
    this.ttlMs = Number.isFinite(options.ttlMs) && (options.ttlMs as number) > 0 ? Math.floor(options.ttlMs as number) : 10_000;
    this.maxCandidates = positiveInt(options.maxCandidates, 8);
    this.auditLimit = positiveInt(options.auditLimit, 32);
  }

  recentAudit(): ObservationAudit[] {
    return this.audits.map((entry) => ({ ...entry }));
  }

  /** 清除短期目标、在途观察与脱敏审计摘要；只清内存，不新增持久化。 */
  clearTargets(): void {
    this.epoch += 1;
    this.registry.clear();
    this.active.clear();
    this.generations.clear();
    this.latestSeq.clear();
    this.audits.length = 0;
  }

  async observe(
    query: DesktopObservationQuery,
    options?: DesktopObservationOptions,
  ): Promise<DesktopObservationResult> {
    const now = this.now();
    if (!isDesktopObservationQuery(query)) {
      return this.finish('uia_tree', { allowed: false, reason: 'invalid-query' }, 'invalid', now,
        { status: 'unavailable', reason: 'invalid-query' });
    }
    const kind: ObservationKind = query.kind === 'window' ? 'foreground_metadata' : 'uia_tree';
    const safe: DesktopObservationOptions = options && typeof options === 'object' ? options : {};
    const mode = safe.mode ?? 'user_once';
    if (mode !== 'user_once' && mode !== 'scheduled') {
      return this.finish(kind, { allowed: false, reason: 'invalid-mode' }, 'invalid', now,
        { status: 'unavailable', reason: 'invalid-mode' });
    }
    const decision = evaluateObservationRequest({
      kind, mode, settings: safe.settings, context: safe.context,
    });
    if (!decision.allowed) {
      if (OBSERVATION_PAUSE_REASONS.includes(decision.reason as (typeof OBSERVATION_PAUSE_REASONS)[number])) {
        this.clearTargets();
      }
      return this.finish(kind, decision, 'unavailable', now, {
        status: 'unavailable', reason: decision.reason,
      });
    }
    const explicitTargetId = query.targetId === undefined ? undefined : query.targetId.trim();
    if (query.targetId !== undefined && (!explicitTargetId || explicitTargetId.length > 160)) {
      return this.finish(kind, decision, 'invalid', now, { status: 'unavailable', reason: 'invalid-query' });
    }
    const epoch = this.epoch;
    const seq = ++this.requestSeq;
    const targetContext = {
      channel: this.channel,
      maxCandidates: this.maxCandidates,
      ttlMs: this.ttlMs,
    };
    let outcome: Outcome;
    try {
      outcome = query.kind === 'window'
        ? await observeWindowTarget(targetContext, query, safe, now, explicitTargetId)
        : await observeUiaTarget(targetContext, query, safe, now, explicitTargetId);
    } catch (error) {
      outcome = { status: 'unavailable', reason: observationErrorReason(error) };
    }
    const resolved = this.resolveOutcome(outcome, { epoch, seq, now });
    if (resolved.status !== 'unique' && explicitTargetId && epoch === this.epoch &&
        resolved.reason !== 'stale-observation') {
      const last = this.latestSeq.get(explicitTargetId) ?? 0;
      if (last <= seq) {
        this.invalidate(explicitTargetId);
        this.latestSeq.set(explicitTargetId, seq);
      }
    }
    return this.finish(kind, decision, this.auditResult(resolved), now, resolved);
  }

  private resolveOutcome(outcome: Outcome, ctx: RequestContext): ResolvedOutcome {
    if (ctx.epoch !== this.epoch) return { status: 'unavailable', reason: 'observation-cleared' };
    if (outcome.status !== 'unique' || !outcome.pending) {
      if (outcome.status === 'unique') return { status: 'unavailable', reason: 'identity-missing' };
      return {
        status: outcome.status, reason: outcome.reason ?? 'unavailable',
        candidates: outcome.candidates ?? [],
      };
    }
    const pending = outcome.pending;
    const last = this.latestSeq.get(pending.targetId);
    if (last !== undefined && last > ctx.seq) {
      return { status: 'unavailable', reason: 'stale-observation' };
    }
    const generation = this.nextGeneration(pending.targetId);
    const target = pending.build(generation);
    if (!target) return { status: 'unavailable', reason: 'identity-missing' };
    const stored = this.registry.upsert(target, ctx.now);
    if (!stored.ok) return { status: 'unavailable', reason: stored.reason };
    this.active.set(target.targetId, generation);
    this.latestSeq.set(target.targetId, ctx.seq);
    return { status: 'unique', target: stored.target, ...(pending.meta ? { meta: pending.meta } : {}) };
  }

  private nextGeneration(targetId: string): number {
    const next = (this.generations.get(targetId) ?? 0) + 1;
    this.generations.set(targetId, next);
    return next;
  }

  private invalidate(targetId: string): void {
    const generation = this.active.get(targetId);
    if (generation !== undefined) {
      this.registry.remove(targetId, generation);
      this.active.delete(targetId);
    }
  }

  private auditResult(outcome: ResolvedOutcome): 'success' | 'empty' | 'unavailable' | 'invalid' {
    if (outcome.status === 'unique') return 'success';
    if (outcome.reason === 'empty') return 'empty';
    if (['invalid-query', 'invalid-response', 'invalid-target'].includes(outcome.reason)) return 'invalid';
    return 'unavailable';
  }

  private finish(
    kind: ObservationKind,
    decision: AuditDecision,
    result: 'success' | 'empty' | 'unavailable' | 'invalid',
    now: number,
    outcome: ResolvedOutcome,
  ): DesktopObservationResult {
    const audit = observationAuditEvent({ at: now, provider: AUDIT_PROVIDER, kind, decision, result });
    this.audits.push({ ...audit });
    if (this.audits.length > this.auditLimit) this.audits.shift();
    const publicAudit = { ...audit };
    if (outcome.status === 'unique') {
      return { status: 'unique', target: outcome.target, ...(outcome.meta ? { meta: outcome.meta } : {}), audit: publicAudit };
    }
    return {
      status: outcome.status, reason: outcome.reason,
      candidates: outcome.candidates ?? [], audit: publicAudit,
    };
  }
}
