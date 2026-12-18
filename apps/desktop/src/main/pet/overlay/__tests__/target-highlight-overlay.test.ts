import { describe, expect, it } from 'vitest';
import type { BrowserWindowConstructorOptions } from 'electron';
import type { TargetHighlightRectDip, TargetHighlightState } from '../target-highlight-contract';
import {
  createTargetHighlightOverlay,
  type TargetHighlightWindowLike,
} from '../target-highlight-overlay';

const DISPLAY = { x: 0, y: 0, width: 1920, height: 1080 };

function state(overrides: Partial<TargetHighlightState> = {}): TargetHighlightState {
  return {
    displayBoundsDip: DISPLAY,
    targetRectDip: { x: 100, y: 120, width: 300, height: 200 },
    ...overrides,
  };
}

interface FakeWindow extends TargetHighlightWindowLike {
  bounds: TargetHighlightRectDip[];
  ignore: boolean[];
  top: Array<{ flag: boolean; level?: string }>;
  urls: string[];
  counts: { showInactive: number; hide: number; close: number; show: number; focus: number };
  destroyed: boolean;
  show(): void;
  focus(): void;
}

function fakeWindow(): FakeWindow {
  const win: FakeWindow = {
    bounds: [],
    ignore: [],
    top: [],
    urls: [],
    counts: { showInactive: 0, hide: 0, close: 0, show: 0, focus: 0 },
    destroyed: false,
    setBounds(bounds) {
      win.bounds.push(bounds);
    },
    setIgnoreMouseEvents(ignore) {
      win.ignore.push(ignore);
    },
    setAlwaysOnTop(flag, level) {
      win.top.push({ flag, level });
    },
    loadURL(url) {
      win.urls.push(url);
    },
    showInactive() {
      win.counts.showInactive += 1;
    },
    show() {
      win.counts.show += 1;
    },
    focus() {
      win.counts.focus += 1;
    },
    hide() {
      win.counts.hide += 1;
    },
    close() {
      win.counts.close += 1;
    },
    isDestroyed() {
      return win.destroyed;
    },
  };
  return win;
}

function lastHtml(win: FakeWindow): string {
  const url = win.urls[win.urls.length - 1] ?? '';
  return decodeURIComponent(url.slice('data:text/html;charset=utf-8,'.length));
}

describe('桌面目标框控制器：窗口安全', () => {
  it('使用透明点击穿透安全参数创建整屏窗口并以 showInactive 显示', () => {
    const captured: BrowserWindowConstructorOptions[] = [];
    const win = fakeWindow();
    const overlay = createTargetHighlightOverlay({
      createWindow: (opts) => {
        captured.push(opts);
        return win;
      },
      log: () => {},
    });

    expect(overlay.update(state())).toBe(true);
    const options = captured[0];
    expect(options).toMatchObject({
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      focusable: false,
      resizable: false,
      movable: false,
      show: false,
    });
    expect(options?.webPreferences).toMatchObject({
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    });
    expect(options?.webPreferences?.preload).toBeUndefined();
    expect(win.top).toContainEqual({ flag: true, level: 'screen-saver' });
    expect(win.bounds).toEqual([DISPLAY]);
    expect(win.counts.showInactive).toBe(1);
    expect(win.counts.show).toBe(0);
    expect(win.counts.focus).toBe(0);
    expect(win.urls[0]?.startsWith('data:text/html;charset=utf-8,')).toBe(true);
    expect(overlay.isVisible()).toBe(true);
  });

  it('setIgnoreMouseEvents 始终只传 true，绝不切换为可点击/可聚焦', () => {
    const win = fakeWindow();
    const overlay = createTargetHighlightOverlay({ createWindow: () => win, log: () => {} });
    overlay.update(state());
    overlay.update(state({ tone: 'uncertain' }));
    overlay.clear();
    overlay.update(state());
    overlay.close();
    overlay.clear();
    expect(win.ignore.length).toBeGreaterThan(0);
    expect(win.ignore.every((value) => value === true)).toBe(true);
    expect(win.counts.focus).toBe(0);
    expect(win.counts.show).toBe(0);
  });

  it('窗口关闭后再次 update 安全重建，销毁状态下的操作不抛出', () => {
    const windows: FakeWindow[] = [];
    const overlay = createTargetHighlightOverlay({
      createWindow: () => {
        const win = fakeWindow();
        windows.push(win);
        return win;
      },
      log: () => {},
    });
    overlay.update(state());
    expect(windows).toHaveLength(1);
    overlay.close();
    expect(windows[0]?.counts.close).toBe(1);
    expect(overlay.isVisible()).toBe(false);

    overlay.update(state());
    expect(windows).toHaveLength(2);
    expect(overlay.isVisible()).toBe(true);
    windows[1]!.destroyed = true; // 外部销毁
    expect(overlay.isVisible()).toBe(false);
    expect(() => overlay.clear()).not.toThrow();
    overlay.update(state());
    expect(windows).toHaveLength(3);
  });
});

describe('桌面目标框控制器：生命周期与裁剪', () => {
  it('裁剪部分越界目标并把窗口对齐当前显示器 bounds', () => {
    const win = fakeWindow();
    const overlay = createTargetHighlightOverlay({ createWindow: () => win, log: () => {} });
    overlay.update({
      displayBoundsDip: { x: 0, y: 0, width: 1920, height: 1080 },
      targetRectDip: { x: -50, y: 1000, width: 200, height: 200 },
    });
    expect(lastHtml(win)).toContain('left:0px;top:1000px;width:150px;height:80px');
    expect(lastHtml(win)).toContain('edge-left');
    expect(lastHtml(win)).toContain('edge-bottom');
  });

  it('目标完全越界时隐藏窗口且不刷新页面', () => {
    const win = fakeWindow();
    const overlay = createTargetHighlightOverlay({ createWindow: () => win, log: () => {} });
    overlay.update(state());
    const urlCount = win.urls.length;
    expect(overlay.update(state({ targetRectDip: { x: 5000, y: 0, width: 100, height: 100 } }))).toBe(true);
    expect(overlay.isVisible()).toBe(false);
    expect(win.counts.hide).toBe(1);
    expect(win.urls.length).toBe(urlCount);
  });

  it('clear / close 幂等，update(null) 等价隐藏', () => {
    const win = fakeWindow();
    const overlay = createTargetHighlightOverlay({ createWindow: () => win, log: () => {} });
    expect(() => overlay.clear()).not.toThrow();
    overlay.update(state());
    overlay.clear();
    overlay.clear();
    overlay.close();
    overlay.close();
    expect(win.counts.hide).toBe(1);
    expect(win.counts.close).toBe(1);
    expect(overlay.isVisible()).toBe(false);

    overlay.update(state());
    expect(overlay.update(null)).toBe(true);
    expect(overlay.isVisible()).toBe(false);
    expect(win.counts.hide).toBe(2);
  });

  it('切换显示器 bounds 时复用窗口并更新 setBounds', () => {
    const win = fakeWindow();
    let creates = 0;
    const overlay = createTargetHighlightOverlay({
      createWindow: () => {
        creates += 1;
        return win;
      },
      log: () => {},
    });
    overlay.update(state());
    const secondDisplay = { x: 1920, y: 0, width: 1280, height: 720 };
    overlay.update({
      displayBoundsDip: secondDisplay,
      targetRectDip: { x: 2000, y: 100, width: 200, height: 100 },
    });
    expect(creates).toBe(1);
    expect(win.bounds).toEqual([DISPLAY, secondDisplay]);
    expect(lastHtml(win)).toContain('left:80px;top:100px;width:200px;height:100px');
  });
});

describe('桌面目标框控制器：拒绝与错误降级', () => {
  it('非法状态与额外隐私字段被拒绝并隐藏既有窗口', () => {
    const created: FakeWindow[] = [];
    const overlay = createTargetHighlightOverlay({
      createWindow: () => {
        const win = fakeWindow();
        created.push(win);
        return win;
      },
      log: () => {},
    });
    expect(overlay.update({ ...state(), title: 'SECRET_TITLE' } as never)).toBe(false);
    expect(created).toHaveLength(0);
    expect(overlay.isVisible()).toBe(false);

    overlay.update(state());
    for (const key of ['title', 'text', 'path', 'handle', 'pid']) {
      expect(overlay.update({ ...state(), [key]: 'x' } as never), key).toBe(false);
    }
    expect(overlay.isVisible()).toBe(false);
    expect(created[0]?.counts.hide).toBeGreaterThanOrEqual(1);
  });

  it('窗口工厂或窗口方法抛错时不外抛并静默降级，后续可重试', () => {
    const errors: unknown[] = [];
    let attempt = 0;
    const win = fakeWindow();
    const overlay = createTargetHighlightOverlay({
      createWindow: () => {
        attempt += 1;
        if (attempt === 1) throw new Error('no display');
        return win;
      },
      log: (message, error) => {
        errors.push([message, error]);
      },
    });
    let firstResult = true;
    expect(() => {
      firstResult = overlay.update(state());
    }).not.toThrow();
    expect(firstResult).toBe(false);
    expect(errors.length).toBeGreaterThan(0);
    expect(overlay.isVisible()).toBe(false);

    expect(overlay.update(state())).toBe(true);
    expect(overlay.isVisible()).toBe(true);

    win.setBounds = () => {
      throw new Error('bounds failed');
    };
    expect(() => overlay.update(state())).not.toThrow();
    expect(overlay.update(state())).toBe(false);
    expect(overlay.isVisible()).toBe(false);
  });

  it('loadURL 异步失败被捕获为日志，不产生未处理拒绝', async () => {
    const errors: unknown[] = [];
    const win = fakeWindow();
    win.loadURL = () => Promise.reject(new Error('load failed'));
    const overlay = createTargetHighlightOverlay({
      createWindow: () => win,
      log: (_message, error) => {
        errors.push(error);
      },
    });
    expect(() => overlay.update(state())).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();
    expect(errors).toHaveLength(1);
    expect(() => overlay.close()).not.toThrow();
  });
});
