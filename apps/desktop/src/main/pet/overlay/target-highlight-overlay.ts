/**
 * v7.9 Task 6：全屏桌面目标框控制器（独立隔离层，不接线、不消费输入）。
 * 透明、无边框、点击穿透、不抢焦点、跳过任务栏的独立窗口覆盖调用方传入的目标显示器 bounds；
 * 只通过受控静态页面显示目标框，不接受用户窗口标题/文本/路径/句柄/PID 等内容。
 */
import { BrowserWindow, type BrowserWindowConstructorOptions } from 'electron';
import {
  resolveTargetHighlightState,
  type TargetHighlightRectDip,
  type TargetHighlightState,
} from './target-highlight-contract';
import { buildTargetHighlightDataUrl } from './target-highlight-html';

export interface TargetHighlightWindowLike {
  setBounds(bounds: TargetHighlightRectDip): void;
  setIgnoreMouseEvents(ignore: boolean): void;
  setAlwaysOnTop(flag: boolean, level?: string): void;
  loadURL(url: string): Promise<unknown> | void;
  showInactive(): void;
  hide(): void;
  close(): void;
  isDestroyed(): boolean;
}

export interface TargetHighlightOverlayOptions {
  /** 测试注入：窗口工厂（默认真实 BrowserWindow） */
  createWindow?: (options: BrowserWindowConstructorOptions) => TargetHighlightWindowLike;
  log?: (message: string, error: unknown) => void;
}

export interface TargetHighlightOverlay {
  /** 展示/更新目标框；null 等同 clear；返回是否接受该状态（非法/异常返回 false 并隐藏）。 */
  update(state: TargetHighlightState | null): boolean;
  /** 隐藏窗口（幂等，不销毁窗口） */
  clear(): void;
  /** 关闭并释放窗口（幂等；后续 update 会安全重建） */
  close(): void;
  isVisible(): boolean;
}

const WINDOW_TITLE = 'Target Highlight';

/** 窗口安全参数纯构造函数（供单测断言）。 */
export function buildTargetHighlightWindowOptions(
  bounds: TargetHighlightRectDip,
): BrowserWindowConstructorOptions {
  return {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    show: false,
    title: WINDOW_TITLE,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      devTools: false,
      spellcheck: false,
    },
  };
}

const defaultCreateWindow = (options: BrowserWindowConstructorOptions): TargetHighlightWindowLike =>
  new BrowserWindow(options);

export function createTargetHighlightOverlay(
  options: TargetHighlightOverlayOptions = {},
): TargetHighlightOverlay {
  const createWindow = options.createWindow ?? defaultCreateWindow;
  const log = options.log ?? ((message: string, error: unknown) => console.error(message, error));

  let win: TargetHighlightWindowLike | null = null;
  let visible = false;

  const report = (error: unknown): void => {
    try {
      log('[wbfm] 桌面目标框降级:', error);
    } catch {
      // 日志失败不得外抛
    }
  };

  const isDestroyed = (target: TargetHighlightWindowLike): boolean => {
    try {
      return target.isDestroyed();
    } catch {
      return true;
    }
  };

  const applyWindowSafety = (target: TargetHighlightWindowLike): void => {
    target.setIgnoreMouseEvents(true);
    target.setAlwaysOnTop(true, 'screen-saver');
  };

  const ensureWindow = (bounds: TargetHighlightRectDip): TargetHighlightWindowLike => {
    if (win && !isDestroyed(win)) return win;
    win = null;
    const created = createWindow(buildTargetHighlightWindowOptions(bounds));
    win = created;
    applyWindowSafety(created);
    return created;
  };

  const hideWindow = (): void => {
    const current = win;
    const wasVisible = visible;
    visible = false;
    if (!current) return;
    if (isDestroyed(current)) {
      win = null;
      return;
    }
    if (!wasVisible) return;
    try {
      current.hide();
    } catch (error) {
      report(error);
    }
  };

  const clear = (): void => {
    try {
      hideWindow();
    } catch (error) {
      visible = false;
      report(error);
    }
  };

  const close = (): void => {
    try {
      visible = false;
      const current = win;
      win = null;
      if (!current || isDestroyed(current)) return;
      current.close();
    } catch (error) {
      report(error);
    }
  };

  const update = (state: TargetHighlightState | null): boolean => {
    try {
      if (state === null) {
        hideWindow();
        return true;
      }
      const resolution = resolveTargetHighlightState(state);
      if (resolution.status === 'invalid') {
        hideWindow();
        return false;
      }
      if (resolution.status === 'hidden') {
        hideWindow();
        return true;
      }

      const window = ensureWindow(resolution.displayBoundsDip);
      window.setBounds(resolution.displayBoundsDip);
      applyWindowSafety(window);
      const loaded = window.loadURL(buildTargetHighlightDataUrl(resolution.view));
      if (loaded && typeof (loaded as Promise<unknown>).then === 'function') {
        void (loaded as Promise<unknown>).catch((error: unknown) => report(error));
      }
      window.showInactive();
      visible = true;
      return true;
    } catch (error) {
      visible = false;
      const current = win;
      if (current && !isDestroyed(current)) {
        try {
          current.hide();
        } catch {
          // 降级隐藏失败时保持静默
        }
      }
      report(error);
      return false;
    }
  };

  return {
    update,
    clear,
    close,
    isVisible(): boolean {
      if (!visible) return false;
      const current = win;
      if (!current || isDestroyed(current)) return false;
      return true;
    },
  };
}
