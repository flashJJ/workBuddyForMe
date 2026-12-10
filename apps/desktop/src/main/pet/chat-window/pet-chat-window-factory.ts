/**
 * v6.5 M2：私聊窗创建工厂（URL、窗口选项、真实 BrowserWindow）。
 *
 * 从 manager 抽出以控制单文件行数；窗口身份仍由主进程 BrowserWindow 实例决定。
 */
import { BrowserWindow, shell } from 'electron';
import type { BrowserWindowConstructorOptions } from 'electron';
import { PET_CHAT_WINDOW_HOST } from '@wbfm/shared/pet';
import { DEV_SERVER_URL, resolvePreloadPath } from '../../config';
import type { WindowBootInfo } from '../../window';
import type { PetChatNavigateEvent } from './navigation/pet-chat-navigation';
import { loadWithDevRetry } from '../../wait-for-server';
import {
  PET_CHAT_WINDOW_MIN_HEIGHT,
  PET_CHAT_WINDOW_MIN_WIDTH,
  type PetChatWindowBounds,
} from './pet-chat-window-state';

interface PetChatWebContentsLike {
  send(channel: string, payload?: unknown): void;
  setWindowOpenHandler(handler: (details: { url: string }) => { action: 'deny' }): void;
  on(event: 'did-finish-load', cb: () => void): unknown;
  on(event: 'will-frame-navigate', cb: (event: PetChatNavigateEvent) => void): unknown;
}

/** 私聊窗只需要这些能力，便于单测替身（不依赖真实 Electron 实例） */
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
  setBounds(bounds: PetChatWindowBounds): void;
  setAlwaysOnTop(flag: boolean, level?: 'floating'): void;
  once(event: 'ready-to-show', cb: () => void): unknown;
  on(event: 'closed' | 'moved' | 'resized', cb: () => void): unknown;
}

/** 私聊窗地址：host 只是布局提示，身份由主进程窗口实例决定 */
export function buildPetChatUrl(boot: WindowBootInfo | null): string {
  const base = (boot?.url ?? DEV_SERVER_URL).replace(/\/+$/, '');
  return `${base}/chat?pet=1&host=${PET_CHAT_WINDOW_HOST}`;
}

/** 组装窗口选项（导出便于对安全开关与置顶层做单测） */
export function buildPetChatWindowOptions(
  deps: { boot: WindowBootInfo | null },
  bounds: PetChatWindowBounds,
  pinned = false,
): BrowserWindowConstructorOptions {
  const additionalArguments: string[] = [];
  if (deps.boot?.token) {
    additionalArguments.push(`--wbfm-token=${deps.boot.token}`);
    additionalArguments.push(`--wbfm-base-url=${deps.boot.url}`);
  }
  return {
    ...bounds,
    minWidth: PET_CHAT_WINDOW_MIN_WIDTH,
    minHeight: PET_CHAT_WINDOW_MIN_HEIGHT,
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
    alwaysOnTop: pinned,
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

/** 默认工厂：真实 BrowserWindow + 外链交系统浏览器 */
export function defaultCreateWindow(isDev: boolean) {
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
    return win;
  };
}
