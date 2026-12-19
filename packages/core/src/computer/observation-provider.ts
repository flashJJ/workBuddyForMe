import {
  OBSERVATION_PAUSE_REASONS,
  SpatialTargetRegistry,
  evaluateObservationRequest,
  observationAuditEvent,
  type ObservationKind,
} from '@wbfm/shared/schemas';
import {
  selectObservationWindow,
  selectUiaObservationElement,
  uiaElementObservationTarget,
  windowObservationTarget,
} from './observation';
import {
  AUDIT_PROVIDER, boundedTargetId, isDesktopObservationQuery, observationErrorReason,
  positiveInt, readUiaListPayload, readWindowListPayload, uiaCandidate, uiaObservationVerification,
  windowCandidate,
  type AuditDecision, type DesktopObservationOptions, type DesktopObservationProviderOptions,
  type DesktopObservationQuery, type DesktopObservationResult, type ObservationAudit,
  type ObservationChannel, type Outcome, type RequestContext, type ResolvedOutcome,
} from './observation-provider-support';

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
    let outcome: Outcome;
    try {
      outcome = query.kind === 'window'
        ? await this.observeWindow(query, safe, now, explicitTargetId)
        : await this.observeUia(query, safe, now, explicitTargetId);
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

  private async observeWindow(
    query: Extract<DesktopObservationQuery, { kind: 'window' }>,
    options: DesktopObservationOptions,
    now: number,
    explicitTargetId?: string,
  ): Promise<Outcome> {
    const titleQuery = query.titleQuery?.trim() ?? '';
    if (!titleQuery) return { status: 'unavailable', reason: 'invalid-query' };
    const windows = readWindowListPayload(await this.channel.windowList(options.signal));
    if (!windows) return { status: 'unavailable', reason: 'invalid-response' };
    const plan = selectObservationWindow(windows, titleQuery, query.area);
    if (plan.status === 'needs_confirmation') {
      return { status: 'needs_confirmation', reason: plan.reason,
        candidates: plan.candidates.slice(0, this.maxCandidates).map(windowCandidate) };
    }
    if (plan.status === 'unavailable') return { status: 'unavailable', reason: plan.reason };
    const win = plan.window;
    if (!Number.isSafeInteger(win.processId) || (win.processId ?? 0) <= 0) {
      return { status: 'unavailable', reason: 'identity-missing' };
    }
    if (!win.spatialRect || win.spatialRect.space === 'image') return { status: 'unavailable', reason: 'rect-unverified' };
    const targetId = explicitTargetId ?? boundedTargetId('window', win.handle);
    const verified = win.isForeground === true;
    const ttlMs = options.ttlMs ?? this.ttlMs;
    return {
      status: 'unique',
      pending: {
        targetId,
        build: (generation) => windowObservationTarget(win, {
          targetId, generation, now, ttlMs, processId: win.processId,
          verificationState: verified ? 'verified' : 'unverified', confidence: verified ? 0.8 : 0.5,
        }),
        meta: { label: win.title.slice(0, 200) },
      },
    };
  }

  private async observeUia(
    query: Extract<DesktopObservationQuery, { kind: 'uia-element' }>,
    options: DesktopObservationOptions,
    now: number,
    explicitTargetId?: string,
  ): Promise<Outcome> {
    const handle = query.windowHandle?.trim();
    const titleQuery = query.windowTitleQuery?.trim() ?? '';
    const maxNodes = query.maxNodes ?? 200;
    if ((!handle && !titleQuery) ||
        (query.name !== undefined && !query.name.trim()) ||
        (query.controlType !== undefined && !query.controlType.trim()) ||
        !Number.isInteger(maxNodes) || maxNodes < 1 || maxNodes > 500 ||
        (handle !== undefined && (!/^\d{1,15}$/.test(handle) || Number(handle) <= 0))) {
      return { status: 'unavailable', reason: 'invalid-query' };
    }
    const windows = readWindowListPayload(await this.channel.windowList(options.signal));
    if (!windows) return { status: 'unavailable', reason: 'invalid-response' };
    let win;
    if (handle) {
      const match = windows.find((item) => item.handle === handle);
      if (!match) return { status: 'unavailable', reason: 'window-not-available' };
      win = match;
    } else {
      const plan = selectObservationWindow(windows, titleQuery, query.area);
      if (plan.status === 'needs_confirmation') {
        return { status: 'needs_confirmation', reason: plan.reason,
          candidates: plan.candidates.slice(0, this.maxCandidates).map(windowCandidate) };
      }
      if (plan.status === 'unavailable') return { status: 'unavailable', reason: plan.reason };
      win = plan.window;
    }
    if (!Number.isSafeInteger(win.processId) || (win.processId ?? 0) <= 0) {
      return { status: 'unavailable', reason: 'identity-missing' };
    }
    const payload = readUiaListPayload(
      await this.channel.uiaList({ windowHandle: win.handle, maxNodes }, options.signal));
    if (!payload) return { status: 'unavailable', reason: 'invalid-response' };
    if (payload.windowHandle === undefined || payload.windowHandle !== win.handle) {
      return { status: 'unavailable', reason: 'identity-mismatch' };
    }
    const plan = selectUiaObservationElement(payload.elements, {
      name: query.name, controlType: query.controlType, totalNodes: payload.totalNodes,
      ...(payload.truncated !== undefined ? { truncated: payload.truncated } : {}),
      ...(payload.customDrawn !== undefined ? { customDrawn: payload.customDrawn } : {}),
      ...(payload.offscreenNodes !== undefined ? { offscreenNodes: payload.offscreenNodes } : {}),
      ...(payload.virtualizedNodes !== undefined ? { virtualizedNodes: payload.virtualizedNodes } : {}),
      ...(query.area !== undefined ? { area: query.area } : {}),
    });
    if (plan.status !== 'unique') {
      return {
        status: plan.status, reason: plan.reason,
        candidates: plan.candidates.slice(0, this.maxCandidates).map(uiaCandidate),
      };
    }
    const element = plan.element;
    if (element.processId !== win.processId) return { status: 'unavailable', reason: 'identity-mismatch' };
    // 目标身份固定为根窗口 HWND + PID + RuntimeId；子控件自有 HWND 不改变根归属。
    const rootElement = { ...element, windowHandle: win.handle };
    const targetId = explicitTargetId ?? boundedTargetId('uia', `${win.handle}:${element.runtimeId}`);
    const verification = uiaObservationVerification(win.isForeground === true, element);
    const ttlMs = options.ttlMs ?? this.ttlMs;
    return {
      status: 'unique',
      pending: {
        targetId,
        build: (generation) => uiaElementObservationTarget(rootElement, {
          targetId, generation, now, ttlMs, ...verification,
        }),
        meta: {
          label: element.name.slice(0, 200),
          role: element.controlType.slice(0, 60),
        },
      },
    };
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
