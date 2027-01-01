/**
 * ARC-07 阶段 3：桌宠窗口生命周期（从 pet-manager.ts 外提）。
 * 持有窗口/穿透控制器/持久化状态/悬停轮询/换模型协调与窗口代际，负责 open/换模型/建窗绑定/关闭回收/主窗拦截/退出清理；其余子系统经 host 注入。
 */
import { screen } from 'electron';
import { normalizeAvatarModelId, type PetCloseReason } from '@wbfm/shared/pet';
import { DEFAULT_MODEL, MODEL_CHANGED_CHANNEL } from '../pet-constants';
import { PetClickThroughController } from '../pet-penetration';
import { loadPetState, savePetState, type PetState } from '../pet-state';
import { createPetWindow, type CursorPoint } from '../pet-window';
import { PetHoverPoller } from '../pet-hover-poller';
import { PetContentRectTracker } from './pet-content-rect';
import { PetModelSwitcher } from '../switch/pet-model-switch';
import { markPetFirstRunClosedByUser } from '../presence';
import {
  broadcastPetOpen, focusMainWindow, logPetRendererGone, persistPetBounds, rememberPetModel,
} from './pet-lifecycle-helpers';
import type { PetWindowLifecycleHost, PetWindowLike } from '../pet-types';
import type { MotionStopReason } from '../motion/pet-window-motion-arbiter';
import type { PetDragWindow } from '../pet-drag-controller';
import type { PetSitWindow } from '../../pet-sit/pet-sit-controller';
import type { PetContentInsets } from '../motion/bounds/pet-content-insets';
/** 桌宠窗口生命周期（阶段 3 外提；公共方法与 PetManager 原方法同名同义）。 */
export class PetWindowLifecycle {
  private win: PetWindowLike | null = null;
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
  private readonly modelSwitch: PetModelSwitcher;
  private modelSwapGeneration = 0;
  private windowGeneration = 0;
  private readonly closing = new WeakMap<PetWindowLike, Promise<void>>();
  /** v7.71 U6-1：stage↔pet 窗口互斥；开桌宠前先关舞台且不触发自动恢复 */
  private stageGuard: { isActive(): boolean; closeForPet(): Promise<void> | void } | null = null;
  constructor(private readonly host: PetWindowLifecycleHost) {
    const { deps } = host;
    this.state = loadPetState(deps.userDataDir);
    this.currentModelId = normalizeAvatarModelId(this.state.modelId);
    this.hoverPoller = new PetHoverPoller({
      getCursor: () => this.getCursor(),
      setInterval: deps.setInterval, clearInterval: deps.clearInterval,
      // 取消穿透（clickThrough=false）后轮询不得再翻回
      onHover: (h) => { if (this.state.clickThrough) this.controller?.update(h); },
      onForceInteractive: () => this.controller?.force(false),
    });
    this.modelSwitch = new PetModelSwitcher(deps);
  }
  get window(): PetWindowLike | null { return this.win; }
  /** 当前展示模型（归一后）；舞台退出恢复桌宠时用于还原原模型 */
  get modelId(): string { return this.currentModelId; }
  get generation(): number { return this.windowGeneration; }
  isOpen(): boolean { return Boolean(this.win && !this.win.isDestroyed()); }
  isClickThrough(): boolean { return this.state.clickThrough; }
  getCursor(): CursorPoint { return (this.host.deps.getCursor ?? (() => screen.getCursorScreenPoint()))(); }
  applyPersistedBounds(win: PetDragWindow | PetSitWindow): void { this.state = persistPetBounds(this.host.deps.userDataDir, this.state, win); }
  forceInteractive(): void { this.controller?.force(false); }
  contentInsets(size: { width: number; height: number }): PetContentInsets | null { return this.contentRect.insets(size); }
  /** v7.71 U6-1：由 StageManager 注入反向互斥；开桌宠时先关舞台 */
  setStageGuard(guard: { isActive(): boolean; closeForPet(): Promise<void> | void } | null): void {
    this.stageGuard = guard;
  }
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
    this.host.directives.resetForWindow();
    this.host.approach.resetAttention();
    this.attachWindow(win);
    this.currentModelId = target;
    this.state = rememberPetModel(this.host.deps.userDataDir, this.state, target);
    broadcastPetOpen(this.host.deps.getMainWindow(), true, null);
    return true;
  }
  /**
   * 原位换模型（v3.0 P4）：先通知渲染层热替换，保住位置/穿透/悬停状态；
   * 超时未回执（旧渲染层/崩溃）再回退为「销毁重建窗口」。
   */
  private async swapModel(target: string): Promise<boolean> {
    const old = this.win;
    if (!old || old.isDestroyed()) return this.open(target);
    this.host.approach.clearExternalAttentionTarget();
    this.host.approach.resetAttention();
    this.host.approach.reset('model-change');
    this.host.directives.beginModelSwap(target);
    const generation = ++this.modelSwapGeneration;
    const hot = await this.modelSwitch.request(
      old,
      target,
      (win, modelId) => win.webContents.send(MODEL_CHANGED_CHANNEL, modelId),
      (win, modelId) => this.recreateWindow(win, modelId),
    );
    if (generation === this.modelSwapGeneration) {
      this.host.directives.finishModelSwap();
      if (hot) {
        this.currentModelId = target;
        this.state = rememberPetModel(this.host.deps.userDataDir, this.state, target);
      }
    } // 旧切换不得清掉连续切换的新目标；换模型不广播 open-changed
    return hot || this.isOpen();
  }
  /** 渲染层回执（IPC 已做发送方校验）：modelId 匹配当前等待才视为成功 */
  confirmModel(modelId: string): void { this.modelSwitch.confirm(modelId); }
  /** 回退路径：原位销毁重建（旧实现），窗口位置由持久化 state 沿用 */
  private recreateWindow(old: PetWindowLike, target: string): boolean {
    // 等待回执期间可能已关窗/退出：此时不能再建窗
    if (this.quitting || this.win !== old || old.isDestroyed()) return this.isOpen();
    this.host.approach.clearExternalAttentionTarget();
    this.host.approach.resetAttention();
    this.modelSwapGeneration += 1; // 旧 swap 请求不得再清理重建后的 pending/current。
    this.stopMotionForLifecycle('window-changed');
    this.hoverPoller.stop();
    this.controller?.dispose();
    this.controller = null;
    this.state = persistPetBounds(this.host.deps.userDataDir, this.state, old); // 新窗据此定位
    this.win = null; // 先摘引用：旧窗 closed 时身份不匹配，不会回收随后的新窗
    old.destroy();
    const win = this.createWindow(target);
    this.host.directives.resetForWindow();
    this.attachWindow(win);
    this.currentModelId = target;
    this.state = rememberPetModel(this.host.deps.userDataDir, this.state, target);
    return true;
  }
  private createWindow(modelId: string): PetWindowLike {
    const factory: NonNullable<PetWindowLifecycleHost['deps']['createWindow']> =
      this.host.deps.createWindow ??
      ((boot, state, id) => createPetWindow(boot, state, id) as unknown as PetWindowLike);
    return factory(this.host.deps.boot, this.state, modelId);
  }
  /** 绑定穿透滞回、右键菜单、悬停轮询（新建/换模型共用） */
  private attachWindow(win: PetWindowLike): void {
    this.win = win;
    this.contentRect.reset();
    this.windowGeneration += 1;
    this.host.approach.reset();
    this.host.roaming.attachWindow(win, this.windowGeneration);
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
      logPetRendererGone(this.host.deps.userDataDir, details);
      void this.close('crash');
    });
    win.on('closed', () => this.handleClosed(win));
    this.hoverPoller.start(win);
    this.host.runtime.onWindowAttached(win);
    this.host.roaming.onWindowAttached();
  }
  /** 用户/UI 关闭：持久化位置后关窗；'closed' 事件里回收并唤回主窗 */
  async close(reason: PetCloseReason = 'user'): Promise<void> {
    if (reason === 'user') markPetFirstRunClosedByUser(this.host.deps.userDataDir);
    const win = this.win;
    if (!win || win.isDestroyed()) {
      this.resetAfterClose();
      return;
    }
    this.stopMotionForLifecycle('close');
    this.state = persistPetBounds(this.host.deps.userDataDir, this.state, win);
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
  reportHitProxy(raw: unknown): void { this.hoverPoller.reportHitProxy(raw); }
  reportContentRect(raw: unknown): void { this.contentRect.update(raw); }
  /** 渲染层右键：发送方校验后弹菜单；弹前强制可交互（穿透态菜单收不到点击） */
  requestMenu(): void {
    const win = this.win;
    if (!win || win.isDestroyed()) return;
    this.host.roaming.stopAllForUserTakeover('menu');
    this.controller?.force(false);
    this.host.showMenu(win);
  }
  /** 双击角色 / 关宠：唤回并聚焦主窗（最小化先还原）；可携带站内深链 */
  focusMain(path?: string): void {
    this.host.roaming.stopAllForUserTakeover('focus-main');
    focusMainWindow(this.host.deps.getMainWindow(), path);
  }
  /** 菜单/私聊等用户接管：抢占全部桌宠移动（拖拽/抛掷/坐边/转场/漫游）。 */
  takeoverMotion(roamReason: string): void { this.host.roaming.stopAllForUserTakeover(roamReason); }
  /** v6.4 M1：桌宠窗口矩形（私聊窗首次打开的锚点）；未开返回 null */
  getBounds(): { x: number; y: number; width: number; height: number } | null {
    const win = this.win;
    return win && !win.isDestroyed() ? win.getBounds() : null;
  }
  /**
   * 主窗 close 事件拦截：桌宠存活且非应用退出时 → 隐藏主窗。
   * 返回 true 表示已拦截。
   */
  handleMainClose(event: { preventDefault(): void }): boolean {
    if (this.quitting || !this.isOpen()) return false;
    event.preventDefault();
    this.host.deps.getMainWindow()?.hide();
    return true;
  }
  /** 应用退出前调用：置位（后续不再唤主窗）+ 持久化 + 立即销毁桌宠 */
  prepareQuit(): void {
    this.quitting = true;
    this.stopMotionForLifecycle('quit');
    const win = this.win;
    if (win && !win.isDestroyed()) {
      this.state = persistPetBounds(this.host.deps.userDataDir, this.state, win);
      win.destroy();
    }
    this.resetAfterClose('quit');
    this.host.approach.dispose();
    this.host.roaming.dispose();
  }
  private setClickThrough(value: boolean): void {
    this.state.clickThrough = value;
    savePetState(this.host.deps.userDataDir, this.state);
    this.controller?.force(value); // 立即生效并清滞回计时
  }
  toggleClickThrough(): void { this.setClickThrough(!this.state.clickThrough); }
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
    this.host.deps.onLocalStop?.(`pet_motion_${reason}`);
    this.host.roaming.stopForLifecycle(reason);
  }
  private resetAfterClose(reason: PetCloseReason | null = null): void {
    // 渲染层崩溃/直接关窗可能来不及 dragEnd：清掉主进程单例锚点与速度采样。
    this.contentRect.reset();
    this.stopMotionForLifecycle('close');
    this.host.roaming.releaseAnchorPause();
    this.modelSwitch.cancel(); // 关窗后不得再走超时重建
    this.host.directives.resetForWindow();
    this.modelSwapGeneration += 1;
    this.host.approach.resetAttention();
    this.host.directives.cancelPending(); // v6.3 M1：未完成指令以 aborted 结束
    this.host.runtime.reset();
    this.hoverPoller.stop();
    this.controller?.dispose();
    this.controller = null;
    this.win = null;
    this.host.approach.resetAfterClose();
    this.host.roaming.onWindowClosed();
    this.windowGeneration += 1;
    this.host.roaming.detachWindow(this.windowGeneration);
    this.pendingCloseReason = null;
    broadcastPetOpen(this.host.deps.getMainWindow(), false, reason);
  }
}
