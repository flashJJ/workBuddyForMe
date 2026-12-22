/**
 * v7.22：目标框控制器测试夹具（从 target-highlight-overlay.test.ts 抽出，保持测试文件低于 260 行）。
 */
import type { TargetHighlightRectDip, TargetHighlightState } from '../target-highlight-contract';
import type { TargetHighlightWindowLike } from '../target-highlight-overlay';

export const DISPLAY = { x: 0, y: 0, width: 1920, height: 1080 };

export function state(overrides: Partial<TargetHighlightState> = {}): TargetHighlightState {
  return {
    displayBoundsDip: DISPLAY,
    targetRectDip: { x: 100, y: 120, width: 300, height: 200 },
    ...overrides,
  };
}

export interface FakeWindow extends TargetHighlightWindowLike {
  bounds: TargetHighlightRectDip[];
  ignore: boolean[];
  top: Array<{ flag: boolean; level?: string }>;
  urls: string[];
  counts: { showInactive: number; hide: number; close: number; show: number; focus: number };
  destroyed: boolean;
  show(): void;
  focus(): void;
}

export function fakeWindow(): FakeWindow {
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

export function lastHtml(win: FakeWindow): string {
  const url = win.urls[win.urls.length - 1] ?? '';
  return decodeURIComponent(url.slice('data:text/html;charset=utf-8,'.length));
}
