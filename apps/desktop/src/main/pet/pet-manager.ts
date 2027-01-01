/**
 * 桌宠窗管理器（ARC-07 收口：组合根 + 公共门面）。
 * 阶段 1：PetRoamingFacade（移动/漫游/锚点）；阶段 2：PetApproachFacade（approach/注意力/显示几何）与
 * PetDirectiveFacade（指令/rig）；阶段 3：PetWindowLifecycle（窗口/状态/开关窗/换模型）与
 * PetPresentation（IPC/菜单/状态/在场转发）。本类只做装配与同名公共委托，不持有窗口或子系统内部状态。
 */
import type {
  PetApproachEvent,
  PetAttentionEnvelope,
  PetChatPromptKey,
  PetCloseReason,
  PetQuickAction,
  PetSpatialContext,
} from '@wbfm/shared/pet';
import type {
  DisplayGeometrySnapshot,
  PetPerformanceReceipt,
  PetStatusResponse,
} from '@wbfm/shared/schemas';
import type { PetManagerDeps, PetWindowLike } from './pet-types';
import type { IpcMainLike } from './pet-ipc';
import type { RoamSnapshot, RoamStartOptions } from './motion/pet-roaming';
import type { PetRoamingExternalSignal } from './roaming/pet-roaming-signals';
import type { PetMotionArbiterSnapshot } from './motion/pet-window-motion-arbiter';
import type { PetRoamingSupervisorSnapshot } from './roaming/pet-roaming-contracts';
import type { ApproachReobserveFn } from './approach/approach-reobserve';
import { PetRuntime } from './presence';
import { PetRoamingFacade } from './roaming/pet-roaming-facade';
import { PetApproachFacade } from './approach/pet-approach-facade';
import { PetDirectiveFacade } from './directive/pet-directive-facade';
import { PetWindowLifecycle } from './lifecycle/pet-window-lifecycle';
import { PetPresentation } from './presentation/pet-presentation';

export class PetManager {
  private readonly runtime: PetRuntime;
  private readonly roaming: PetRoamingFacade;
  private readonly approachFacade: PetApproachFacade;
  private readonly directivesFacade: PetDirectiveFacade;
  private readonly lifecycle: PetWindowLifecycle;
  private readonly presentation: PetPresentation;

  constructor(private readonly deps: PetManagerDeps) {
    this.runtime = new PetRuntime({
      userDataDir: deps.userDataDir,
      getWindow: () => this.lifecycle.window,
      getMainWindow: () => deps.getMainWindow(),
      isOpen: () => this.lifecycle.isOpen(),
      getCursor: () => this.lifecycle.getCursor(),
      getIdleSeconds: deps.getIdleSeconds,
      isLocked: deps.isLocked,
      now: deps.now,
      setInterval: deps.setInterval,
      clearInterval: deps.clearInterval,
      getWorkArea: deps.getWorkArea,
    });
    this.roaming = new PetRoamingFacade({
      deps,
      getWindow: () => this.lifecycle.window,
      getWindowGeneration: () => this.lifecycle.generation,
      isOpen: () => this.lifecycle.isOpen(),
      getCursor: () => this.lifecycle.getCursor(),
      persist: (win) => this.lifecycle.applyPersistedBounds(win),
      forceInteractive: () => this.lifecycle.forceInteractive(),
      getFixedSize: () => this.runtime.windowSize(),
      getContentInsets: () => this.lifecycle.contentInsets(this.runtime.windowSize()),
      onRoamStateChange: (snapshot) => this.approachFacade.handleRoamState(snapshot),
      cancelDirectiveForRoam: () => {
        this.cancelDirective();
        this.directivesFacade.cancelPending();
      },
      canStartRoam: () => this.approachFacade.canStartRoam(),
      isApproachMovementActive: () => this.approachFacade.isApproachMovementActive(),
    });
    this.approachFacade = new PetApproachFacade({
      deps,
      getWindow: () => this.lifecycle.window,
      getWindowGeneration: () => this.lifecycle.generation,
      isOpen: () => this.lifecycle.isOpen(),
      getBounds: () => this.lifecycle.getBounds(),
      getPetSize: () => this.runtime.windowSize(),
      isPrivacyActive: () => this.runtime.isPrivacyActive(),
      roaming: this.roaming,
    });
    this.directivesFacade = new PetDirectiveFacade({
      getWindow: () => this.lifecycle.window,
      isOpen: () => this.lifecycle.isOpen(),
      getCurrentModelId: () => this.lifecycle.modelId,
    });
    this.lifecycle = new PetWindowLifecycle({
      deps,
      roaming: this.roaming,
      approach: this.approachFacade,
      directives: this.directivesFacade,
      runtime: this.runtime,
      showMenu: (win) => this.presentation.showMenu(win),
    });
    this.presentation = new PetPresentation({
      deps,
      lifecycle: this.lifecycle,
      roaming: this.roaming,
      approach: this.approachFacade,
      directives: this.directivesFacade,
      runtime: this.runtime,
      performDirective: (raw) => this.performDirective(raw),
      cancelDirective: (requestId) => this.cancelDirective(requestId),
    });
  }

  setDisplayGeometryReader(reader: (() => DisplayGeometrySnapshot) | null): void {
    this.approachFacade.setDisplayGeometryReader(reader);
  }
  /** v7.7：显示几何变化时清理已绑定的外部目标；重复注入先释放旧订阅。 */
  setDisplayGeometrySubscriber(subscribe: ((listener: () => void) => () => void) | null): void {
    this.approachFacade.setDisplayGeometrySubscriber(subscribe);
  }

  isOpen(): boolean { return this.lifecycle.isOpen(); }
  /** 当前展示模型（归一后）；舞台退出恢复桌宠时用于还原原模型 */
  get modelId(): string { return this.lifecycle.modelId; }

  open(modelId?: string): Promise<boolean> { return this.lifecycle.open(modelId); }
  close(reason: PetCloseReason = 'user'): Promise<void> { return this.lifecycle.close(reason); }
  closeExternal(): Promise<void> { return this.lifecycle.closeExternal(); }
  confirmModel(modelId: string): void { this.lifecycle.confirmModel(modelId); }

  /** v7.8 Task 4：漫步入口（默认由设置关闭，Task 6 接线设置开关）；坐立/拖拽/抛掷中会被仲裁拒绝 */
  startRoam(options: RoamStartOptions = {}): boolean { return this.roaming.startRoam(options); }
  stopRoam(reason = 'stopped'): void { this.roaming.stopRoam(reason); }
  pauseRoam(reason = 'paused'): boolean { return this.roaming.pauseRoam(reason); }
  resumeRoam(): boolean { return this.roaming.resumeRoam(); }
  returnRoamHome(): boolean { return this.roaming.returnRoamHome(); }
  getRoamSnapshot(): RoamSnapshot { return this.roaming.getRoamSnapshot(); }
  getMotionSnapshot(): PetMotionArbiterSnapshot { return this.roaming.getMotionSnapshot(); }
  reportRoamingConfig(raw: unknown): void { this.roaming.reportRoamingConfig(raw); }
  requestRoamingNow(): boolean { return this.roaming.requestRoamingNow(); }
  reportRoamingReady(ready: boolean): void { this.roaming.reportRoamingReady(ready); }
  reportRoamingBlocked(blocked: boolean): void { this.roaming.reportRoamingBlocked(blocked); }
  holdRoaming(durationMs: number): void { this.roaming.holdRoaming(durationMs); }
  isRoamingAvailable(): boolean { return this.roaming.isRoamingAvailable(); }
  isRoamingPaused(): boolean { return this.roaming.isRoamingPaused(); }
  canReturnRoamHome(): boolean { return this.roaming.canReturnRoamHome(); }
  toggleRoamingPause(): boolean { return this.roaming.toggleRoamingPause(); }
  returnRoamHomeByUser(): boolean { return this.roaming.returnRoamHomeByUser(); }
  /** 全局急停：停止漫游/转场/锚点跟随/拖拽/抛掷与进行中的表演（v7.11 Task 3 统一取消） */
  emergencyStopRoaming(): void {
    this.deps.onLocalStop?.('pet_emergency_stop');
    this.roaming.emergencyStop();
  }
  setRoamingExternalSignal(name: PetRoamingExternalSignal, active: boolean): void {
    this.roaming.setRoamingExternalSignal(name, active);
  }
  getRoamingSnapshot(): PetRoamingSupervisorSnapshot { return this.roaming.getRoamingSnapshot(); }

  /** v7.9 Task 5：MCP/产品入口 → 接近会话（set 走 controller+既有漫游；clear 取消）。 */
  setApproachTarget(raw: unknown): boolean { return this.approachFacade.setApproachTarget(raw); }
  /** v7.9 Task 5/6 P2：注入/撤销只读到达前复核（control-bootstrap 默认接线；null 关闭）。 */
  setApproachReobserveTarget(reobserve: ApproachReobserveFn | null): void {
    this.approachFacade.setApproachReobserveTarget(reobserve);
  }
  getApproachEvent(): PetApproachEvent | null { return this.approachFacade.getApproachEvent(); }
  controlApproach(raw: unknown): boolean { return this.approachFacade.controlApproach(raw); }

  /** v6.3 M1：主窗/主进程 → 桌宠渲染层的表演指令（请求-响应 + 超时） */
  performDirective(raw: unknown): Promise<PetPerformanceReceipt> {
    this.roaming.stopRoam('directive');
    return this.directivesFacade.perform(raw);
  }
  confirmDirective(raw: unknown): void { this.directivesFacade.confirm(raw); }
  markDirectiveReady(): void { this.directivesFacade.markReady(); }
  reportRig(rig: 'vrm0' | 'vrm1' | 'live2d' | null, modelId?: string): void {
    this.directivesFacade.reportRig(rig, modelId);
  }
  getRig(): 'vrm0' | 'vrm1' | 'live2d' | null { return this.directivesFacade.getRig(); }
  cancelDirective(requestId?: string): boolean { return this.directivesFacade.cancel(requestId); }

  getSpatialContext(): PetSpatialContext | null { return this.approachFacade.getSpatialContext(); }
  /** v7.7 Task 5：主进程外部注意力目标（只读推送给当前桌宠窗）。 */
  setExternalAttentionTarget(raw: unknown): boolean { return this.approachFacade.setExternalAttentionTarget(raw); }
  getExternalAttentionTarget(): PetAttentionEnvelope | null { return this.approachFacade.getExternalAttentionTarget(); }
  /** 清除外部目标并通知当前窗；关窗/换模型/显示几何变化共用，不关闭窗口。 */
  clearExternalAttentionTarget(): void { this.approachFacade.clearExternalAttentionTarget(); }

  /** v5.6：在场/隐私/首次互动/舒适参数统一交给 PetRuntime（净化在其内部完成） */
  reportPresenceConfig(raw: unknown): void { this.presentation.reportPresenceConfig(raw); }
  reportPrivacy(raw: unknown): void { this.presentation.reportPrivacy(raw); }
  reportFirstInteraction(raw: unknown): void { this.presentation.reportFirstInteraction(raw); }
  reportComfort(raw: unknown): void { this.presentation.reportComfort(raw); }
  isPresenceAvailable(): boolean { return this.presentation.isPresenceAvailable(); }
  isPresencePaused(): boolean { return this.presentation.isPresencePaused(); }
  togglePresencePause(): boolean { return this.presentation.togglePresencePause(); }

  /** v5.7 Pet MCP：显示一句气泡台词（不触发 TTS，限长由 sanitizePetEvent 兜底） */
  showSubtitle(text: string): void { this.presentation.showSubtitle(text); }
  /** v5.7 Pet MCP：播放白名单快捷动作 */
  sendQuickAction(action: PetQuickAction): void { this.presentation.sendQuickAction(action); }
  /** v5.7 Pet MCP：只读状态（不含 token/隐私细节） */
  getStatus(): PetStatusResponse { return this.presentation.getStatus(); }

  /** 渲染层右键：发送方校验后弹菜单；弹前强制可交互（穿透态菜单收不到点击） */
  requestMenu(): void { this.lifecycle.requestMenu(); }
  /** 双击角色 / 关宠：唤回并聚焦主窗（最小化先还原）；可携带站内深链 */
  focusMain(path?: string): void { this.lifecycle.focusMain(path); }
  /** v7.12：交互网关征询通过后打开小剧场（主进程舞台窗与桌宠互斥由既有逻辑处理） */
  openTheaterFromPet(): void { this.presentation.openTheaterFromPet(); }

  /** v6.4 M1：注入私聊窗打开器；未注入时「聊两句」仍走主窗预填草稿 */
  setChatWindowOpener(opener: (key: PetChatPromptKey) => Promise<boolean>): void {
    this.presentation.setChatWindowOpener(opener);
  }
  /** v6.4 M2：注入语音出口判定；未注入时中继/指令仍只接受主窗 */
  setVoiceOwnerGuard(guard: (sender: unknown) => boolean): void { this.presentation.setVoiceOwnerGuard(guard); }
  /** v7.71 U6-1：由 StageManager 注入反向互斥；开桌宠时先关舞台 */
  setStageGuard(guard: { isActive(): boolean; closeForPet(): Promise<void> | void } | null): void {
    this.lifecycle.setStageGuard(guard);
  }

  /** v6.4 M1：sender 是否为当前桌宠窗（私聊窗 IPC 校验用） */
  isSender(sender: unknown): boolean { return this.presentation.isSender(sender); }
  /** 桌宠命中盒悬停结果 → 滞回控制器（高频，内部状态去重；取消穿透后不再翻转） */
  reportHover(hovering: boolean): void { this.lifecycle.reportHover(hovering); }
  /** v6.4 M1：桌宠窗口矩形（私聊窗首次打开的锚点）；未开返回 null */
  getBounds(): { x: number; y: number; width: number; height: number } | null { return this.lifecycle.getBounds(); }
  getObservationMaskRects() {
    const b = this.lifecycle.getBounds();
    const m = this.approachFacade.getMaskRect();
    return b ? (m ? [b, m] : [b]) : m ? [m] : [];
  }
  /** 主窗中继的语音表现事件：净化后单窗转发；桌宠未开直接丢弃 */
  relayPerformance(raw: unknown): void { this.presentation.relayPerformance(raw); }

  /** 主窗 close 事件拦截：桌宠存活且非应用退出时 → 隐藏主窗。返回 true 表示已拦截。 */
  handleMainClose(event: { preventDefault(): void }): boolean { return this.lifecycle.handleMainClose(event); }
  /** 应用退出前调用：置位（后续不再唤主窗）+ 持久化 + 立即销毁桌宠 */
  prepareQuit(): void { this.lifecycle.prepareQuit(); }
  /** 注册 pet:* IPC（身份校验：中继仅主窗、悬停/拖拽/菜单仅当前桌宠窗） */
  registerIpc(ipc: IpcMainLike): void { this.presentation.registerIpc(ipc); }
}
