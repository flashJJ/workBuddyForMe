/**
 * v7.9 Task 5：主进程 approach 会话编排（生产入口 → 真实移动 → 到达/暂停/取消）。
 * 移动只经注入的 startMove（生产为 PetRoamingController 单程 pathDip → PetWindowMotionArbiter 唯一写窗）；
 * 不直接调用窗口写方法，不调用桌面输入/激活路由。
 */
import { ApproachController, type ApproachDecision, type ApproachPauseReason, type ApproachWindowPosition } from '@wbfm/shared/schemas';
import type { PetApproachCandidate, PetApproachEvent, PetApproachOrigin, PetSpatialContext } from '@wbfm/shared/pet';
import type { RoamSnapshot } from '../motion/pet-roaming';
import type { Rect } from '../pet-state';
import { normalizeApproachSessionCandidates } from './approach-candidates';
import {
  approachAnchorTopLeft, buildApproachBeginInput, buildPetApproachEvent,
  isApproachTargetTravelSafe, isApproachTtlAllowed,
  mapRoamPauseReason, normalizeApproachOrigin, normalizeApproachTarget, positionMatchesAnchor,
  readApproachPauseReason,
  windowPosition, type ApproachRequestInput,
} from './approach-context';
import type { ApproachCoordinatorDeps } from './approach-contracts';

export type { ApproachCoordinatorDeps, ApproachMoveStart } from './approach-contracts';

export class ApproachCoordinator {
  private readonly controller = new ApproachController();
  private sequence = 0;
  private generation = 0;
  private activeMovementId: string | null = null;
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;
  private detachSignals: (() => void) | null = null;
  private controlMove = false;
  private origin: PetApproachOrigin = 'user-request';
  private candidates: PetApproachCandidate[] = [];
  private lastEvent: PetApproachEvent | null = null;

  constructor(private readonly deps: ApproachCoordinatorDeps) {}

  /** 当前窗口绑定的最近事件（仅当前 windowGeneration；供 pet 查询通道）。 */
  currentEvent(): PetApproachEvent | null {
    const event = this.lastEvent;
    const win = this.deps.getWindow();
    if (!event || !win || win.isDestroyed()) return null;
    if (event.windowGeneration !== this.deps.getWindowGeneration()) return null;
    return structuredClone(event);
  }

  requestApproach(request: ApproachRequestInput): boolean {
    const now = this.now();
    const ctx = this.deps.getSpatialContext();
    const win = this.deps.getWindow();
    if (!ctx || !win || win.isDestroyed()) return false;
    const bounds = win.getBounds();
    const workArea = this.deps.getWorkArea(bounds);
    if (!workArea || !(workArea.width > 0 && workArea.height > 0)) return false;
    const petSize = this.deps.getPetSize();
    if (!(petSize.width > 0 && petSize.height > 0)) return false;

    this.stopActiveMove('replaced');
    this.releaseTransport();
    this.candidates = [];
    const displayGeometry = this.deps.getDisplayGeometry?.() ?? null;
    const target = normalizeApproachTarget(request.target, displayGeometry);
    if (!isApproachTtlAllowed(target, now)) return false;
    const candidates = normalizeApproachSessionCandidates(request.candidates, { target, ctx, displayGeometry, now });
    const roamingAllowed = request.roamingAllowed === true &&
      isApproachTargetTravelSafe(target, ctx, displayGeometry);
    const begin = buildApproachBeginInput({
      input: { ...request, target, roamingAllowed }, ctx, workArea, petSize,
      sequence: ++this.sequence, now, displayGeometry,
    });
    this.origin = normalizeApproachOrigin(request.origin);
    const decision = this.controller.begin(begin);
    if (!decision.accepted) {
      this.emit(decision);
      return false;
    }
    this.candidates = candidates;
    const blocked = readApproachPauseReason(this.deps.getSignals(), this.deps.isPrivacyActive());
    if (blocked) {
      this.emit(this.controller.pause(blocked));
      return false;
    }
    if (decision.outcome === 'approach' && decision.phase === 'approaching' && decision.movementId) {
      return this.startApproachMovement(decision, bounds, ctx, petSize);
    }
    this.emit(decision);
    this.attachTransport();
    return true;
  }

  clear(reason = 'cleared'): void {
    this.stopActiveMove(reason); this.releaseTransport();
    this.emit(this.controller.cancel(reason));
  }

  pause(reason: ApproachPauseReason): ApproachDecision {
    this.stopActiveMove('approach-paused'); this.releaseTransport();
    const decision = this.controller.pause(reason);
    this.emit(decision);
    return decision;
  }

  cancel(reason = 'cancelled'): ApproachDecision {
    this.stopActiveMove(reason); this.releaseTransport();
    const decision = this.controller.cancel(reason);
    this.emit(decision);
    return decision;
  }

  /** 隐私模式或外部信号变化后由 manager 主动触发（信号源仅在会话期订阅）。 */
  checkPauseSignals(): void {
    if (!this.isActive()) return;
    const reason = readApproachPauseReason(this.deps.getSignals(), this.deps.isPrivacyActive());
    if (reason) this.pause(reason);
  }

  /** 主进程漫游状态回调：到达转确认指示；拖拽接管/抢占/归位/关窗中断结束会话。 */
  handleRoamState(snapshot: RoamSnapshot): void {
    if (this.controlMove) return;
    const active = this.activeMovementId;
    if (snapshot.state === 'stopped' || snapshot.state === 'idle') {
      const reason = snapshot.stopReason ?? 'stopped';
      if (!active) return;
      if (reason === 'arrived') {
        this.activeMovementId = null;
        const ctx = this.deps.getSpatialContext();
        const size = this.deps.getPetSize();
        if (!ctx) { this.abortSession('window-unavailable'); return; }
        this.handleArrival(active, {
          x: snapshot.position.x, y: snapshot.position.y, width: size.width, height: size.height,
          displayId: ctx.displayId, geometryVersion: ctx.geometryVersion,
        });
        return;
      }
      this.activeMovementId = null;
      if (reason === 'drag' || reason === 'preempted') this.takeover(reason);
      else this.abortSession(reason);
      return;
    }
    if (snapshot.state === 'returning' && active) {
      this.activeMovementId = null;
      this.abortSession('return-home');
      return;
    }
    if (snapshot.state === 'paused' && active) {
      this.activeMovementId = null;
      const mapped = mapRoamPauseReason(snapshot.pausedReason);
      this.abortSession(mapped ?? snapshot.pausedReason ?? 'paused', mapped);
    }
  }

  /**
   * 到达回调：movementId/windowGeneration/目标代际由 ApproachController 校验；
   * 旧 movement/旧回调返回 rejected 且不改当前会话；到达后立即 confirmArrival 进入指示。
   */
  handleArrival(movementId: string, position: ApproachWindowPosition): ApproachDecision {
    const now = this.now();
    const windowGeneration = this.deps.getWindowGeneration();
    const arrival = this.controller.onArrival({ movementId, windowGeneration, position }, now);
    if (!arrival.accepted) return arrival;
    this.activeMovementId = null;
    if (arrival.outcome === 'arrived') {
      const confirmed = this.controller.confirmArrival(position, {
        now, correlation: { movementId, windowGeneration },
      });
      if (confirmed.phase === 'stopped') this.releaseTransport();
      this.emit(confirmed);
      return confirmed;
    }
    if (arrival.phase === 'stopped') this.releaseTransport();
    this.emit(arrival);
    return arrival;
  }

  onWindowClosed(): void {
    this.activeMovementId = null;
    this.releaseTransport();
    this.controller.onWindowClosed(this.deps.getWindowGeneration());
    this.lastEvent = null;
  }

  reset(reason = 'window-changed'): void {
    this.stopActiveMove(reason); this.activeMovementId = null;
    this.releaseTransport(); this.lastEvent = null; this.controller.cancel(reason);
  }

  dispose(): void {
    this.stopActiveMove('quit'); this.activeMovementId = null;
    this.releaseTransport(); this.lastEvent = null; this.controller.cancel('quit');
  }

  private startApproachMovement(
    decision: ApproachDecision, bounds: Rect, ctx: PetSpatialContext,
    petSize: { width: number; height: number },
  ): boolean {
    const movementId = decision.movementId as string;
    const plan = decision.plan;
    const anchor = plan && plan.status === 'reachable' ? plan.anchor : null;
    const anchorTopLeft = approachAnchorTopLeft(plan, petSize);
    if (!anchor || !anchorTopLeft || anchor.displayId !== ctx.displayId ||
        anchor.geometryVersion !== ctx.geometryVersion) {
      this.stopActiveMove('invalid-anchor');
      this.emit(this.controller.cancel('invalid-anchor'));
      return false;
    }
    const position = windowPosition(bounds, ctx);
    let arriveNow = positionMatchesAnchor(position, anchor);
    if (!arriveNow) {
      this.controlMove = true;
      let started = false;
      try {
        started = this.deps.startMove({
          movementId,
          pathDip: [{ x: bounds.x, y: bounds.y }, anchorTopLeft],
          allowedDisplayId: ctx.displayId,
        });
      } finally {
        this.controlMove = false;
      }
      if (!started) {
        arriveNow = positionMatchesAnchor(position, anchor);
        if (!arriveNow) {
          this.emit(this.controller.cancel('movement-rejected'));
          return false;
        }
      }
    }
    this.activeMovementId = movementId;
    this.emit(decision);
    this.attachTransport();
    if (arriveNow) this.handleArrival(movementId, position);
    return true;
  }

  private attachTransport(): void {
    this.releaseTransport();
    const expiresAt = this.controller.snapshot().target?.expiresAt;
    const setter = this.deps.setTimeout ?? setTimeout;
    if (typeof expiresAt === 'number' && Number.isFinite(expiresAt)) {
      const delay = Math.max(1, Math.ceil(expiresAt - this.now()));
      this.expiryTimer = setter(() => {
        this.expiryTimer = null;
        if (!this.isActive()) return;
        this.stopActiveMove('target-expired');
        this.releaseTransport();
        this.emit(this.controller.cancel('target-expired'));
      }, delay);
    }
    this.detachSignals = this.deps.subscribeSignals(() => this.checkPauseSignals());
    this.deps.refreshSignals?.();
  }

  private releaseTransport(): void {
    if (this.expiryTimer !== null) {
      const clearer = this.deps.clearTimeout ?? clearTimeout;
      clearer(this.expiryTimer);
      this.expiryTimer = null;
    }
    const detach = this.detachSignals;
    this.detachSignals = null;
    if (detach) { try { detach(); } catch { /* 订阅释放失败不影响停止 */ } }
  }

  private stopActiveMove(reason: string): void {
    if (!this.activeMovementId) return;
    this.activeMovementId = null;
    this.controlMove = true;
    try { this.deps.stopMove(reason); } finally { this.controlMove = false; }
  }

  private abortSession(reason: string, pauseReason: ApproachPauseReason | null = null): void {
    this.releaseTransport();
    const decision = pauseReason ? this.controller.pause(pauseReason) : this.controller.cancel(reason);
    this.emit(decision);
  }

  private takeover(reason: string): void {
    this.releaseTransport();
    this.emit(this.controller.onUserTakeover());
    this.deps.log?.(`user-takeover reason=${reason}`);
  }

  private emit(decision: ApproachDecision | null): void {
    const ctx = this.deps.getSpatialContext();
    if (!ctx || ctx.windowGeneration !== this.deps.getWindowGeneration()) return;
    const event = buildPetApproachEvent({
      ctx, generation: ++this.generation, origin: this.origin, decision,
      snapshot: this.controller.snapshot(), candidates: this.candidates,
    });
    this.lastEvent = event;
    this.deps.sendEvent(event);
  }

  private isActive(): boolean {
    return this.controller.snapshot().sessionId !== null;
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }
}
