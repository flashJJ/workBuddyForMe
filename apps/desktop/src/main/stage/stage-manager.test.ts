import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  windows: [] as FakeWindow[],
  browserWindow: vi.fn(),
  loadURL: vi.fn(async () => undefined),
  saveStageState: vi.fn(),
  loadStageState: vi.fn(() => ({ fullscreen: false, bounds: null })),
}));

class FakeWindow {
  readonly handlers = new Map<string, () => void>();
  readonly webContents = { on: vi.fn(), send: vi.fn() };
  destroyed = false;
  closed = false;
  constructor() {
    m.windows.push(this);
    m.browserWindow(this);
  }
  once(event: string, cb: () => void): void { if (event === 'ready-to-show') cb(); }
  on(event: string, cb: () => void): void { this.handlers.set(event, cb); }
  show(): void {}
  focus(): void {}
  isDestroyed(): boolean { return this.destroyed; }
  isFullScreen(): boolean { return false; }
  getBounds() { return { x: 0, y: 0, width: 1280, height: 800 }; }
  loadURL = m.loadURL;
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.destroyed = true;
    this.handlers.get('close')?.();
    this.handlers.get('closed')?.();
  }
  destroy(): void { this.close(); }
  emitClosed(): void { this.handlers.get('closed')?.(); }
}

vi.mock('electron', () => ({
  BrowserWindow: vi.fn().mockImplementation(() => new FakeWindow()),
  dialog: { showSaveDialog: vi.fn() },
}));
vi.mock('../config', () => ({ DEV_SERVER_URL: 'http://127.0.0.1:42337' }));
vi.mock('./stage-state', () => ({
  loadStageState: m.loadStageState,
  saveStageState: m.saveStageState,
}));
vi.mock('./stage-window', () => ({
  buildStageUrl: vi.fn((_base: string, target?: { theater?: boolean }) =>
    target?.theater ? '/stage?stage=play' : '/stage'),
  createStageWindow: vi.fn(() => new FakeWindow()),
}));

import { StageManager } from './stage-manager';

function setup() {
  const pet = {
    isOpen: vi.fn(() => false),
    close: vi.fn(async () => undefined),
    open: vi.fn(async () => true),
    modelId: 'vrm:builtin:feibi',
  };
  const main = { webContents: { send: vi.fn() }, isDestroyed: () => false };
  const manager = new StageManager({
    boot: null,
    userDataDir: 'test',
    getMainWindow: () => main as never,
    petManager: pet,
  });
  return { manager, pet, main };
}

beforeEach(() => {
  m.windows.length = 0;
  m.browserWindow.mockClear();
  m.saveStageState.mockClear();
});

describe('StageManager 窗口代际（B-126）', () => {
  it('旧窗 closed 晚到时不能清掉新窗句柄，新窗仍可被 stage:close 关闭', async () => {
    const { manager } = setup();
    await manager.open();
    const oldWin = m.windows[0]!;
    expect(manager.isOpen()).toBe(true);

    await manager.open();
    // 旧窗已关闭且 closed 尚未派发时重新开窗，形成两个窗口代际。
    oldWin.destroyed = true;
    manager['win'] = oldWin as never;
    await manager.open();
    const newWin = m.windows[1]!;
    expect(newWin).not.toBe(oldWin);

    oldWin.emitClosed();
    expect(manager.isOpen()).toBe(true);

    await manager.close();
    expect(newWin.closed).toBe(true);
  });

  it('当前窗 closed 才广播关闭并恢复桌宠', async () => {
    const { manager, pet } = setup();
    pet.isOpen.mockReturnValue(true);
    await manager.open();
    const win = m.windows[0]!;
    expect(pet.close).toHaveBeenCalledTimes(1);

    win.destroyed = true;
    win.emitClosed();
    expect(manager.isOpen()).toBe(false);
    expect(pet.open).toHaveBeenCalledTimes(1);
  });
});
