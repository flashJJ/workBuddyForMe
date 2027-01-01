/**
 * 桌宠管理的注入接口类型（v1.1 M2 从 pet-manager 抽出，定义零改动）。
 * Electron API 全部经这些结构化接口注入，核心逻辑可纯单测。
 */
import type { WindowBootInfo } from '../window';
import type { PetState, Rect } from './pet-state';
import type { CursorPoint } from './pet-window';
import type { PetDragWindow } from './pet-drag-controller';
import type { PetHoverWindow } from './pet-hover-poller';
import type { ShowPetContextMenu } from './pet-menu';
import type { WindowEdge } from '../pet-sit/win32-windows';
import type { WindowAnchorObservation } from '../pet-sit/window-anchor/contracts';
import type { DipRect, MonitorGeometry } from '../pet-sit/window-anchor-types';
import type { PetRoamingSignalSource } from './roaming/pet-roaming-signals';
import type { TargetHighlightOverlay } from './overlay/target-highlight-overlay';
import type { RoamSnapshot, RoamStartOptions } from './motion/pet-roaming';
import type { PetContentInsets } from './motion/bounds/pet-content-insets';
import type { PetSitWindow } from '../pet-sit/pet-sit-controller';
import type { PetRoamingSignalSnapshot } from '@wbfm/shared/pet';
import type { MotionStopReason } from './motion/pet-window-motion-arbiter';

export interface PetWebContentsLike {
  on(channel: string, cb: (...args: unknown[]) => void): unknown;
  send(channel: string, ...args: unknown[]): void;
}

interface SystemMenuEventLike {
  preventDefault(): void;
}

export interface PetWindowLike extends PetHoverWindow, PetDragWindow {
  webContents: PetWebContentsLike;
  setIgnoreMouseEvents(ignore: boolean, options?: { forward?: boolean }): void;
  setPosition(x: number, y: number): void;
  /** v5.6：连续缩放/透明度（真实 BrowserWindow 可用；测试可缺省） */
  setBounds?(bounds: { x: number; y: number; width: number; height: number }): void;
  setOpacity?(opacity: number): void;
  /**
   * - closed/move：生命周期与系统拖拽移动；
   * - system-context-menu：在非客户区（-webkit-app-region:drag 身体盒）右键时触发，
   *   preventDefault 阻止系统菜单后弹自定义菜单（drag 区收不到 DOM contextmenu）。
   */
  on(
    event: 'closed' | 'move' | 'system-context-menu',
    cb: (event?: SystemMenuEventLike) => void,
  ): unknown;
  once?(event: 'closed', cb: () => void): unknown;
  getBounds(): { x: number; y: number; width: number; height: number };
  close(): void;
  destroy(): void;
}

export interface MainWindowLike {
  webContents: { send(channel: string, ...args: unknown[]): void };
  isDestroyed?(): boolean;
  isMinimized(): boolean;
  restore(): void;
  show(): void;
  hide(): void;
  focus(): void;
  /** v6.4 M1：私聊窗级联关闭监听（真实 BrowserWindow 可用；测试可缺省） */
  once?(event: 'closed', cb: () => void): unknown;
}

export interface PetManagerDeps {
  userDataDir: string;
  boot: WindowBootInfo | null;
  getMainWindow: () => MainWindowLike | null;
  /** 测试注入窗口工厂；默认真实 createPetWindow */
  createWindow?: (
    boot: WindowBootInfo | null,
    state: PetState,
    modelId: string | undefined,
  ) => PetWindowLike;
  /** 测试注入右键菜单；默认 Electron Menu 弹出 */
  showContextMenu?: ShowPetContextMenu;
  /** 测试注入：当前全局光标（DIP），默认 Electron screen.getCursorScreenPoint */
  getCursor?: () => CursorPoint;
  /** 测试注入：窗口所在工作区，默认 Electron screen.getDisplayMatching(bounds).workArea */
  getWorkArea?: (bounds: Rect) => Rect | null;
  /** 测试注入：显示器完整 bounds（任务栏判定），默认 screen.getDisplayMatching(bounds).bounds */
  getDisplayBounds?: (bounds: Rect) => Rect | null;
  /** v7.7：复用桌面控制通道的显示几何快照；缺失时空间注意力降级。 */
  getDisplayGeometry?: () => import('@wbfm/shared/schemas').DisplayGeometrySnapshot;
  getWindowDisplayId?: (bounds: Rect) => string;
  /** 测试注入：可坐窗口列表（DIP），默认 koffi/Win32；非 Windows 返回空（仅拖拽落点初始枚举） */
  listWindows?: () => WindowEdge[];
  /** v7.11 Task 2：窗口锚点注入（缺省走生产 Win32 观测 / Electron 显示器几何） */
  probeWindowAnchor?: (hwnd: number) => WindowAnchorObservation | null;
  readWindowAnchorRect?: (hwnd: number) => DipRect | null;
  resolveAnchorMonitor?: (rectDip: DipRect) => MonitorGeometry | null;
  /** 测试注入：轮询定时器（默认 setInterval/clearInterval） */
  setInterval?: typeof setInterval;
  clearInterval?: typeof clearInterval;
  /** v5.6：在场采样注入（默认 powerMonitor）；测试用 */
  getIdleSeconds?: () => number;
  isLocked?: () => boolean;
  /** v7.8 Task 6：漫游暂停信号源注入（默认 powerMonitor + Win32 检测）；测试用 */
  roamingSignals?: PetRoamingSignalSource;
  /** v7.9 Task 5/6 P2：只读到达前复核（可选；未注入时保持旧行为）。 */
  reobserveTarget?: import('./approach/approach-reobserve').ApproachReobserveFn;
  /** v7.9 Task 6：全屏桌面目标框（测试注入；缺省首次显示时创建真实透明窗口）。 */
  targetHighlightOverlay?: TargetHighlightOverlay;
  now?: () => number;
  /** 测试注入：换模型回执超时（默认全局 setTimeout/clearTimeout） */
  setTimeout?: typeof setTimeout;
  clearTimeout?: typeof clearTimeout;
  /** v7.10 Task 5：pet 急停/移动停止/关窗时同步本地 stop epoch（input 队列/写守卫同一代际） */
  onLocalStop?: (reason: string) => void;
  /** v7.12：桌宠第一人称征询通过后打开小剧场（由 index 注入 StageManager） */
  openStage?: (target?: import('../tray/app-tray').TrayStageTarget) => void;
}

/** ARC-07 阶段 1：PetManager 注入给 PetRoamingFacade 的宿主回调（窗口/游标/尺寸/本地停止与 approach 判定）。 */
export interface PetRoamingFacadeHost {
  deps: PetManagerDeps;
  getWindow(): PetWindowLike | null;
  getWindowGeneration(): number;
  isOpen(): boolean;
  getCursor(): CursorPoint;
  persist(win: PetDragWindow | PetSitWindow): void;
  forceInteractive(): void;
  getFixedSize(): { width: number; height: number };
  getContentInsets(): PetContentInsets | null;
  onRoamStateChange(snapshot: RoamSnapshot): void;
  cancelDirectiveForRoam(): void;
  canStartRoam(): boolean;
  isApproachMovementActive(): boolean;
}

/** ARC-07 阶段 2：PetManager 注入给 PetApproachFacade 的宿主回调（窗口/代际/尺寸/隐私/漫游门面）。 */
export interface PetApproachFacadeHost {
  deps: PetManagerDeps;
  getWindow(): PetWindowLike | null;
  getWindowGeneration(): number;
  isOpen(): boolean;
  getBounds(): { x: number; y: number; width: number; height: number } | null;
  getPetSize(): { width: number; height: number };
  isPrivacyActive(): boolean;
  /** 结构化依赖（避免 pet-types → facade → motion → pet-types 形成类型环）。 */
  roaming: {
    readSignals(): PetRoamingSignalSnapshot;
    subscribeSignals(listener: () => void): () => void;
    refreshSignals(): void;
    startRoam(options: RoamStartOptions): boolean;
    stopRoam(reason?: string): void;
  };
}

/** ARC-07 阶段 2：PetManager 注入给 PetDirectiveFacade 的宿主回调（窗口/打开状态/当前模型）。 */
export interface PetDirectiveFacadeHost {
  getWindow(): PetWindowLike | null;
  isOpen(): boolean;
  getCurrentModelId(): string;
}

/** ARC-07 阶段 3：PetManager 注入给 PetWindowLifecycle 的宿主回调（各门面/运行时/菜单的结构化依赖）。 */
export interface PetWindowLifecycleHost {
  deps: PetManagerDeps;
  roaming: {
    attachWindow(win: PetWindowLike, generation: number): void;
    onWindowAttached(): void;
    onWindowClosed(): void;
    releaseAnchorPause(): void;
    detachWindow(generation: number): void;
    stopForLifecycle(reason: MotionStopReason): void;
    stopAllForUserTakeover(roamReason: string): void;
    dispose(): void;
  };
  approach: {
    reset(reason?: string): void;
    resetAttention(): void;
    resetAfterClose(): void;
    clearExternalAttentionTarget(): void;
    dispose(): void;
  };
  directives: {
    resetForWindow(): void;
    beginModelSwap(target: string): void;
    finishModelSwap(): void;
    cancelPending(): void;
  };
  runtime: { onWindowAttached(win: PetWindowLike): void; reset(): void };
  showMenu(win: PetWindowLike): void;
}
