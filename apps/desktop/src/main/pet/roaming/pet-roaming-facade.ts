/**
 * ARC-07 阶段 1：从 pet-manager.ts 抽出的移动/漫游门面。
 *
 * 统一持有并装配：拖拽/抛掷/坐立/转场/漫游控制器（createPetMotionControllers）、
 * 仲裁者、漫游主管与暂停信号源、锚点暂停守卫、漫游动作/锚点状态发射器。
 * PetManager 保留窗口生命周期、IPC 身份、表演指令/approach/在场与状态查询；
 * 通过 host 回调注入窗口、游标、尺寸与本地停止语义，行为与原私有方法一致。
 */
import {
  PET_ROAMING_MOTION_CHANNEL,
  PET_WINDOW_ANCHOR_STATE_CHANNEL,
  type PetRoamingMotionEvent,
  type PetRoamingSignalSnapshot,
  type PetWindowAnchorStateEvent,
} from '@wbfm/shared/pet';
import type { PetRoamingFacadeHost, PetWindowLike } from '../pet-types';
import type { PetDragController } from '../pet-drag-controller';
import type { PetThrowController } from '../pet-throw-controller';
import type { PetSitController } from '../../pet-sit/pet-sit-controller';
import type { WindowEdgeTransitionDriver } from '../../pet-sit/window-anchor';
import { createPetMotionControllers } from '../motion/pet-motion';
import {
  ROAM_TURN_DELAY_MS,
  type PetRoamingController,
  type RoamSnapshot,
  type RoamStartOptions,
} from '../motion/pet-roaming';
import {
  ROAMING_PRODUCT_DWELL_MS, ROAMING_PRODUCT_MAX_TURNS,
  ROAMING_PRODUCT_SPAN_DIP, ROAMING_PRODUCT_SPEED_DIP_PER_S,
} from '../motion/pet-roaming-path';
import type {
  MotionStopReason, PetMotionArbiterSnapshot, PetMotionWindow, PetWindowMotionArbiter,
} from '../motion/pet-window-motion-arbiter';
import { PetRoamingMotionEmitter } from '../motion/pet-roaming-motion-emitter';
import { WindowAnchorStateEmitter } from '../anchor/window-anchor-state-emitter';
import { PetAnchorPauseGuard } from '../anchor/anchor-pause-guard';
import { PetRoamingSupervisor } from './pet-roaming-supervisor';
import {
  createPetRoamingSignalSource,
  type PetRoamingExternalSignal,
  type PetRoamingSignalSource,
} from './pet-roaming-signals';
import type { PetRoamingSupervisorSnapshot } from './pet-roaming-contracts';
import { anchorReasonForMotionStop } from '../lifecycle/pet-lifecycle-helpers';

/** 桌宠移动/漫游门面（阶段 1 外提；公共方法与 PetManager 原方法同名同义）。 */
export class PetRoamingFacade {
  readonly drag: PetDragController;
  readonly thrower: PetThrowController;
  readonly sit: PetSitController;
  private readonly roam: PetRoamingController;
  private readonly transition: WindowEdgeTransitionDriver;
  private readonly arbiter: PetWindowMotionArbiter;
  private readonly roamMotion: PetRoamingMotionEmitter;
  private readonly anchorState: WindowAnchorStateEmitter;
  private readonly roamSupervisor: PetRoamingSupervisor;
  private readonly roamSignals: PetRoamingSignalSource;
  private anchorPause: PetAnchorPauseGuard | null = null;

  constructor(private readonly host: PetRoamingFacadeHost) {
    const { deps } = host;
    this.roamMotion = new PetRoamingMotionEmitter({
      send: (event) => this.sendRoamMotionEvent(event),
      now: deps.now,
    });
    this.anchorState = new WindowAnchorStateEmitter({
      send: (event) => this.sendWindowAnchorState(event),
      now: deps.now,
    });
    const motion = createPetMotionControllers({
      deps,
      getCursor: host.getCursor,
      persist: host.persist,
      forceInteractive: host.forceInteractive,
      getFixedSize: host.getFixedSize,
      getContentInsets: host.getContentInsets,
      roamTurnDelayMs: ROAM_TURN_DELAY_MS,
      onAnchorStateChange: (snapshot) => {
        this.anchorState.emitSnapshot(snapshot);
        this.anchorPause?.syncWatch(snapshot.status);
      },
      shouldPauseAnchor: () => this.anchorPause?.readPaused() ?? true,
      onTransitionState: (event) => { this.anchorState.emitTransition(event); },
      fadeWindow: (win, opacity) => {
        try { (win as unknown as { setOpacity?: (value: number) => void }).setOpacity?.(opacity); } catch { /* 忽略淡出失败 */ }
      },
      onRoamStep: () => this.emitRoamMotion('walk'),
      onRoamTurn: () => this.emitRoamMotion('turn'),
      onRoamStateChange: (snapshot) => this.handleRoamStateChange(snapshot),
    });
    this.drag = motion.drag;
    this.thrower = motion.thrower;
    this.sit = motion.sit;
    this.roam = motion.roam;
    this.transition = motion.transition;
    this.arbiter = motion.arbiter;
    this.roamSignals = deps.roamingSignals ?? createPetRoamingSignalSource();
    this.anchorPause = new PetAnchorPauseGuard({ signals: this.roamSignals, sit: this.sit });
    this.roamSupervisor = new PetRoamingSupervisor({
      host: {
        isOpen: () => host.isOpen(),
        getRoamState: () => this.roam.snapshot().state,
        getRoamStopReason: () => this.roam.snapshot().stopReason,
        canStartRoam: () => host.canStartRoam(),
        isApproachMovementActive: () => host.isApproachMovementActive(),
        startRoam: () => this.startRoam({
          speedDip: ROAMING_PRODUCT_SPEED_DIP_PER_S, spanDip: ROAMING_PRODUCT_SPAN_DIP,
          dwellMs: ROAMING_PRODUCT_DWELL_MS, maxTurns: ROAMING_PRODUCT_MAX_TURNS,
        }),
        pauseRoam: (reason) => this.pauseRoam(reason),
        resumeRoam: () => this.resumeRoam(),
        stopRoam: (reason) => this.stopRoam(reason),
        returnRoamHome: () => this.returnRoamHome(),
        cancelDirective: () => host.cancelDirectiveForRoam(),
      },
      signals: this.roamSignals,
      now: deps.now,
      setTimeout: deps.setTimeout,
      clearTimeout: deps.clearTimeout,
      log: (message) => process.stdout.write(`[pet-roam-gate] ${message}\n`),
    });
  }

  /** 漫游状态变化：转发 approach → 发动作事件 → stopped/idle 后让主管重新排队。 */
  private handleRoamStateChange(snapshot: RoamSnapshot): void {
    this.host.onRoamStateChange(snapshot);
    if (snapshot.state === 'paused') this.emitRoamMotion('stop', snapshot, true);
    else if (snapshot.state === 'moving' || snapshot.state === 'dwelling' || snapshot.state === 'returning') {
      this.emitRoamMotion(snapshot.state === 'moving' ? 'start' : snapshot.state === 'returning' ? 'turn' : 'walk', snapshot);
    } else if (snapshot.state === 'stopped' || snapshot.state === 'idle') {
      this.emitRoamMotion(snapshot.state === 'idle' ? 'idle' : 'stop', snapshot);
    }
    // 被拖拽/抛掷/菜单等抢占停止后通知主管重新排队（避免只走一轮）；moving/dwelling 不触发
    if (snapshot.state === 'stopped' || snapshot.state === 'idle') {
      queueMicrotask(() => this.roamSupervisor.sync('roam-state'));
    }
  }

  startRoam(options: RoamStartOptions = {}): boolean {
    const win = this.host.getWindow();
    if (!win || win.isDestroyed()) return false;
    // v7.13：严格按 current-display 在当前显示器内漫步，不再自动扩成跨屏通道
    return this.roam.start(win, options);
  }

  stopRoam(reason = 'stopped'): void { this.roam.stop(reason); }

  pauseRoam(reason = 'paused'): boolean { const paused = this.roam.pause(reason); if (paused) this.arbiter.pause(reason); return paused; }
  resumeRoam(): boolean { const resumed = this.roam.resume(); if (resumed) this.arbiter.resume(); return resumed; }

  returnRoamHome(): boolean { return this.roam.returnHome(); }
  getRoamSnapshot(): RoamSnapshot { return this.roam.snapshot(); }
  getMotionSnapshot(): PetMotionArbiterSnapshot { return this.arbiter.snapshot(); }

  reportRoamingConfig(raw: unknown): void { this.roamSupervisor.reportConfig(raw); }
  requestRoamingNow(): boolean { return this.roamSupervisor.requestStartNow(); }
  reportRoamingReady(ready: boolean): void { this.roamSupervisor.setRendererReady(ready); }
  reportRoamingBlocked(blocked: boolean): void { this.roamSupervisor.setRendererBlocked(blocked); }
  holdRoaming(durationMs: number): void { this.roamSupervisor.setInteractionHold(durationMs); }
  isRoamingAvailable(): boolean { return this.roamSupervisor.isAvailable(); }
  isRoamingPaused(): boolean { return this.roamSupervisor.isPaused(); }
  canReturnRoamHome(): boolean { return this.roamSupervisor.canReturnHome(); }
  toggleRoamingPause(): boolean { return this.roamSupervisor.toggleRoamPause(); }
  /** 托盘/设置“停止并回到默认位置”：安全归位并保持暂停 */
  returnRoamHomeByUser(): boolean { return this.roamSupervisor.returnHome(); }
  setRoamingExternalSignal(name: PetRoamingExternalSignal, active: boolean): void {
    this.roamSupervisor.setExternalSignal(name, active);
    this.anchorPause?.syncState();
  }
  getRoamingSnapshot(): PetRoamingSupervisorSnapshot { return this.roamSupervisor.getSnapshot(); }

  readSignals(): PetRoamingSignalSnapshot { return this.roamSignals.read(); }
  subscribeSignals(listener: () => void): () => void { return this.roamSignals.subscribe(listener); }
  refreshSignals(): void { this.roamSignals.refresh(); }

  /** 全局急停的移动部分（PetManager 已先记本地 stop epoch；表演取消由主管触发）。 */
  emergencyStop(): void {
    this.transition.stop('stopped');
    this.drag.end(null);
    this.thrower.stop();
    this.sit.stop();
    // 漫游留给 supervisor 以 emergency 原因停止；其他未知来源（如未来 task 移动）一并停掉
    if (this.arbiter.activeRequest()?.source !== 'roam') this.arbiter.stopAll('stopped');
    this.roamSupervisor.emergencyStop();
  }

  /** 点击/菜单/私聊等用户接管：先显式停转场保留 user-takeover 原因，再停其余移动源。 */
  stopAllForUserTakeover(roamReason: string): void {
    this.transition.stop('user-takeover');
    this.arbiter.stopAll('stopped');
    this.drag.end(null);
    this.thrower.stop();
    this.sit.stop();
    this.roam.stop(roamReason);
  }

  stopForLifecycle(reason: MotionStopReason): void {
    this.transition.stop(anchorReasonForMotionStop(reason));
    this.arbiter.stopAll(reason);
    this.drag.end(null);
    this.thrower.stop();
    this.sit.stop();
    this.roam.stop(reason);
  }

  /** 新窗口代际：重置发射器，让仲裁者/转场/坐立按新窗口就位（approach 由 PetManager 先重置）。 */
  attachWindow(win: PetWindowLike, generation: number): void {
    this.roamMotion.reset();
    this.arbiter.setWindow(win as unknown as PetMotionWindow, generation);
    this.transition.stop('window-generation-change');
    this.sit.stop();
    this.anchorState.reset();
  }

  onWindowAttached(): void { this.roamSupervisor.onWindowAttached(); }
  onWindowClosed(): void { this.roamSupervisor.onWindowClosed(); }

  releaseAnchorPause(): void {
    this.anchorPause?.releaseWatch();
    this.anchorPause?.releasePower();
  }

  detachWindow(generation: number): void { this.arbiter.setWindow(null, generation); }

  dispose(): void {
    this.releaseAnchorPause();
    this.roamSupervisor.dispose();
  }

  beginDrag(): void { this.drag.begin(this.host.getWindow()); }
  dragTo(): void { this.drag.dragTo(this.host.getWindow()); }
  endDrag(): void { this.drag.end(this.host.getWindow()); }

  private emitRoamMotion(
    kind: 'idle' | 'start' | 'walk' | 'turn' | 'stop', snapshot?: RoamSnapshot, paused = false,
  ): void {
    const win = this.host.getWindow();
    if (!win || win.isDestroyed()) return;
    const snap = snapshot ?? this.roam.snapshot();
    this.roamMotion.emit(kind, snap, win.getBounds(), this.host.getWindowGeneration(), paused);
  }

  private sendRoamMotionEvent(event: PetRoamingMotionEvent): void {
    const win = this.host.getWindow();
    if (!win || win.isDestroyed()) return;
    win.webContents.send(PET_ROAMING_MOTION_CHANNEL, event);
  }

  /** v7.11 Task 3：仅向当前窗口代际的桌宠窗发送锚点/转场状态（只读白名单事件，无标题/正文/路径）。 */
  sendWindowAnchorState(event: PetWindowAnchorStateEvent): void {
    const win = this.host.getWindow();
    if (!win || win.isDestroyed()) return;
    if (event.petWindowGeneration !== this.host.getWindowGeneration()) return;
    win.webContents.send(PET_WINDOW_ANCHOR_STATE_CHANNEL, event);
  }
}
