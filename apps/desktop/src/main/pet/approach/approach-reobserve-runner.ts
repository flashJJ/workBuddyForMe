/**
 * v7.9 Task 5/6 P2：只读 reobserve 的异步门禁与代际相关性校验。
 * 迟到 Promise、取消/替换/新 generation 后的旧结果只丢弃；校验失败经回调交回 coordinator 取消。
 */
import type { DisplayGeometrySnapshot, SpatialTarget } from '@wbfm/shared/schemas';
import type { PetSpatialContext } from '@wbfm/shared/pet';
import {
  checkApproachReobservation, type ApproachReobserveFn, type ApproachReobservePhase,
  type ApproachReobserveRequest, type ApproachTargetObservation,
} from './approach-reobserve';

export interface ApproachReobserveSnapshot {
  sessionId: string | null;
  epoch: number;
  phase: string;
  movementId: string | null;
  windowGeneration: number | null;
  target: SpatialTarget | null;
}

export interface ApproachReobserveHost {
  getSpatialContext(): PetSpatialContext | null;
  getDisplayGeometry(): DisplayGeometrySnapshot | null;
  getWindowGeneration(): number;
  snapshot(): ApproachReobserveSnapshot;
  now(): number;
  log?: (message: string) => void;
}

interface PendingReobserve {
  token: number;
  phase: ApproachReobservePhase;
  sessionId: string;
  epoch: number;
  movementId: string;
  windowGeneration: number;
}

export class ApproachReobserveRunner {
  private fn: ApproachReobserveFn | null;
  private token = 0;
  private pending: PendingReobserve | null = null;

  constructor(
    private readonly host: ApproachReobserveHost,
    reobserve: ApproachReobserveFn | null = null,
  ) {
    this.fn = reobserve;
  }

  setTarget(reobserve: ApproachReobserveFn | null): void {
    this.fn = reobserve;
    this.invalidate();
  }

  isEnabled(): boolean { return this.fn !== null; }
  hasPending(): boolean { return this.pending !== null; }

  invalidate(): void {
    this.token += 1;
    this.pending = null;
  }

  /** 发起只读复核；缺目标/会话/移动绑定时直接走失败回调，不伪造新目标。 */
  start(phase: ApproachReobservePhase, onPass: () => void, onReject: (reason: string) => void): void {
    const fn = this.fn;
    const snapshot = this.host.snapshot();
    const target = snapshot.target;
    const ctx = this.host.getSpatialContext();
    if (!fn || !target || !snapshot.sessionId || !snapshot.movementId ||
        snapshot.windowGeneration === null || !ctx) {
      onReject(ctx ? 'target-unavailable' : 'window-unavailable');
      return;
    }
    const token = ++this.token;
    const pending: PendingReobserve = {
      token, phase, sessionId: snapshot.sessionId, epoch: snapshot.epoch,
      movementId: snapshot.movementId, windowGeneration: snapshot.windowGeneration,
    };
    this.pending = pending;
    const request: ApproachReobserveRequest = {
      target: structuredClone(target),
      displayGeometry: this.host.getDisplayGeometry(),
      windowGeneration: pending.windowGeneration,
      sessionId: pending.sessionId, epoch: pending.epoch,
      movementId: pending.movementId, phase, now: this.host.now(),
    };
    let result: Promise<ApproachTargetObservation>;
    try {
      result = Promise.resolve(fn(request));
    } catch {
      result = Promise.resolve({ available: false, reason: 'reobserve-failed' });
    }
    void result
      .then((observation) => this.finish(pending, observation, onPass, onReject))
      .catch(() => this.finish(pending, { available: false, reason: 'reobserve-failed' }, onPass, onReject));
  }

  private finish(
    pending: PendingReobserve,
    observation: unknown,
    onPass: () => void,
    onReject: (reason: string) => void,
  ): void {
    if (this.pending?.token !== pending.token) return;
    this.pending = null;
    const ctx = this.host.getSpatialContext();
    const snapshot = this.host.snapshot();
    const target = snapshot.target;
    const windowGeneration = this.host.getWindowGeneration();
    const current = Boolean(ctx && target &&
      snapshot.sessionId === pending.sessionId && snapshot.epoch === pending.epoch &&
      snapshot.movementId === pending.movementId &&
      snapshot.windowGeneration === pending.windowGeneration &&
      windowGeneration === pending.windowGeneration &&
      ctx.windowGeneration === windowGeneration &&
      (pending.phase === 'pre-move' ? snapshot.phase === 'approaching' : snapshot.phase === 'arrived'));
    if (!current || !ctx || !target) {
      this.host.log?.(`reobserve-stale phase=${pending.phase}`);
      return;
    }
    const check = checkApproachReobservation({
      target, ctx, displayGeometry: this.host.getDisplayGeometry(), observation, now: this.host.now(),
    });
    if (!check.ok) {
      onReject(check.reason);
      return;
    }
    onPass();
  }
}
