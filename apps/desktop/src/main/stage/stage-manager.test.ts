import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  windows: [] as FakeWindow[],
  saveStageState: vi.fn(),
  closePet: vi.fn(async (): Promise<void> => undefined),
  openPet: vi.fn(async () => true),
  petOpen: false,
  petCloseDeferred: null as null | { promise: Promise<void>; resolve: () => void },
}));

class FakeWindow {
  readonly handlers = new Map<string, () => void>();
  readonly onceHandlers = new Map<string, () => void>();
  readonly webContents = { on: vi.fn(), send: vi.fn() };
  destroyed = false;
  closed = false;
  deferClose = false;
  destroyOnClose = true;
  constructor() { m.windows.push(this); }
  once(event: string, cb: () => void): void {
    if (event === 'ready-to-show') cb();
    else this.onceHandlers.set(event, cb);
  }
  on(event: string, cb: () => void): void { this.handlers.set(event, cb); }
  show(): void {}
  focus = vi.fn();
  isDestroyed(): boolean { return this.destroyed; }
  isFullScreen(): boolean { return false; }
  getBounds() { return { x: 0, y: 0, width: 1280, height: 800 }; }
  loadURL = vi.fn(async (): Promise<void> => undefined);
  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.destroyOnClose) this.destroyed = true;
    this.handlers.get('close')?.();
    if (!this.deferClose) this.emitClosed();
  }
  destroy(): void { this.close(); this.emitClosed(); }
  emitClosed(): void {
    this.handlers.get('closed')?.();
    this.onceHandlers.get('closed')?.();
    this.onceHandlers.delete('closed');
  }
}

vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  dialog: { showSaveDialog: vi.fn() },
}));
vi.mock('../config', () => ({ DEV_SERVER_URL: 'http://127.0.0.1:42337' }));
vi.mock('./stage-state', () => ({
  loadStageState: vi.fn(() => ({ fullscreen: false, bounds: null })),
  saveStageState: m.saveStageState,
}));
vi.mock('./stage-window', () => ({
  buildStageUrl: vi.fn((_base: string, target?: { theater?: boolean }) =>
    target?.theater ? '/stage?stage=play' : '/stage'),
  createStageWindow: vi.fn(() => new FakeWindow()),
}));

import { StageManager } from './stage-manager';

function setup(onClosed?: () => void, stopActiveRuns?: (reason: string) => void) {
  const pet = {
    isOpen: vi.fn(() => m.petOpen),
    close: m.closePet,
    open: m.openPet,
    modelId: 'vrm:builtin:feibi',
    setStageGuard: vi.fn(),
  };
  const main = { webContents: { send: vi.fn() }, isDestroyed: () => false };
  const manager = new StageManager({
    boot: null,
    userDataDir: 'test',
    getMainWindow: () => main as never,
    petManager: pet,
    ...(onClosed ? { onClosed } : {}),
    ...(stopActiveRuns ? { stopActiveRuns: (reason) => stopActiveRuns(reason) } : {}),
  });
  return { manager, pet, main };
}

function deferredPetClose() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => { resolve = r; });
  m.petCloseDeferred = { promise, resolve };
  m.closePet.mockImplementationOnce(() => promise);
  return m.petCloseDeferred;
}

beforeEach(() => {
  m.windows.length = 0;
  m.saveStageState.mockClear();
  m.closePet.mockClear();
  m.openPet.mockClear();
  m.petOpen = false;
  m.petCloseDeferred = null;
  m.closePet.mockImplementation(async () => undefined);
});

describe('StageManager 窗口代际（B-126）', () => {
  it('旧窗 closed 晚到时不能清掉新窗句柄，新窗仍可被 close 关闭', async () => {
    const { manager } = setup();
    await manager.open();
    const oldWin = m.windows[0]!;
    oldWin.destroyed = true;
    await manager.open();
    const newWin = m.windows[1]!;

    oldWin.emitClosed();
    expect(manager.isOpen()).toBe(true);
    await manager.close();
    expect(newWin.closed).toBe(true);
  });

  it('当前窗 closed 才广播关闭并恢复桌宠', async () => {
    m.petOpen = true;
    const { manager, main } = setup();
    await manager.open();
    const win = m.windows[0]!;
    expect(m.closePet).toHaveBeenCalledTimes(1);
    expect(manager.isSender(win.webContents)).toBe(true);
    expect(manager.isSender(main.webContents)).toBe(false);
    expect(manager.isSender({})).toBe(false);

    await manager.close();
    expect(manager.isSender(win.webContents)).toBe(false);
    expect(manager.isOpen()).toBe(false);
    expect(m.openPet).toHaveBeenCalledTimes(1);
    expect(m.openPet).toHaveBeenCalledWith('vrm:builtin:feibi');
    expect(win.closed).toBe(true);
  });

  it('open 等待桌宠关闭期间收到 close，迟到的 open 不再创建窗口', async () => {
    m.petOpen = true;
    const { manager } = setup();
    const pending = deferredPetClose();
    const opening = manager.open();
    await Promise.resolve();
    await manager.close();
    pending.resolve();
    expect(await opening).toBe(false);
    expect(m.windows).toHaveLength(0);
    // close 与 open 的过期分支只能触发一次桌宠恢复。
    await Promise.resolve();
    expect(m.openPet).toHaveBeenCalledTimes(1);
  });

  it('open 等待桌宠关闭期间连续两次 close，迟到 open 仍只恢复一次桌宠', async () => {
    m.petOpen = true;
    const { manager } = setup();
    const pending = deferredPetClose();
    const opening = manager.open();
    await Promise.resolve();

    await manager.close();
    await manager.close();
    pending.resolve();
    expect(await opening).toBe(false);
    await Promise.resolve();
    expect(m.openPet).toHaveBeenCalledTimes(1);
  });

  it('已有窗口 loadURL 期间收到 close，旧 open 返回 false 且不再聚焦', async () => {
    const { manager } = setup();
    await manager.open();
    const win = m.windows[0]!;
    let resolveLoad!: () => void;
    win.loadURL.mockImplementationOnce(() => new Promise<void>((resolve) => { resolveLoad = resolve; }));

    const reopening = manager.open({ free: true });
    await Promise.resolve();
    await manager.close();
    resolveLoad();
    expect(await reopening).toBe(false);
    expect(win.focus).not.toHaveBeenCalled();
  });

  it('closed/destroyed 晚于导航失败时，close 代际仍让旧 open 返回 false', async () => {
    m.petOpen = true;
    const { manager } = setup();
    await manager.open();
    const win = m.windows[0]!;
    win.deferClose = true;
    win.destroyOnClose = false;
    let rejectLoad!: (error: Error) => void;
    win.loadURL.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => { rejectLoad = reject; }));

    const opening = manager.open({ theater: true });
    await Promise.resolve();
    const closing = manager.close();
    rejectLoad(new Error('ERR_FAILED (-2) loading stage'));
    expect(await opening).toBe(false);
    expect(win.isDestroyed()).toBe(false);

    win.emitClosed();
    await closing;
    expect(manager.isOpen()).toBe(false);
    expect(m.openPet).toHaveBeenCalledTimes(1);
  });

  it('当前有效窗口的导航失败不被吞掉', async () => {
    const { manager } = setup();
    await manager.open();
    const win = m.windows[0]!;
    win.loadURL.mockRejectedValueOnce(new Error('navigation failed'));
    await expect(manager.open({ theater: true })).rejects.toThrow('navigation failed');
  });

  it('关窗等待中 reopen：旧 closed 不弹桌宠，下一次关闭仍恢复一次', async () => {
    m.petOpen = true;
    const { manager } = setup();
    await manager.open();
    const oldWin = m.windows[0]!;
    oldWin.deferClose = true;

    const closing = manager.close();
    const reopening = manager.open();
    oldWin.emitClosed();
    await closing;
    expect(await reopening).toBe(true);
    const newWin = m.windows[1]!;
    expect(m.openPet).not.toHaveBeenCalled();

    await manager.close();
    expect(newWin.closed).toBe(true);
    expect(m.openPet).toHaveBeenCalledTimes(1);
  });
});

describe('v7.71 U6-1：stage↔pet 互斥守卫与边界资源', () => {
  it('构造时注册守卫；isActive 覆盖开窗等待期与已打开，关窗后回落', async () => {
    m.petOpen = true;
    const { manager, pet } = setup();
    const guard = pet.setStageGuard.mock.calls[0]![0] as { isActive(): boolean; closeForPet(): Promise<void> };
    expect(guard.isActive()).toBe(false);
    const pending = deferredPetClose();
    const opening = manager.open();
    await Promise.resolve();
    expect(guard.isActive()).toBe(true);
    pending.resolve();
    expect(await opening).toBe(true);
    expect(manager.isActive()).toBe(true);
    await manager.close();
    expect(guard.isActive()).toBe(false);
  });

  it('closeForPet 关闭舞台且不自动恢复桌宠；后续开关不再恢复旧状态', async () => {
    m.petOpen = true;
    const { manager } = setup();
    await manager.open();
    expect(m.closePet).toHaveBeenCalledTimes(1);
    await manager.closeForPet();
    expect(manager.isOpen()).toBe(false);
    expect(m.openPet).not.toHaveBeenCalled();
    // 旧 petWasOpen 已清理：未开桌宠时再开舞台不关宠，关舞台也不恢复
    m.petOpen = false;
    await manager.open();
    expect(m.closePet).toHaveBeenCalledTimes(1);
    await manager.close();
    expect(m.openPet).not.toHaveBeenCalled();
  });

  it('getWebContents 仅返回当前舞台窗；onClosed 在关闭时通知一次', async () => {
    const onClosed = vi.fn();
    const { manager } = setup(onClosed);
    expect(manager.getWebContents()).toBeNull();
    await manager.open();
    const win = m.windows[0]!;
    expect(manager.getWebContents()).toBe(win.webContents);
    await manager.close();
    expect(manager.getWebContents()).toBeNull();
    expect(onClosed).toHaveBeenCalledTimes(1);
  });
});

describe('v7.71 U5-2：关窗/舞台互斥停止钩子（P0-5/P1-6）', () => {
  it('closeForPet 通知 stage-mutex 一次；普通关窗/窗口直接关闭通知 close 一次', async () => {
    const stopActiveRuns = vi.fn();
    const first = setup(undefined, stopActiveRuns);
    await first.manager.open();
    await first.manager.closeForPet();
    expect(stopActiveRuns.mock.calls).toEqual([['stage-mutex']]);
    const second = setup(undefined, stopActiveRuns);
    await second.manager.open();
    await second.manager.close();
    expect(stopActiveRuns.mock.calls).toEqual([['stage-mutex'], ['close']]);
    stopActiveRuns.mockClear();
    await second.manager.open();
    m.windows.at(-1)!.close();
    expect(stopActiveRuns.mock.calls).toEqual([['close']]);
  });
  it('停止钩子抛错不阻断窗口关闭/互斥切换', async () => {
    const { manager } = setup(undefined, () => { throw new Error('stop hook failed'); });
    await manager.open();
    await expect(manager.closeForPet()).resolves.toBeUndefined();
    expect(manager.isOpen()).toBe(false);
  });
});
