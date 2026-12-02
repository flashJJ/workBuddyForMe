/**
 * v6.4 M1：桌宠私聊独立窗管理器。
 *
 * 只负责窗口生命周期（创建/复用/关闭/回退）与位置记忆；
 * 语音出口仲裁（M2）与跨窗消息同步（M3）不在这里。
 */
import { BrowserWindow, screen, shell } from 'electron';
import type { BrowserWindowConstructorOptions } from 'electron';
import { PET_CHAT_REQUEST_CHANNEL, PET_CHAT_WINDOW_HOST, isPetChatPromptKey, type PetChatPromptKey } from '@wbfm/shared/pet';
import { DEV_SERVER_URL, resolvePreloadPath } from '../../config';
import type { WindowBootInfo } from '../../window';
import { loadWithDevRetry } from '../../wait-for-server';
import type { MainWindowLike } from '../pet-types';
import { focusMainWindow } from '../lifecycle/pet-lifecycle-helpers';
import {
  loadPetChatWindowState,
  resolvePetChatWindowBounds,
  savePetChatWindowState,
  type PetChatWindowBounds,
  type PetChatWorkArea,
} from './pet-chat-window-state';
import { PetChatWindowGeometry } from './pet-chat-window-geometry';

interface PetChatWebContentsLike {
  send(channel: string, payload?: unknown): void;
  setWindowOpenHandler(handler: (details: { url: string }) => { action: 'deny' }): void;
  on(event: 'did-finish-load', cb: () => void): unknown;
}

export interface PetChatWindowLike {
  webContents: PetChatWebContentsLike;
  isDestroyed(): boolean;
  isMinimized(): boolean;
  restore(): void;
  show(): void;
  focus(): void;
  minimize(): void;
  close(): void;
  destroy(): void;
  getBounds(): PetChatWindowBounds;
  once(event: 'ready-to-show', cb: () => void): unknown;
  on(event: 'closed' | 'moved' | 'resized', cb: () => void): unknown;
}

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

/** 私聊窗地址：host 只是布局提示，身份由主进程窗口实例决定 */
export function buildPetChatUrl(boot: WindowBootInfo | null): string {
  const base = (boot?.url ?? DEV_SERVER_URL).replace(/\/+$/, '');
  return `${base}/chat?pet=1&host=${PET_CHAT_WINDOW_HOST}`;
}

/** 组装窗口选项（导出便于对安全开关做单测） */
export function buildPetChatWindowOptions(
  deps: Pick<PetChatWindowManagerDeps, 'boot'>,
  bounds: PetChatWindowBounds,
): BrowserWindowConstructorOptions {
  const additionalArguments: string[] = [];
  if (deps.boot?.token) {
    additionalArguments.push(`--wbfm-token=${deps.boot.token}`);
    additionalArguments.push(`--wbfm-base-url=${deps.boot.url}`);
  }
  return {
    ...bounds,
    minWidth: 360,
    minHeight: 480,
    show: false,
    frame: false,
    transparent: false,
    roundedCorners: true,
    resizable: true,
    maximizable: false,
    fullscreenable: false,
    minimizable: true,
    backgroundColor: '#0f1115',
    title: '和她说',
    alwaysOnTop: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: resolvePreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      additionalArguments,
    },
  };
}

export class PetChatWindowManager {
  private win: PetChatWindowLike | null = null;
  private quitting = false;
  private loaded = false;
  private pendingPromptKey: PetChatPromptKey | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  /** 几何落盘跟踪：只记用户增量，系统外扩不进文件 */
  private readonly geometry = new PetChatWindowGeometry();
  /** 主窗关闭级联监听只挂一次（manager 可能早于主窗创建） */
  private mainCloseHooked = false;

  constructor(private readonly deps: PetChatWindowManagerDeps) {}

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
      const bounds = resolvePetChatWindowBounds(
        loadPetChatWindowState(this.deps.userDataDir),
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

  /** 只关闭私聊窗：不退出应用、不关闭桌宠 */
  close(): void {
    this.flushBounds();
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

  /** 应用退出前：落盘并立即销毁，避免阻塞 before-quit */
  prepareQuit(): void {
    this.quitting = true;
    this.flushBounds();
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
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

  private createWindow(bounds: PetChatWindowBounds): PetChatWindowLike {
    const url = buildPetChatUrl(this.deps.boot);
    const factory = this.deps.createWindow ?? defaultCreateWindow(this.deps.isDev);
    const win = factory(buildPetChatWindowOptions(this.deps, bounds), url);
    this.geometry.start(bounds, win);
    return win;
  }

  private attach(win: PetChatWindowLike): void {
    win.once('ready-to-show', () => {
      if (this.quitting || this.win !== win || win.isDestroyed()) return;
      win.show();
      this.geometry.markSettled(win, () => this.win === win && !this.quitting);
    });
    win.on('closed', () => {
      if (this.win !== win) return;
      this.win = null;
      this.loaded = false;
      this.pendingPromptKey = null;
      this.geometry.reset();
      this.deps.onClosed?.();
    });
    win.on('moved', () => this.handleGeometryChange(win));
    win.on('resized', () => this.handleGeometryChange(win));
    win.webContents.on('did-finish-load', () => {
      if (this.win !== win) return;
      this.loaded = true;
      const key = this.pendingPromptKey;
      this.pendingPromptKey = null;
      if (key) win.webContents.send(PET_CHAT_REQUEST_CHANNEL, key);
    });
  }

  private reveal(win: PetChatWindowLike): void {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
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
    return screen.getAllDisplays().map((display) => display.workArea);
  }

  /** 主窗关闭时级联关闭私聊窗，保证 window-all-closed 能退出 */
  private hookMainClose(): void {
    if (this.mainCloseHooked) return;
    const main = this.deps.getMainWindow();
    if (!main?.once) return;
    this.mainCloseHooked = true;
    main.once('closed', () => this.close());
  }

  /** 用户拖动/缩放：只把这次增量叠加到落盘值，系统外扩不进落盘 */
  private handleGeometryChange(win: PetChatWindowLike): void {
    if (this.geometry.handleChange(win)) this.scheduleSave();
  }

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flushBounds();
    }, 400);
  }

  private flushBounds(): void {
    const win = this.win;
    if (!win || win.isDestroyed()) return;
    const { x, y, width, height } = this.geometry.current(win);
    if (![x, y, width, height].every((value) => Number.isFinite(value))) return;
    savePetChatWindowState(this.deps.userDataDir, { x, y, width, height });
  }
}

/** 默认工厂：真实 BrowserWindow + 外链交系统浏览器 */
function defaultCreateWindow(isDev: boolean) {
  return (options: BrowserWindowConstructorOptions, url: string): PetChatWindowLike => {
    const win = new BrowserWindow(options);
    win.webContents.setWindowOpenHandler(({ url: target }) => {
      if (target.startsWith('http://') || target.startsWith('https://')) {
        void shell.openExternal(target);
      }
      return { action: 'deny' };
    });
    if (isDev) loadWithDevRetry(win, url);
    else void win.loadURL(url);
    return win as unknown as PetChatWindowLike;
  };
}
