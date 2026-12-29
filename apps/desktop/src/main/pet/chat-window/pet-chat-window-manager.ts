/**
 * v6.5 M2：桌宠私聊独立窗管理器。
 *
 * 负责窗口生命周期（创建/复用/关闭/回退）、拖动贴边、多屏位置记忆与启动恢复；
 * 驻留状态（置顶/静音）与落盘在 residency，语音出口仲裁与跨窗消息同步不在这里。
 */
import { screen } from 'electron';
import type { BrowserWindowConstructorOptions } from 'electron';
import {
  PET_CHAT_REQUEST_CHANNEL,
  isPetChatPromptKey,
  type PetChatPromptKey,
  type PetChatWindowState,
} from '@wbfm/shared/pet';
import type { WindowBootInfo } from '../../window';
import type { MainWindowLike } from '../pet-types';
import { focusMainWindow } from '../lifecycle/pet-lifecycle-helpers';
import {
  loadPetChatWindowState,
  resolvePetChatWindowBounds,
  savePetChatWindowState,
  type PetChatWindowBounds,
  type PetChatWorkArea,
} from './pet-chat-window-state';
import { registerPetChatNavigation } from './navigation/pet-chat-navigation';
import { PetChatWindowResidency } from './pet-chat-window-residency';
import { PetChatWindowFrame } from './manager/pet-chat-window-frame';
import {
  buildPetChatUrl,
  buildPetChatWindowOptions,
  defaultCreateWindow,
  type PetChatWindowLike,
} from './pet-chat-window-factory';

export { buildPetChatUrl, buildPetChatWindowOptions };
export type { PetChatWindowLike };

export interface PetChatWindowManagerDeps {
  userDataDir: string;
  /** 生产托管服务信息（url + 一次性 token）；开发态传 null */
  boot: WindowBootInfo | null;
  isDev: boolean;
  getMainWindow: () => MainWindowLike | null;
  /** 首次打开的锚点（桌宠窗口矩形）；桌宠未开返回 null */
  getAnchorBounds?: () => PetChatWindowBounds | null;
  getWorkAreas?: () => PetChatWorkArea[];
  /** 测试注入窗口工厂；默认 Electron BrowserWindow */
  createWindow?: (options: BrowserWindowConstructorOptions, url: string) => PetChatWindowLike;
  /** 私聊窗关闭/崩溃后的清理（M2：释放语音出口） */
  onClosed?: () => void;
}

export class PetChatWindowManager {
  private win: PetChatWindowLike | null = null;
  private quitting = false;
  private loaded = false;
  private pendingPromptKey: PetChatPromptKey | null = null;
  /** 主窗关闭级联监听只挂一次（manager 可能早于主窗创建） */
  private mainCloseHooked = false;
  /** v6.5 M2 驻留状态与 v2 落盘 */
  private readonly residency: PetChatWindowResidency;
  /** v6.5 M2 几何落盘跟踪与拖动结束吸附调度 */
  private readonly frame: PetChatWindowFrame;

  constructor(private readonly deps: PetChatWindowManagerDeps) {
    this.frame = new PetChatWindowFrame({
      window: () => this.win,
      workAreas: () => this.workAreas(),
      persist: () => this.residency.persist(false),
      isQuitting: () => this.quitting,
    });
    this.residency = new PetChatWindowResidency(deps.userDataDir, {
      window: () => this.win,
      bounds: () => this.frame.currentBounds(),
      applyBounds: (bounds) => this.frame.applyBounds(bounds),
      workAreas: () => this.workAreas(),
    });
  }

  isOpen(): boolean {
    return Boolean(this.win && !this.win.isDestroyed());
  }

  /** 打开/聚焦私聊窗；promptKey 只预填草稿，创建失败回退主窗 */
  async open(promptKey?: PetChatPromptKey): Promise<boolean> {
    try {
      this.hookMainClose();
      if (this.isOpen()) {
        this.reveal(this.win!);
        this.deliver(promptKey);
        return true;
      }
      const state = this.residency.load();
      const bounds = resolvePetChatWindowBounds(
        state,
        this.workAreas(),
        this.deps.getAnchorBounds?.() ?? null,
      );
      const win = this.createWindow(bounds);
      this.win = win;
      this.loaded = false;
      this.pendingPromptKey = promptKey ?? null;
      this.attach(win);
      return true;
    } catch (error) {
      console.error('[wbfm] 私聊窗创建失败，回退主窗 /chat?pet=1:', error);
      this.focusMain('/chat?pet=1');
      return false;
    }
  }

  /** 只关闭私聊窗：不退出应用、不关闭桌宠；关闭即表示下次不再自动恢复（退出流程不覆盖 openOnLaunch） */
  close(): void {
    if (!this.quitting) this.residency.persist(false);
    const win = this.win;
    if (!win || win.isDestroyed()) return;
    win.close();
  }

  /** 最小化私聊窗（标题栏按钮） */
  minimize(): void {
    const win = this.win;
    if (win && !win.isDestroyed()) win.minimize();
  }

  /** 回到工作台：聚焦主窗，私聊窗保留 */
  focusMain(path?: string): void {
    focusMainWindow(this.deps.getMainWindow(), path);
  }

  /** 应用退出前：落盘（开着则标记启动恢复）并立即销毁，避免阻塞 before-quit */
  prepareQuit(): void {
    this.quitting = true;
    this.residency.persist(this.isOpen());
    this.frame.clearTimers();
    const win = this.win;
    this.win = null;
    if (win && !win.isDestroyed()) win.destroy();
  }

  /** IPC 判定用：sender 是否为当前私聊窗 */
  isSender(sender: unknown): boolean {
    return Boolean(this.win && !this.win.isDestroyed() && sender === this.win.webContents);
  }

  /** v6.4 M2：当前私聊窗 webContents（语音出口判定）；未开返回 null */
  getWebContents(): unknown | null {
    const win = this.win;
    return win && !win.isDestroyed() ? win.webContents : null;
  }

  /** v6.5 M2：窗口状态快照（get-state） */
  getState(): PetChatWindowState {
    return this.residency.getState();
  }

  /** v7.67 M2：当前私聊窗 DIP bounds（观察采集遮罩用）；未开返回 null */
  getBounds(): { x: number; y: number; width: number; height: number } | null {
    const win = this.win;
    return win && !win.isDestroyed() ? win.getBounds() : null;
  }

  /** v6.5 M2：置顶开关（floating 层级，不与桌宠 screen-saver 抢） */
  setPinned(pinned: boolean): PetChatWindowState {
    return this.residency.setPinned(pinned);
  }

  /** v6.5 M2：窗口级静音只记忆；播报门控在 M3，不写全局设置 */
  setMuted(muted: boolean): PetChatWindowState {
    return this.residency.setMuted(muted);
  }

  /** v6.5 M2：重置到主工作区右侧居中（默认尺寸）并落盘 */
  resetPosition(): PetChatWindowState {
    return this.residency.resetPosition();
  }

  /** v6.5 M2：启动恢复——仅上次退出时窗口开着才打开；失败清标记、静默跳过 */
  async restoreOnLaunch(): Promise<void> {
    if (this.isOpen()) return;
    const state = loadPetChatWindowState(this.deps.userDataDir);
    if (!state?.openOnLaunch) return;
    if (await this.open()) return;
    savePetChatWindowState(this.deps.userDataDir, { ...state, openOnLaunch: false });
  }

  private createWindow(bounds: PetChatWindowBounds): PetChatWindowLike {
    const url = buildPetChatUrl(this.deps.boot);
    const factory = this.deps.createWindow ?? defaultCreateWindow(this.deps.isDev);
    const win = factory(buildPetChatWindowOptions(this.deps, bounds, this.residency.isPinned), url);
    this.frame.track(bounds, win);
    return win;
  }

  private attach(win: PetChatWindowLike): void {
    win.once('ready-to-show', () => {
      if (this.quitting || this.win !== win || win.isDestroyed()) return;
      win.show();
      this.frame.markSettled(win);
    });
    win.on('closed', () => {
      if (this.win !== win) return;
      this.win = null;
      this.loaded = false;
      this.pendingPromptKey = null;
      this.frame.reset();
      this.deps.onClosed?.();
    });
    win.on('moved', () => this.frame.handleMove(win));
    win.on('resized', () => void this.frame.handleGeometryChange(win));
    win.webContents.on('did-finish-load', () => {
      if (this.win !== win) return;
      this.loaded = true;
      const key = this.pendingPromptKey;
      this.pendingPromptKey = null;
      if (key) win.webContents.send(PET_CHAT_REQUEST_CHANNEL, key);
    });
    registerPetChatNavigation(win.webContents, this.deps.boot, (path) => this.focusMain(path));
  }

  private reveal(win: PetChatWindowLike): void {
    if (win.isMinimized()) win.restore();
    win.show(); win.focus();
  }

  private deliver(promptKey?: PetChatPromptKey): void {
    if (!promptKey || !isPetChatPromptKey(promptKey)) return;
    const win = this.win;
    if (!win || win.isDestroyed()) return;
    if (this.loaded) win.webContents.send(PET_CHAT_REQUEST_CHANNEL, promptKey);
    else this.pendingPromptKey = promptKey;
  }

  private workAreas(): PetChatWorkArea[] {
    if (this.deps.getWorkAreas) return this.deps.getWorkAreas();
    // v7.70：标记主屏，避免 getAllDisplays 顺序不保证时把副屏当主屏夹取
    const primaryId = screen.getPrimaryDisplay?.()?.id;
    return screen.getAllDisplays().map((display) => ({
      ...display.workArea,
      ...(display.id === primaryId ? { isPrimary: true } : {}),
    }));
  }

  /** 主窗关闭时级联关闭私聊窗，保证 window-all-closed 能退出 */
  private hookMainClose(): void {
    if (this.mainCloseHooked) return;
    const main = this.deps.getMainWindow();
    if (!main?.once) return;
    this.mainCloseHooked = true;
    main.once('closed', () => this.close());
  }
}
