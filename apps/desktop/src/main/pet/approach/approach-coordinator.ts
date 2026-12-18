/**
 * v7.9 Task 5/6：主进程 approach 会话编排（生产入口 → 只读复核 → 真实移动 → 到达/暂停/取消）。
 * 移动只经注入的 startMove（生产为 PetRoamingController 单程 pathDip → PetWindowMotionArbiter 唯一写窗）；
 * 不直接调用窗口写方法，不调用桌面输入/激活路由。到达前可注入只读 reobserveTarget，失败按既有取消语义停止。
 */
import {
  ApproachController, type ApproachDecision, type ApproachPauseReason, type ApproachWindowPosition,
} from '@wbfm/shared/schemas';
import type { PetApproachCandidate, PetApproachEvent, PetApproachOrigin, PetSpatialContext } from '@wbfm/shared/pet';
import type { RoamSnapshot } from '../motion/pet-roaming';
import type { Rect } from '../pet-state';
import { buildPetApproachEvent, readApproachPauseReason, type ApproachRequestInput } from './approach-context';
import type { ApproachCoordinatorDeps } from './approach-contracts';
import { ApproachMovementDriver } from './approach-movement-driver';
import { arrivalPositionFromRoam, type ApproachMovePlan } from './approach-movement-plan';
import { prepareApproachRequest } from './approach-request-plan';
import type { ApproachReobserveFn } from './approach-reobserve';
import { ApproachReobserveRunner } from './approach-reobserve-runner';
import { ApproachTransport, classifyApproachRoamSnapshot } from './approach-state';

export type { ApproachCoordinatorDeps, ApproachMoveStart } from './approach-contracts';
export type { ApproachReobserveFn, ApproachReobserveRequest, ApproachTargetObservation } from './approach-reobserve';

export class ApproachCoordinator {
  private readonly controller = new ApproachController();
  private readonly transport: ApproachTransport;
  private readonly reobserver: ApproachReobserveRunner;
  private readonly movement: ApproachMovementDriver;
  private sequence = 0;
  private generation = 0;
  private origin: PetApproachOrigin = 'user-request';
  private candidates: PetApproachCandidate[] = [];
  private lastEvent: PetApproachEvent | null = null;

  constructor(private readonly deps: ApproachCoordinatorDeps) {
    this.transport = new ApproachTransport({
      now: () => this.now(), setTimeout: deps.setTimeout, clearTimeout: deps.clearTimeout,
      subscribeSignals: deps.subscribeSignals, refreshSignals: deps.refreshSignals,
    });
    this.reobserver = new ApproachReobserveRunner({
      getSpatialContext: () => this.deps.getSpatialContext(),
      getDisplayGeometry: () => this.deps.getDisplayGeometry?.() ?? null,
      getWindowGeneration: () => this.deps.getWindowGeneration(),
      snapshot: () => this.controller.snapshot(), now: () => this.now(), log: deps.log,
    }, deps.reobserveTarget ?? null);
    this.movement = new ApproachMovementDriver({
      startMove: (move) => this.deps.startMove(move), stopMove: (reason) => this.deps.stopMove(reason),
    });
  }

  /** 动态注入/撤销只读复核（生产由 control-bootstrap 接线；null 恢复旧行为）。 */
  setReobserveTarget(reobserve: ApproachReobserveFn | null): void { this.reobserver.setTarget(reobserve); }

  /** 当前窗口绑定的最近事件（仅当前 windowGeneration；供 pet 查询通道）。 */
  currentEvent(): PetApproachEvent | null {
    const event = this.lastEvent;
    const win = this.deps.getWindow();
    if (!event || !win || win.isDestroyed()) return null;
    if (event.windowGeneration !== this.deps.getWindowGeneration()) return null;
    return structuredClone(event);
  }

  requestApproach(request: ApproachRequestInput): boolean { const now = this.now();
    const ctx = this.deps.getSpatialContext(); const win = this.deps.getWindow();
    if (!ctx || !win || win.isDestroyed()) return false;
    const bounds = win.getBounds();
    const workArea = this.deps.getWorkArea(bounds);
    if (!workArea || !(workArea.width > 0 && workArea.height > 0)) return false;
    const petSize = this.deps.getPetSize();
    if (!(petSize.width > 0 && petSize.height > 0)) return false;
    this.movement.stop('replaced'); this.reobserver.invalidate(); this.releaseTransport();
    this.candidates = [];
    const sequence = this.sequence + 1;
    const prepared = prepareApproachRequest({
      request, ctx, workArea, petSize, sequence, now,
      displayGeometry: this.deps.getDisplayGeometry?.() ?? null,
    });
    if (!prepared) return false;
    this.sequence = sequence; this.origin = prepared.origin;
    const decision = this.controller.begin(prepared.begin);
    if (!decision.accepted) { this.emit(decision); return false; }
    this.candidates = prepared.candidates;
    const blocked = readApproachPauseReason(this.deps.getSignals(), this.deps.isPrivacyActive());
    if (blocked) { this.emit(this.controller.pause(blocked)); return false; }
    if (decision.outcome === 'approach' && decision.phase === 'approaching' && decision.movementId) {
      return this.startApproachMovement(decision, bounds, ctx, petSize);
    }
    this.emit(decision); this.attachTransport();
    return true;
  }

  clear(reason = 'cleared'): void {
    this.reobserver.invalidate(); this.movement.stop(reason); this.releaseTransport();
    this.emit(this.controller.cancel(reason));
  }

  pause(reason: ApproachPauseReason): ApproachDecision {
    this.reobserver.invalidate(); this.movement.stop('approach-paused'); this.releaseTransport();
    const decision = this.controller.pause(reason);
    this.emit(decision); return decision;
  }

  cancel(reason = 'cancelled'): ApproachDecision {
    this.reobserver.invalidate(); this.movement.stop(reason); this.releaseTransport();
    const decision = this.controller.cancel(reason);
    this.emit(decision); return decision;
  }

  /** 隐私模式或外部信号变化后由 manager 主动触发（信号源仅在会话期订阅）。 */
  checkPauseSignals(): void {
    if (!this.isActive()) return;
    const reason = readApproachPauseReason(this.deps.getSignals(), this.deps.isPrivacyActive());
    if (reason) this.pause(reason);
  }

  /** 主进程漫游状态回调：到达转确认指示；拖拽接管/抢占/归位/关窗中断结束会话。 */
  handleRoamState(snapshot: RoamSnapshot): void {
    if (this.movement.controlling) return;
    const active = this.movement.active;
    if (!active && !this.reobserver.hasPending()) return;
    const action = classifyApproachRoamSnapshot(snapshot);
    if (action.kind === 'none') return;
    if (action.kind === 'arrived') {
      if (!active) return;
      this.movement.setActive(null);
      const ctx = this.deps.getSpatialContext(); const size = this.deps.getPetSize();
      if (!ctx) { this.abortSession('window-unavailable'); return; }
      this.handleArrival(active, arrivalPositionFromRoam(snapshot, ctx, size));
      return;
    }
    this.movement.setActive(null);
    if (action.kind === 'takeover') this.takeover(action.reason);
    else if (action.kind === 'return-home') this.abortSession('return-home');
    else this.abortSession(action.reason, action.pauseReason);
  }

  /** 到达回调：旧 movement/旧回调由 ApproachController 拒绝；注入只读 reobserve 时复核通过才进入指示。 */
  handleArrival(movementId: string, position: ApproachWindowPosition): ApproachDecision {
    const now = this.now();
    const windowGeneration = this.deps.getWindowGeneration();
    const arrival = this.controller.onArrival({ movementId, windowGeneration, position }, now);
    if (!arrival.accepted) return arrival;
    this.movement.setActive(null);
    if (arrival.outcome === 'arrived') {
      if (this.reobserver.isEnabled()) {
        this.reobserver.start('pre-arrival', () =>
          this.confirmVerifiedArrival(movementId, position, windowGeneration), (reason) => this.cancelFromReobserve(reason));
        return arrival;
      }
      return this.confirmVerifiedArrival(movementId, position, windowGeneration, now);
    }
    if (arrival.phase === 'stopped') this.releaseTransport();
    this.emit(arrival); return arrival;
  }

  onWindowClosed(): void {
    this.reobserver.invalidate(); this.movement.setActive(null); this.releaseTransport();
    this.controller.onWindowClosed(this.deps.getWindowGeneration()); this.lastEvent = null;
  }

  reset(reason = 'window-changed'): void {
    this.reobserver.invalidate(); this.movement.stop(reason); this.releaseTransport();
    this.lastEvent = null; this.controller.cancel(reason);
  }

  dispose(): void {
    this.reobserver.invalidate(); this.movement.stop('quit'); this.releaseTransport();
    this.lastEvent = null; this.controller.cancel('quit');
  }

  private confirmVerifiedArrival(
    movementId: string, position: ApproachWindowPosition, windowGeneration: number, now = this.now(),
  ): ApproachDecision {
    const confirmed = this.controller.confirmArrival(position, { now, correlation: { movementId, windowGeneration } });
    if (confirmed.phase === 'stopped') this.releaseTransport();
    this.emit(confirmed); return confirmed;
  }

  private startApproachMovement(decision: ApproachDecision, bounds: Rect, ctx: PetSpatialContext,
    petSize: { width: number; height: number }): boolean {
    const plan = this.movement.plan(decision, bounds, ctx, petSize);
    if (!plan) {
      this.movement.stop('invalid-anchor'); this.emit(this.controller.cancel('invalid-anchor'));
      return false;
    }
    if (plan.arriveNow || this.reobserver.isEnabled()) {
      this.emit(decision); this.attachTransport();
      if (plan.arriveNow) { this.handleArrival(plan.movementId, plan.position); return true; }
      this.reobserver.start('pre-move', () => {
        if (!this.startVerifiedMovement(plan, decision, false)) this.releaseTransport();
      }, (reason) => this.cancelFromReobserve(reason));
      return true;
    }
    return this.startVerifiedMovement(plan, decision, true);
  }

  private startVerifiedMovement(plan: ApproachMovePlan, decision: ApproachDecision, emit: boolean): boolean {
    const move = this.movement.start(plan);
    if (!move.ok) {
      this.reobserver.invalidate(); this.emit(this.controller.cancel('movement-rejected'));
      return false;
    }
    if (emit) { this.emit(decision); this.attachTransport(); }
    if (move.arriveNow) this.handleArrival(plan.movementId, plan.position);
    return true;
  }

  private cancelFromReobserve(reason: string): void {
    this.reobserver.invalidate(); this.movement.stop(reason); this.releaseTransport();
    this.deps.log?.(`approach-reobserve-rejected reason=${reason}`);
    this.emit(this.controller.cancel(reason));
  }

  private attachTransport(): void {
    const expiresAt = this.controller.snapshot().target?.expiresAt;
    this.transport.attach(expiresAt, () => {
      if (!this.isActive()) return;
      this.reobserver.invalidate(); this.movement.stop('target-expired'); this.releaseTransport();
      this.emit(this.controller.cancel('target-expired'));
    }, () => this.checkPauseSignals());
  }

  private releaseTransport(): void { this.transport.release(); }

  private abortSession(reason: string, pauseReason: ApproachPauseReason | null = null): void {
    this.reobserver.invalidate(); this.releaseTransport();
    const decision = pauseReason ? this.controller.pause(pauseReason) : this.controller.cancel(reason);
    this.emit(decision);
  }

  private takeover(reason: string): void {
    this.reobserver.invalidate(); this.releaseTransport();
    this.emit(this.controller.onUserTakeover()); this.deps.log?.(`user-takeover reason=${reason}`);
  }

  private emit(decision: ApproachDecision | null): void {
    const ctx = this.deps.getSpatialContext();
    if (!ctx || ctx.windowGeneration !== this.deps.getWindowGeneration()) return;
    const event = buildPetApproachEvent({
      ctx, generation: ++this.generation, origin: this.origin, decision,
      snapshot: this.controller.snapshot(), candidates: this.candidates,
    });
    this.lastEvent = event; this.deps.sendEvent(event);
  }

  private isActive(): boolean { return this.controller.snapshot().sessionId !== null; }
  private now(): number { return this.deps.now?.() ?? Date.now(); }
}
