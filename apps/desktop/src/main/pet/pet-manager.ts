/**
 * 桌宠窗管理器：单窗生命周期、原位换窗与关窗语义。
 * 拖拽/抛掷/坐立/漫游/锚点已外迁至 PetRoamingFacade（ARC-07 阶段 1）；
 * 悬停轮询、菜单、IPC、表演指令与 approach 仍由本类编排。
 */
import { screen } from 'electron';
import {
  normalizeAvatarModelId,
  PET_APPROACH_EVENT_CHANNEL,
  parsePetApproachControlRequest,
  PET_ATTENTION_TARGET_CHANNEL,
  PET_DIRECTIVE_CANCEL_CHANNEL,
  PET_DIRECTIVE_REQUEST_CHANNEL,
  PET_QUICK_ACTIONS,
  sanitizePetEvent,
  type PetApproachEvent,
  type PetChatPromptKey,
  type PetCloseReason,
  type PetPerformanceEvent,
  type PetQuickAction,
} from '@wbfm/shared/pet';
import {
  petApproachInputSchema,
  type PetPerformanceReceipt,
  type PetStatusResponse,
} from '@wbfm/shared/schemas';
import { PetClickThroughController } from './pet-penetration';
import { loadPetState, savePetState, type PetState } from './pet-state';
import { createPetWindow, type CursorPoint } from './pet-window';
import { readPetSpatialContext } from './spatial/context';
import { ExternalAttentionRelay } from './spatial/external-target';
import { PetHoverPoller } from './pet-hover-poller';
import { PetCompanionSettingsStore, showDefaultPetContextMenu } from './pet-menu';
import { registerPetIpc, type IpcMainLike } from './pet-ipc';
import type { PetManagerDeps, PetWindowLike } from './pet-types';
import {
  PERFORMANCE_CHANNEL,
  DEFAULT_MODEL,
  MODEL_CHANGED_CHANNEL,
  QUICK_ACTION_CHANNEL,
} from './pet-constants';
import { PetRuntime } from './presence';
import { markPetFirstRunClosedByUser } from './presence';
import { requestPetChat } from './chat';
import { PetModelSwitcher } from './switch/pet-model-switch';
import { PetDirectiveRelay } from './directive/pet-directive';
import type { RoamSnapshot, RoamStartOptions } from './motion/pet-roaming';
import { PetContentRectTracker } from './lifecycle/pet-content-rect';
import type { MotionStopReason, PetMotionArbiterSnapshot } from './motion/pet-window-motion-arbiter';
import { PetRoamingFacade } from './roaming/pet-roaming-facade';
import type { PetRoamingSupervisorSnapshot } from './roaming/pet-roaming-contracts';
import type { PetRoamingExternalSignal } from './roaming/pet-roaming-signals';
import { readWorkArea } from '../pet-sit/display-info';
import { ApproachCoordinator } from './approach/approach-coordinator';
import { windowPosition } from './approach/approach-context';
import {
  createApproachOverlayBridge, type ApproachOverlayBridge,
} from './overlay/approach-overlay-bridge';
import {
  ApproachExternalSignalsController, createApproachExternalSignalSender,
  createRectPointHitTest,
} from './approach/external-signals';
import type { ApproachReobserveFn } from './approach/approach-reobserve';
import {
  broadcastPetOpen, focusMainWindow, logPetRendererGone, persistPetBounds, rememberPetModel,
} from './lifecycle/pet-lifecycle-helpers';

export class PetManager {
  private win: PetWindowLike | null = null;
  private readonly closing = new WeakMap<PetWindowLike, Promise<void>>();
  private controller: PetClickThroughController | null = null;
  private state: PetState;
  private quitting = false;
  /** 窗口关闭原因：render-process-gone 标记 crash，用户隐藏/菜单关闭标记 user */
  private pendingCloseReason: PetCloseReason | null = null;
  /** 当前桌宠展示的模型（归一后） */
  private currentModelId = DEFAULT_MODEL;
  /** v5.7：外部 MCP 关闭时不抢主窗焦点（一次性标记） */
  private suppressFocusOnce = false;
  /** 真机修复：可见 VRM 内容框（归一化，相对窗口视口）；漫游边缘按可见身体判定 */
  private readonly contentRect = new PetContentRectTracker();
  private readonly hoverPoller: PetHoverPoller;
  /** ARC-07 阶段 1：移动/漫游/锚点门面（拖拽/抛掷/坐立/转场/漫游控制器、主管、暂停信号与锚点暂停守卫） */
  private readonly roaming: PetRoamingFacade;
  /** v7.9 Task 5：接近会话（真实移动走门面的 roam/arbiter；仅持有状态与生命周期） */
  private approach: ApproachCoordinator | null = null;
  /** v7.9 Task 6：全屏桌面目标框旁路（只消费事件，不改 coordinator/渲染层载荷） */
  private readonly approachOverlay: ApproachOverlayBridge;
  /** v7.9 Task 6：外部只读信号监控（会话绑定；无 active 会话不装钩子/轮询） */
  private readonly approachExternalSignals: ApproachExternalSignalsController;
  /** v3.0 P4：同窗口换模型协调（回执等待 / 超时回退 / 连续切换作废） */
  private readonly modelSwitch: PetModelSwitcher;
  /** 右键菜单勾选态：由桌宠窗上报 */
  private readonly companion = new PetCompanionSettingsStore();
  /** v5.6：在场/隐私/舒适运行时（presence 默认关闭，由渲染层上报后启动） */
  private readonly runtime: PetRuntime;
  /** v6.3 M1：表演指令中继（请求-响应 + 超时） */
  private readonly directives: PetDirectiveRelay;
  private directiveReady = false;
  private currentRig: 'vrm0' | 'vrm1' | 'live2d' | null = null;
  /** 热切换期间允许目标模型先上报；旧模型迟到消息仍拒绝。 */
  private pendingModelId: string | null = null;
  private modelSwapGeneration = 0;
  private windowGeneration = 0;
  /** v7.7 Task 5：主进程外部注意力目标（绑定当前窗口/几何代际） */
  private readonly externalAttention = new ExternalAttentionRelay();
  private unsubscribeDisplayGeometry: (() => void) | null = null;
  /** v6.4 M1：私聊独立窗打开器（由 index.ts 注入；缺省保持 v6.3 主窗路径） */
  private chatWindowOpener: ((key: PetChatPromptKey) => Promise<boolean>) | null = null;
  /** v6.4 M2：语音出口判定（中继/表演指令只接受 owner） */
  private voiceOwnerGuard: ((sender: unknown) => boolean) | null = null;
  /** v7.71 U6-1：stage↔pet 窗口互斥；开桌宠前先关舞台且不触发自动恢复 */
  private stageGuard: { isActive(): boolean; closeForPet(): Promise<void> | void } | null = null;
  private displayGeometryReader: (() => import('@wbfm/shared/schemas').DisplayGeometrySnapshot) | null = null;

  setDisplayGeometryReader(reader: (() => import('@wbfm/shared/schemas').DisplayGeometrySnapshot) | null): void {
    this.displayGeometryReader = reader;
  }

  /** v7.7：显示几何变化时清理已绑定的外部目标；重复注入先释放旧订阅。 */
  setDisplayGeometrySubscriber(subscribe: ((listener: () => void) => () => void) | null): void {
    this.unsubscribeDisplayGeometry?.();
    this.unsubscribeDisplayGeometry = subscribe
      ? subscribe(() => this.handleDisplayGeometryChanged())
      : null;
  }

  private readDisplayGeometry(): import('@wbfm/shared/schemas').DisplayGeometrySnapshot | null {
    try {
      return this.displayGeometryReader?.() ?? null;
    } catch {
      return null;
    }
  }

  constructor(private readonly deps: PetManagerDeps) {
    this.displayGeometryReader = deps.getDisplayGeometry ?? null;
    this.state = loadPetState(deps.userDataDir);
    this.currentModelId = normalizeAvatarModelId(this.state.modelId);
    this.hoverPoller = new PetHoverPoller({
      getCursor: () => this.readCursor(),
      setInterval: deps.setInterval, clearInterval: deps.clearInterval,
      // 取消穿透（clickThrough=false）后轮询不得再翻回
      onHover: (h) => { if (this.state.clickThrough) this.controller?.update(h); },
      onForceInteractive: () => this.controller?.force(false),
    });
    this.modelSwitch = new PetModelSwitcher(deps);
    this.runtime = new PetRuntime({
      userDataDir: deps.userDataDir,
      getWindow: () => this.win,
      getMainWindow: () => deps.getMainWindow(),
      isOpen: () => this.isOpen(),
      getCursor: () => this.readCursor(),
      getIdleSeconds: deps.getIdleSeconds,
      isLocked: deps.isLocked,
      now: deps.now,
      setInterval: deps.setInterval,
      clearInterval: deps.clearInterval,
      getWorkArea: deps.getWorkArea,
    });
    this.roaming = new PetRoamingFacade({
      deps,
      getWindow: () => this.win,
      getWindowGeneration: () => this.windowGeneration,
      isOpen: () => this.isOpen(),
      getCursor: () => this.readCursor(),
      persist: (win) => void (this.state = persistPetBounds(this.deps.userDataDir, this.state, win)),
      forceInteractive: () => this.controller?.force(false),
      getFixedSize: () => this.runtime.windowSize(),
      getContentInsets: () => this.contentRect.insets(this.runtime.windowSize()),
      onRoamStateChange: (snapshot) => this.approach?.handleRoamState(snapshot),
      cancelDirectiveForRoam: () => {
        this.cancelDirective();
        this.directives.cancel();
      },
      canStartRoam: () => {
        const phase = this.approach?.currentEvent()?.snapshot.phase;
        return phase === undefined || phase === 'idle' || phase === 'stopped';
      },
      isApproachMovementActive: () => this.approach?.currentEvent()?.snapshot.phase === 'approaching',
    });
    this.directives = new PetDirectiveRelay({
      ready: () => this.directiveReady,
      send: (request) => {
        const win = this.win;
        if (!win || win.isDestroyed()) return false;
        win.webContents.send(PET_DIRECTIVE_REQUEST_CHANNEL, request);
        return true;
      },
      sendCancel: (requestId) => {
        const win = this.win;
        if (!win || win.isDestroyed()) return;
        win.webContents.send(PET_DIRECTIVE_CANCEL_CHANNEL, requestId);
      },
    });
    this.approachOverlay = createApproachOverlayBridge({
      ...(deps.targetHighlightOverlay ? { overlay: deps.targetHighlightOverlay } : {}),
      getDisplayGeometry: () => this.readDisplayGeometry(),
    });
    this.approachExternalSignals = new ApproachExternalSignalsController({
      send: createApproachExternalSignalSender(() => {
        const win = this.win;
        return win && !win.isDestroyed() ? win.webContents : null;
      }),
      isPointInsidePet: createRectPointHitTest(() => this.getBounds()),
      isPointInsideTarget: (x, y) => {
        const rect = this.approach?.currentEvent()?.snapshot.target?.targetRect;
        if (!rect || rect.space !== 'dipGlobal') return false;
        return x >= rect.x && x <= rect.x + rect.width &&
          y >= rect.y && y <= rect.y + rect.height;
      },
      getDisplayGeometry: () => this.readDisplayGeometry(),
      ...(deps.reobserveTarget ? { reobserve: deps.reobserveTarget } : {}),
    });
    this.approach = new ApproachCoordinator({
      now: deps.now,
      setTimeout: deps.setTimeout,
      clearTimeout: deps.clearTimeout,
      getWindowGeneration: () => this.windowGeneration,
      getSpatialContext: () => this.getSpatialContext(),
      getDisplayGeometry: () => this.readDisplayGeometry(),
      getWorkArea: (bounds) => readWorkArea(this.deps, bounds),
      getPetSize: () => this.runtime.windowSize(),
      getWindow: () => this.win,
      getSignals: () => this.roaming.readSignals(),
      subscribeSignals: (listener) => this.roaming.subscribeSignals(listener),
      refreshSignals: () => this.roaming.refreshSignals(),
      isPrivacyActive: () => this.runtime.isPrivacyActive(),
      startMove: (move) => this.roaming.startRoam({
        movementId: move.movementId, pathDip: move.pathDip,
        allowedDisplayId: move.allowedDisplayId, oneWay: true,
      }),
      stopMove: (reason) => { this.roaming.stopRoam(reason); },
      sendEvent: (event) => {
        const win = this.win;
        if (!win || win.isDestroyed()) {
          this.approachOverlay.clear();
          this.approachExternalSignals.stop();
          return;
        }
        win.webContents.send(PET_APPROACH_EVENT_CHANNEL, event);
        this.approachOverlay.sync(event);
        this.approachExternalSignals.sync(event);
      },
      ...(deps.reobserveTarget ? { reobserveTarget: deps.reobserveTarget } : {}),
    });
  }


  isOpen(): boolean { return Boolean(this.win && !this.win.isDestroyed()); }
  /** 当前展示模型（归一后）；舞台退出恢复桌宠时用于还原原模型 */
  get modelId(): string { return this.currentModelId; }

  /** 打开桌宠；同模型幂等，不同模型原位静默换模型（不唤主窗、不重复广播） */
  async open(modelId?: string): Promise<boolean> {
    // close() 的 Promise 可能仍在等 closed；先让旧窗完成身份清理，避免 open 被误判为幂等。
    const closing = this.win ? this.closing.get(this.win) : undefined;
    if (closing) await closing;
    if (this.stageGuard?.isActive()) await this.stageGuard.closeForPet();
    // 托盘/命令面板等入口不带 modelId：沿用上次展示的模型，避免回落默认 haru
    const target = normalizeAvatarModelId(modelId ?? this.state.modelId);
    if (this.isOpen()) {
      if (target === this.currentModelId) return true;
      return this.swapModel(target);
    }
    const win = this.createWindow(target);
    this.directiveReady = false;
    this.currentRig = null;
    this.pendingModelId = null;
    this.externalAttention.reset();
    this.attachWindow(win);
    this.currentModelId = target;
    this.state = rememberPetModel(this.deps.userDataDir, this.state, target);
    broadcastPetOpen(this.deps.getMainWindow(), true, null);
    return true;
  }

  /**
   * 原位换模型（v3.0 P4）：先通知渲染层热替换，保住位置/穿透/悬停状态；
   * 超时未回执（旧渲染层/崩溃）再回退为「销毁重建窗口」。
   */
  private async swapModel(target: string): Promise<boolean> {
    const old = this.win;
    if (!old || old.isDestroyed()) return this.open(target);
    this.clearExternalAttentionTarget();
    this.externalAttention.reset();
    this.approach?.reset('model-change');
    this.approachOverlay.clear();
    this.approachExternalSignals.stop();
    this.currentRig = null;
    this.pendingModelId = target;
    const generation = ++this.modelSwapGeneration;
    const hot = await this.modelSwitch.request(
      old,
      target,
      (win, modelId) => win.webContents.send(MODEL_CHANGED_CHANNEL, modelId),
      (win, modelId) => this.recreateWindow(win, modelId),
    );
    if (generation === this.modelSwapGeneration) {
      this.pendingModelId = null;
      if (hot) {
        this.currentModelId = target;
        this.state = rememberPetModel(this.deps.userDataDir, this.state, target);
      }
    } // 旧切换不得清掉连续切换的新目标；换模型不广播 open-changed
    return hot || this.isOpen();
  }

  /** 渲染层回执（IPC 已做发送方校验）：modelId 匹配当前等待才视为成功 */
  confirmModel(modelId: string): void { this.modelSwitch.confirm(modelId); }

  /** v7.8 Task 4：漫步入口（默认由设置关闭，Task 6 接线设置开关）；坐立/拖拽/抛掷中会被仲裁拒绝 */
  startRoam(options: RoamStartOptions = {}): boolean { return this.roaming.startRoam(options); }

  stopRoam(reason = 'stopped'): void { this.roaming.stopRoam(reason); }

  pauseRoam(reason = 'paused'): boolean { return this.roaming.pauseRoam(reason); }

  resumeRoam(): boolean { return this.roaming.resumeRoam(); }

  returnRoamHome(): boolean { return this.roaming.returnRoamHome(); }

  getRoamSnapshot(): RoamSnapshot { return this.roaming.getRoamSnapshot(); }

  getMotionSnapshot(): PetMotionArbiterSnapshot { return this.roaming.getMotionSnapshot(); }

  /** v7.8 Task 6：桌宠窗上报漫游配置（默认关闭；非法载荷忽略） */
  reportRoamingConfig(raw: unknown): void { this.roaming.reportRoamingConfig(raw); }

  /** v7.12：交互网关征询通过后立即尝试开始/恢复漫步（仍受设置与暂停矩阵约束） */
  requestRoamingNow(): boolean { return this.roaming.requestRoamingNow(); }

  /** v7.12：交互网关征询通过后打开小剧场（主进程舞台窗与桌宠互斥由既有逻辑处理） */
  openTheaterFromPet(): void {
    this.deps.openStage?.({ theater: true });
  }

  /** 渲染层/模型加载完成状态：未完成前不启动（并在被重新加载时暂停）漫步窗移 */
  reportRoamingReady(ready: boolean): void { this.roaming.reportRoamingReady(ready); }

  /** 渲染层步态因行为/脚本/手势/坐姿等让位时暂停窗移，避免“窗口在走但角色待机” */
  reportRoamingBlocked(blocked: boolean): void { this.roaming.reportRoamingBlocked(blocked); }

  /** v7.13：点击/征询期间暂缓漫步窗移；0 提前解除 */
  holdRoaming(durationMs: number): void { this.roaming.holdRoaming(durationMs); }

  isRoamingAvailable(): boolean { return this.roaming.isRoamingAvailable(); }
  isRoamingPaused(): boolean { return this.roaming.isRoamingPaused(); }
  canReturnRoamHome(): boolean { return this.roaming.canReturnRoamHome(); }
  toggleRoamingPause(): boolean { return this.roaming.toggleRoamingPause(); }
  /** 托盘/设置“停止并回到默认位置”：安全归位并保持暂停 */
  returnRoamHomeByUser(): boolean { return this.roaming.returnRoamHomeByUser(); }
  /** 全局急停：立即停止漫游/转场/锚点跟随/拖拽/抛掷与进行中的表演（v7.11 Task 3 统一取消） */
  emergencyStopRoaming(): void {
    this.deps.onLocalStop?.('pet_emergency_stop');
    this.roaming.emergencyStop();
  }
  setRoamingExternalSignal(name: PetRoamingExternalSignal, active: boolean): void {
    this.roaming.setRoamingExternalSignal(name, active);
  }
  getRoamingSnapshot(): PetRoamingSupervisorSnapshot {
    return this.roaming.getRoamingSnapshot();
  }

  /** v7.9 Task 5：MCP/产品入口 → 接近会话（set 走 controller+既有漫游；clear 取消）。 */
  setApproachTarget(raw: unknown): boolean {
    const parsed = petApproachInputSchema.safeParse(raw);
    if (!parsed.success || !this.isOpen() || !this.approach) return false;
    if (parsed.data.action === 'clear') {
      this.approach.clear('cleared');
      return true;
    }
    const { target, roamingAllowed, candidates } = parsed.data;
    return this.approach.requestApproach({
      target, origin: 'user-request', ...(roamingAllowed !== undefined ? { roamingAllowed } : {}),
      ...(candidates !== undefined ? { candidates } : {}),
    });
  }

  /** v7.9 Task 5/6 P2：注入/撤销只读到达前复核（control-bootstrap 默认接线；null 关闭）。 */
  setApproachReobserveTarget(reobserve: ApproachReobserveFn | null): void {
    this.approach?.setReobserveTarget(reobserve);
    this.approachExternalSignals.setReobserve(reobserve);
  }

  /** v7.9 Task 5：当前窗口绑定的 approach 状态快照（仅当前 pet sender 经 IPC 读取）。 */
  getApproachEvent(): PetApproachEvent | null {
    return this.isOpen() ? this.approach?.currentEvent() ?? null : null;
  }

  /** v7.9 Task 5：渲染层取消/暂停/确认/接管当前主进程 approach 会话（仅当前 pet sender）。 */
  controlApproach(raw: unknown): boolean {
    const parsed = parsePetApproachControlRequest(raw);
    const approach = this.approach;
    const win = this.win;
    if (!parsed || !this.isOpen() || !approach || !win) return false;
    const event = approach.currentEvent();
    if (!event || event.snapshot.phase === 'stopped' || event.snapshot.phase === 'idle') return false;
    if (parsed.action === 'pause') { approach.pause('user-paused'); return true; }
    if (parsed.action !== 'confirm') {
      approach.cancel(parsed.action === 'reselect' ? 'reselect'
        : parsed.action === 'takeover' ? 'user-takeover' : (parsed.reason ?? 'cancelled'));
      return true;
    }
    if (event.snapshot.phase === 'indicating') return true;
    const ctx = this.getSpatialContext();
    if (event.snapshot.phase !== 'arrived' || !event.snapshot.movementId || !ctx) return false;
    approach.handleArrival(event.snapshot.movementId, windowPosition(win.getBounds(), ctx));
    return true;
  }

  /** v6.3 M1：主窗/主进程 → 桌宠渲染层的表演指令（请求-响应 + 超时） */
  performDirective(raw: unknown): Promise<PetPerformanceReceipt> {
    this.roaming.stopRoam('directive');
    return this.directives.perform(raw);
  }

  /** v6.3 M1：桌宠渲染层回执（IPC 已校验发送方） */
  confirmDirective(raw: unknown): void { this.directives.confirm(raw); }

  markDirectiveReady(): void {
    if (!this.isOpen()) return;
    this.directiveReady = true;
    this.directives.markReady();
  }

  reportRig(rig: 'vrm0' | 'vrm1' | 'live2d' | null, modelId?: string): void {
    if (!this.isOpen()) return;
    // 热换模型时旧 effect 的迟到 cleanup/report 不得覆盖新模型状态。
    if (modelId !== undefined) {
      const expected = this.pendingModelId ?? this.currentModelId;
      if (modelId !== expected) return;
    }
    this.currentRig = rig;
  }

  getRig(): 'vrm0' | 'vrm1' | 'live2d' | null {
    return this.isOpen() ? this.currentRig : null;
  }

  getSpatialContext(): import('@wbfm/shared/pet').PetSpatialContext | null {
    if (!this.isOpen()) return null;
    try {
      const bounds = this.win!.getBounds();
      return readPetSpatialContext({
        win: this.win,
        windowGeneration: this.windowGeneration,
        geometry: this.readDisplayGeometry() ?? undefined,
        displayId: this.deps.getWindowDisplayId?.(bounds) ?? String(screen.getDisplayMatching(bounds).id),
        now: Date.now(),
      });
    } catch {
      return null;
    }
  }

  /**
   * v7.7 Task 5：主进程外部注意力目标（只读推送给当前桌宠窗）。
   * 校验 schema/TTL/坐标/几何绑定/旧代际；非法输入返回 false 且不改朝向。
   */
  setExternalAttentionTarget(raw: unknown): boolean {
    if (!this.isOpen()) return false;
    const accepted = this.externalAttention.set(raw, {
      now: Date.now(),
      windowGeneration: this.windowGeneration,
      geometry: this.readDisplayGeometry(),
    });
    if (!accepted) return false;
    this.sendAttentionEnvelope(this.externalAttention.current());
    return true;
  }

  /** 当前桌宠窗绑定中的外部目标（供当前 pet sender 读取/测试）。 */
  getExternalAttentionTarget(): import('@wbfm/shared/pet').PetAttentionEnvelope | null {
    return this.isOpen() ? this.externalAttention.current() : null;
  }

  /** 清除外部目标并通知当前窗；关窗/换模型/显示几何变化共用，不关闭窗口。 */
  clearExternalAttentionTarget(): void {
    const win = this.win;
    if (!win || win.isDestroyed()) return;
    const envelope = this.externalAttention.clear({
      windowGeneration: this.windowGeneration,
      geometry: this.readDisplayGeometry(),
    });
    win.webContents.send(PET_ATTENTION_TARGET_CHANNEL, envelope);
  }

  private sendAttentionEnvelope(envelope: import('@wbfm/shared/pet').PetAttentionEnvelope | null): void {
    const win = this.win;
    if (!envelope || !win || win.isDestroyed()) return;
    win.webContents.send(PET_ATTENTION_TARGET_CHANNEL, envelope);
  }

  private handleDisplayGeometryChanged(): void {
    this.approachOverlay.clear();
    this.approachExternalSignals.stop();
    if (!this.isOpen() || !this.externalAttention.current()) return;
    this.clearExternalAttentionTarget();
  }

  /**
   * v6.3 M3b：停止当前表演（导演台「停止」）。
   * 只有确实有未完成指令时才通知渲染层；返回是否发出中断。
   */
  cancelDirective(requestId?: string): boolean {
    if (!this.isOpen()) return false;
    return this.directives.requestCancel(requestId);
  }

  /** 回退路径：原位销毁重建（旧实现），窗口位置由持久化 state 沿用 */
  private recreateWindow(old: PetWindowLike, target: string): boolean {
    // 等待回执期间可能已关窗/退出：此时不能再建窗
    if (this.quitting || this.win !== old || old.isDestroyed()) return this.isOpen();
    this.clearExternalAttentionTarget();
    this.externalAttention.reset();
    this.modelSwapGeneration += 1; // 旧 swap 请求不得再清理重建后的 pending/current。
    this.stopMotionForLifecycle('window-changed');
    this.hoverPoller.stop();
    this.controller?.dispose();
    this.controller = null;
    this.state = persistPetBounds(this.deps.userDataDir, this.state, old); // 新窗据此定位
    this.win = null; // 先摘引用：旧窗 closed 时身份不匹配，不会回收随后的新窗
    old.destroy();
    const win = this.createWindow(target);
    this.directiveReady = false;
    this.currentRig = null;
    this.pendingModelId = null;
    this.attachWindow(win);
    this.currentModelId = target;
    this.state = rememberPetModel(this.deps.userDataDir, this.state, target);
    return true;
  }

  private createWindow(modelId: string): PetWindowLike {
    const factory: NonNullable<PetManagerDeps['createWindow']> =
      this.deps.createWindow ??
      ((boot, state, id) => createPetWindow(boot, state, id) as unknown as PetWindowLike);
    return factory(this.deps.boot, this.state, modelId);
  }

  /** 绑定穿透滞回、右键菜单、悬停轮询（新建/换模型共用） */
  private attachWindow(win: PetWindowLike): void {
    this.win = win;
    this.contentRect.reset();
    this.windowGeneration += 1;
    this.approach?.reset();
    this.approachOverlay.clear();
    this.approachExternalSignals.stop();
    this.roaming.attachWindow(win, this.windowGeneration);

    this.controller = new PetClickThroughController({
      setPenetrating: (penetrating) => {
        if (!win.isDestroyed()) win.setIgnoreMouseEvents(penetrating, { forward: penetrating });
      },
    });
    // 持久化「常驻可交互」偏好必须在开窗时生效（start 默认穿透）
    this.controller.start(this.state.clickThrough);

    // 右键菜单：头部走 IPC；身体 drag 区经 system-context-menu preventDefault 弹同一菜单
    win.on('system-context-menu', (event) => {
      event?.preventDefault();
      if (this.isOpen()) this.requestMenu();
    });
    // 渲染进程崩溃会留下点不动的透明残留窗（旧事件名 renderer-process-crashed 在 Electron 45 已移除）
    win.webContents.on('render-process-gone', (_event, details) => {
      logPetRendererGone(this.deps.userDataDir, details);
      void this.close('crash');
    });
    win.on('closed', () => this.handleClosed(win));
    this.hoverPoller.start(win);
    this.runtime.onWindowAttached(win);
    this.roaming.onWindowAttached();
  }

  /** 用户/UI 关闭：持久化位置后关窗；'closed' 事件里回收并唤回主窗 */
  async close(reason: PetCloseReason = 'user'): Promise<void> {
    if (reason === 'user') markPetFirstRunClosedByUser(this.deps.userDataDir);
    const win = this.win;
    if (!win || win.isDestroyed()) {
      this.resetAfterClose();
      return;
    }
    this.stopMotionForLifecycle('close');
    this.state = persistPetBounds(this.deps.userDataDir, this.state, win);
    this.pendingCloseReason = reason;
    let closed = this.closing.get(win);
    let resolveClosed: (() => void) | undefined;
    if (!closed) {
      closed = new Promise<void>((resolve) => {
        resolveClosed = resolve;
        win.once?.('closed', () => resolve());
      });
      this.closing.set(win, closed);
    }
    win.close();
    // 测试假件/非标准窗口可能没有 once；同步销毁时无需再等迟到事件。
    if (!win.once || win.isDestroyed()) resolveClosed?.();
    await closed;
    if (this.win === win && !win.isDestroyed()) this.handleClosed(win);
  }

  /** v5.7 Pet MCP：关闭桌宠但不抢主窗焦点，也不记为「用户主动关闭」 */
  async closeExternal(): Promise<void> {
    this.suppressFocusOnce = true;
    await this.close('unknown');
    if (!this.isOpen()) this.suppressFocusOnce = false;
  }

  /** 桌宠命中盒悬停结果 → 滞回控制器（高频，内部状态去重；取消穿透后不再翻转） */
  reportHover(hovering: boolean): void { if (this.state.clickThrough) this.controller?.update(hovering); }

  /** v5.6：在场/隐私/首次互动/舒适参数统一交给 PetRuntime（净化在其内部完成） */
  reportPresenceConfig(raw: unknown): void { this.runtime.reportPresenceConfig(raw); }
  reportPrivacy(raw: unknown): void {
    this.runtime.reportPrivacy(raw);
    this.approach?.checkPauseSignals();
  }
  reportFirstInteraction(raw: unknown): void { this.runtime.reportFirstInteraction(raw); }
  reportComfort(raw: unknown): void { this.runtime.reportComfort(raw); }
  isPresenceAvailable(): boolean { return this.runtime.isPresenceAvailable(); }
  isPresencePaused(): boolean { return this.runtime.isPresencePaused(); }
  togglePresencePause(): boolean { return this.runtime.togglePresencePause(); }

  /** v5.7 Pet MCP：显示一句气泡台词（不触发 TTS，限长由 sanitizePetEvent 兜底） */
  showSubtitle(text: string): void {
    const win = this.win;
    if (!win || win.isDestroyed()) return;
    const event = sanitizePetEvent({ kind: 'subtitle', text });
    if (event) win.webContents.send(PERFORMANCE_CHANNEL, event);
  }

  /** v5.7 Pet MCP：播放白名单快捷动作 */
  sendQuickAction(action: PetQuickAction): void {
    const win = this.win;
    if (!win || win.isDestroyed()) return;
    if (!(PET_QUICK_ACTIONS as readonly string[]).includes(action)) return;
    win.webContents.send(QUICK_ACTION_CHANNEL, action);
  }

  /** v5.7 Pet MCP：只读状态（不含 token/隐私细节） */
  getStatus(): PetStatusResponse {
    return {
      open: this.isOpen(),
      modelId: this.currentModelId,
      presenceEnabled: this.runtime.isPresenceAvailable(),
      presencePaused: this.runtime.isPresencePaused(),
      rig: this.getRig(),
    };
  }

  /** 渲染层右键：发送方校验后弹菜单；弹前强制可交互（穿透态菜单收不到点击） */
  requestMenu(): void {
    const win = this.win;
    if (!win || win.isDestroyed()) return;
    this.stopAllMotionForUserTakeover('menu');
    this.controller?.force(false);
    this.showMenu(win);
  }

  /** 双击角色 / 关宠：唤回并聚焦主窗（最小化先还原）；可携带站内深链 */
  focusMain(path?: string): void {
    this.stopAllMotionForUserTakeover('focus-main');
    focusMainWindow(this.deps.getMainWindow(), path);
  }

  /** v7.11 Task 3：点击/菜单/私聊等用户接管立即抢占或取消全部桌宠移动（拖拽/抛掷/坐边/转场/漫游）。 */
  private stopAllMotionForUserTakeover(roamReason: string): void {
    this.roaming.stopAllForUserTakeover(roamReason);
  }

  /** v6.4 M1：注入私聊窗打开器；未注入时「聊两句」仍走主窗预填草稿 */
  setChatWindowOpener(opener: (key: PetChatPromptKey) => Promise<boolean>): void {
    this.chatWindowOpener = opener;
  }

  /** v6.4 M2：注入语音出口判定；未注入时中继/指令仍只接受主窗 */
  setVoiceOwnerGuard(guard: (sender: unknown) => boolean): void {
    this.voiceOwnerGuard = guard;
  }

  /** v7.71 U6-1：由 StageManager 注入反向互斥；开桌宠时先关舞台 */
  setStageGuard(guard: { isActive(): boolean; closeForPet(): Promise<void> | void } | null): void {
    this.stageGuard = guard;
  }

  /** v6.4 M1：sender 是否为当前桌宠窗（私聊窗 IPC 校验用） */
  isSender(sender: unknown): boolean {
    return Boolean(this.win && !this.win.isDestroyed() && sender === this.win.webContents);
  }

  /** v6.4 M1：桌宠窗口矩形（私聊窗首次打开的锚点）；未开返回 null */
  getBounds(): { x: number; y: number; width: number; height: number } | null {
    const win = this.win;
    return win && !win.isDestroyed() ? win.getBounds() : null;
  }

  getObservationMaskRects() { const b = this.getBounds(); const m = this.approachOverlay.getMaskRect(); return b ? (m ? [b, m] : [b]) : m ? [m] : []; }

  /** 主窗中继的语音表现事件：净化后单窗转发；桌宠未开直接丢弃 */
  relayPerformance(raw: unknown): void {
    const win = this.win;
    if (!win || win.isDestroyed()) return;
    const event = sanitizePetEvent(raw) as PetPerformanceEvent | null;
    if (event) win.webContents.send(PERFORMANCE_CHANNEL, event);
  }

  /**
   * 主窗 close 事件拦截：桌宠存活且非应用退出时 → 隐藏主窗。
   * 返回 true 表示已拦截。
   */
  handleMainClose(event: { preventDefault(): void }): boolean {
    if (this.quitting || !this.isOpen()) return false;
    event.preventDefault();
    this.deps.getMainWindow()?.hide();
    return true;
  }

  /** 应用退出前调用：置位（后续不再唤主窗）+ 持久化 + 立即销毁桌宠 */
  prepareQuit(): void {
    this.quitting = true;
    this.stopMotionForLifecycle('quit');
    const win = this.win;
    if (win && !win.isDestroyed()) {
      this.state = persistPetBounds(this.deps.userDataDir, this.state, win);
      win.destroy();
    }
    this.resetAfterClose('quit');
    this.approach?.dispose();
    this.approachOverlay.close();
    this.approachExternalSignals.dispose();
    this.roaming.dispose();
  }

  /** 注册 pet:* IPC（身份校验：中继仅主窗、悬停/拖拽/菜单仅当前桌宠窗） */
  registerIpc(ipc: IpcMainLike): void {
    registerPetIpc(
      ipc,
      {
        isOpen: () => this.isOpen(),
        open: (modelId) => this.open(modelId),
        close: () => this.close(),
        reportHover: (h) => this.reportHover(h),
        reportHitProxy: (raw) => this.hoverPoller.reportHitProxy(raw),
        reportContentRect: (raw) => this.contentRect.update(raw),
        focusMain: (path) => this.focusMain(path),
        beginDrag: () => this.roaming.beginDrag(),
        dragTo: () => this.roaming.dragTo(),
        endDrag: () => this.roaming.endDrag(),
        requestMenu: () => this.requestMenu(),
        reportCompanionSettings: (raw) => this.companion.update(raw),
        reportPresenceConfig: (raw) => this.reportPresenceConfig(raw),
        reportPrivacy: (raw) => this.reportPrivacy(raw),
        reportFirstInteraction: (raw) => this.reportFirstInteraction(raw),
        reportComfort: (raw) => this.reportComfort(raw),
        relayPerformance: (raw) => this.relayPerformance(raw),
        confirmModel: (modelId) => this.confirmModel(modelId),
        performDirective: (raw) => this.performDirective(raw),
        confirmDirective: (raw) => this.confirmDirective(raw),
        markDirectiveReady: () => this.markDirectiveReady(),
        reportRig: (rig, modelId) => this.reportRig(rig, modelId),
        getRig: () => this.getRig(),
        getSpatialContext: () => this.getSpatialContext(),
        getAttentionTarget: () => this.getExternalAttentionTarget(),
        getApproachEvent: () => this.getApproachEvent(),
        controlApproach: (raw) => this.controlApproach(raw),
        cancelDirective: (requestId) => this.cancelDirective(requestId),
        reportRoamingConfig: (raw) => this.reportRoamingConfig(raw),
        reportRoamingReady: (ready) => this.reportRoamingReady(ready),
        reportRoamingBlocked: (blocked) => this.reportRoamingBlocked(blocked),
        holdRoaming: (durationMs) => this.holdRoaming(durationMs),
        returnRoamHome: () => this.returnRoamHomeByUser(),
        requestRoamingNow: () => this.requestRoamingNow(),
        openTheater: () => this.openTheaterFromPet(),
      },
      {
        fromMain: (s) => s === this.deps.getMainWindow()?.webContents,
        fromPet: (s) => s === this.win?.webContents,
        fromVoiceOwner: (s) =>
          this.voiceOwnerGuard?.(s) ?? s === this.deps.getMainWindow()?.webContents,
      },
    );
  }

  private readCursor(): CursorPoint {
    return (this.deps.getCursor ?? (() => screen.getCursorScreenPoint()))();
  }

  private showMenu(win: PetWindowLike): void {
    const show = this.deps.showContextMenu ?? showDefaultPetContextMenu;
    show(win, {
      isClickThrough: this.state.clickThrough,
      companion: this.companion.get(),
      presencePaused: this.runtime.isPresencePaused(),
      focusMain: (path) => this.focusMain(path),
      toggleClickThrough: () => this.setClickThrough(!this.state.clickThrough),
      togglePresencePause: () => this.runtime.togglePresencePause(),
      quickAction: (action: PetQuickAction) => win.webContents.send(QUICK_ACTION_CHANNEL, action),
      requestChat: (key) => {
        this.stopAllMotionForUserTakeover('chat');
        if (this.chatWindowOpener) {
          void this.chatWindowOpener(key).catch(() => this.focusMain('/chat?pet=1'));
          return;
        }
        requestPetChat(key, () => this.focusMain('/chat?pet=1'), () => this.deps.getMainWindow());
      },
      hide: () => void this.close(),
    });
  }

  private setClickThrough(value: boolean): void {
    this.state.clickThrough = value;
    savePetState(this.deps.userDataDir, this.state);
    this.controller?.force(value); // 立即生效并清滞回计时
  }

  private handleClosed(win: PetWindowLike): void {
    // 身份判定替代「换模型时间窗」：旧窗迟到的 closed（异步 destroy）不得回收新窗
    if (this.win !== win) return;
    const shouldFocusMain = !this.quitting && !this.suppressFocusOnce;
    this.suppressFocusOnce = false;
    const reason = this.pendingCloseReason ?? 'user';
    this.pendingCloseReason = null;
    this.resetAfterClose(reason);
    if (shouldFocusMain) this.focusMain();
  }

  private stopMotionForLifecycle(reason: MotionStopReason): void {
    this.deps.onLocalStop?.(`pet_motion_${reason}`);
    this.roaming.stopForLifecycle(reason);
  }

  private resetAfterClose(reason: PetCloseReason | null = null): void {
    // 渲染层崩溃/直接关窗可能来不及 dragEnd：清掉主进程单例锚点与速度采样。
    this.contentRect.reset();
    this.stopMotionForLifecycle('close');
    this.roaming.releaseAnchorPause();
    this.modelSwitch.cancel(); // 关窗后不得再走超时重建
    this.directiveReady = false;
    this.currentRig = null;
    this.pendingModelId = null;
    this.modelSwapGeneration += 1;
    this.externalAttention.reset();
    this.directives.cancel(); // v6.3 M1：未完成指令以 aborted 结束
    this.runtime.reset();
    this.hoverPoller.stop();
    this.controller?.dispose();
    this.controller = null;
    this.win = null;
    this.approach?.onWindowClosed();
    this.approachOverlay.clear();
    this.approachExternalSignals.stop();
    this.roaming.onWindowClosed();
    this.windowGeneration += 1;
    this.roaming.detachWindow(this.windowGeneration);
    this.pendingCloseReason = null;
    broadcastPetOpen(this.deps.getMainWindow(), false, reason);
  }
}
