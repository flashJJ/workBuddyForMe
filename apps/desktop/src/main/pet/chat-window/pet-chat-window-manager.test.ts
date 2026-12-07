import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { BrowserWindowConstructorOptions } from 'electron';

vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  screen: { getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }] },
  shell: { openExternal: vi.fn() },
}));

import {
  buildPetChatUrl,
  buildPetChatWindowOptions,
  PetChatWindowManager,
  type PetChatWindowLike,
} from './pet-chat-window-manager';
import type { PetChatWindowBounds, PetChatWindowState } from './pet-chat-window-state';

const WORK_AREA = { x: 0, y: 0, width: 1920, height: 1040 };

interface FakeWindow extends PetChatWindowLike {
  emit(event: string, ...args: unknown[]): void;
}

function createFakeWindow(initial: PetChatWindowBounds): FakeWindow {
  const handlers = new Map<string, Array<() => void>>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type EventHandler = (...args: any[]) => void;
  const wcHandlers = new Map<string, EventHandler[]>();
  let actual = { ...initial };
  const add = (map: Map<string, EventHandler[]>, event: string, cb: EventHandler) => {
    const list = map.get(event) ?? [];
    list.push(cb);
    map.set(event, list);
  };
  const win: PetChatWindowLike = {
    webContents: {
      send: vi.fn(),
      setWindowOpenHandler: vi.fn(),
      on: (event: string, cb: EventHandler) => add(wcHandlers, event, cb),
    },
    isDestroyed: vi.fn(() => false),
    isMinimized: vi.fn(() => false),
    restore: vi.fn(),
    show: vi.fn(),
    focus: vi.fn(),
    minimize: vi.fn(),
    close: vi.fn(() => handlers.get('closed')?.forEach((cb) => cb())),
    destroy: vi.fn(() => handlers.get('closed')?.forEach((cb) => cb())),
    getBounds: vi.fn(() => ({ ...actual })),
    setBounds: vi.fn((next: PetChatWindowBounds) => {
      actual = { ...next };
    }),
    setAlwaysOnTop: vi.fn(),
    once: (event, cb) => add(handlers, event, cb),
    on: (event, cb) => add(handlers, event, cb),
  };
  return Object.assign(win, {
    emit(event: string, ...args: unknown[]) {
      handlers.get(event)?.forEach((cb) => cb());
      wcHandlers.get(event)?.forEach((cb) => cb(...args));
    },
  });
}

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-pet-chat-'));
}

function readState(dir: string): PetChatWindowState {
  return JSON.parse(
    fs.readFileSync(path.join(dir, 'pet-chat-window.json'), 'utf8'),
  ) as PetChatWindowState;
}

function writeState(dir: string, patch: Partial<PetChatWindowState> = {}): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'pet-chat-window.json'),
    JSON.stringify({
      version: 2,
      bounds: { x: 100, y: 120, width: 420, height: 640 },
      pinned: false,
      muted: false,
      openOnLaunch: false,
      ...patch,
    }),
  );
}

function createManager(overrides: Partial<ConstructorParameters<typeof PetChatWindowManager>[0]> = {}) {
  const main = {
    webContents: { send: vi.fn() },
    isMinimized: () => false,
    restore: vi.fn(),
    show: vi.fn(),
    hide: vi.fn(),
    focus: vi.fn(),
  };
  const dir = overrides.userDataDir ?? tempDir();
  const created: Array<{ win: FakeWindow; url: string }> = [];
  const factory = vi.fn((options: BrowserWindowConstructorOptions, url: string) => {
    const win = createFakeWindow({
      x: Number(options.x ?? 0),
      y: Number(options.y ?? 0),
      width: Number(options.width ?? 420),
      height: Number(options.height ?? 640),
    });
    created.push({ win, url });
    return win;
  });
  const manager = new PetChatWindowManager({
    userDataDir: dir,
    boot: { url: 'http://127.0.0.1:42337', token: 't' },
    isDev: false,
    getMainWindow: () => main,
    getWorkAreas: () => [WORK_AREA],
    getAnchorBounds: () => null,
    createWindow: factory,
    ...overrides,
  });
  return { manager, main, factory, created, dir };
}

describe('v6.4 M1：私聊窗管理器', () => {
  it('创建 frameless 可缩放窗并加载 host=pet-window', async () => {
    const { manager, factory, created } = createManager();
    expect(await manager.open()).toBe(true);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(created[0]!.url).toBe('http://127.0.0.1:42337/chat?pet=1&host=pet-window');
    const options = factory.mock.calls[0]![0];
    expect(options.frame).toBe(false);
    expect(options.transparent).toBe(false);
    expect(options.resizable).toBe(true);
    expect(options.maximizable).toBe(false);
    expect(options.webPreferences?.sandbox).toBe(true);
  });

  it('已打开时复用窗口并聚焦，不重复创建', async () => {
    const { manager, factory, created } = createManager();
    await manager.open();
    await manager.open();
    expect(factory).toHaveBeenCalledTimes(1);
    expect(created[0]!.win.focus).toHaveBeenCalled();
  });

  it('promptKey 在加载完成前挂起，加载后下发；已加载则立即下发', async () => {
    const { manager, created } = createManager();
    await manager.open('greet');
    const win = created[0]!.win;
    expect(win.webContents.send).not.toHaveBeenCalledWith('pet:chat-request', 'greet');
    win.emit('did-finish-load');
    expect(win.webContents.send).toHaveBeenCalledWith('pet:chat-request', 'greet');
    await manager.open('play');
    expect(win.webContents.send).toHaveBeenCalledWith('pet:chat-request', 'play');
  });

  it('创建失败回退主窗 /chat?pet=1 并返回 false', async () => {
    const { manager, main } = createManager({
      createWindow: () => {
        throw new Error('no window');
      },
    });
    expect(await manager.open()).toBe(false);
    expect(main.webContents.send).toHaveBeenCalledWith('app:deep-link', '/chat?pet=1');
  });

  it('关闭只关私聊窗；closed 后 isOpen=false 且 sender 失效', async () => {
    const { manager, created } = createManager();
    await manager.open();
    const win = created[0]!.win;
    expect(manager.isSender(win.webContents)).toBe(true);
    manager.close();
    expect(win.close).toHaveBeenCalled();
    expect(manager.isOpen()).toBe(false);
    expect(manager.isSender(win.webContents)).toBe(false);
  });

  it('M2：窗口关闭后回调 onClosed（释放语音出口）', async () => {
    const onClosed = vi.fn();
    const { manager, created } = createManager({ onClosed });
    await manager.open();
    created[0]!.win.close();
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it('地址与选项工厂保持约定', () => {
    expect(buildPetChatUrl({ url: 'http://127.0.0.1:42337/', token: 't' })).toBe(
      'http://127.0.0.1:42337/chat?pet=1&host=pet-window',
    );
    const options = buildPetChatWindowOptions(
      { boot: { url: 'http://x', token: 'abc' } },
      { x: 0, y: 0, width: 420, height: 640 },
    );
    expect(options.webPreferences?.additionalArguments).toEqual([
      '--wbfm-token=abc',
      '--wbfm-base-url=http://x',
    ]);
  });
});

describe('v6.5 M2：窗口驻留', () => {
  it('打开时应用已保存的置顶状态', async () => {
    const dir = tempDir();
    writeState(dir, { pinned: true });
    const { manager, factory } = createManager({ userDataDir: dir });
    await manager.open();
    expect(factory.mock.calls[0]![0].alwaysOnTop).toBe(true);
    expect(manager.getState().pinned).toBe(true);
  });

  it('setPinned 走 floating 层级并立即落盘；setMuted 只记忆', async () => {
    const { manager, created, dir } = createManager();
    await manager.open();
    expect(manager.setPinned(true).pinned).toBe(true);
    expect(created[0]!.win.setAlwaysOnTop).toHaveBeenCalledWith(true, 'floating');
    expect(readState(dir).pinned).toBe(true);

    expect(manager.setMuted(true).muted).toBe(true);
    expect(created[0]!.win.setAlwaysOnTop).toHaveBeenCalledTimes(1);
    expect(readState(dir).muted).toBe(true);
  });

  it('重置位置回到主工作区右侧居中并落盘', async () => {
    const { manager, created, dir } = createManager();
    await manager.open();
    const expected = { width: 420, height: 640, x: 1920 - 420 - 24, y: 200 };
    expect(manager.resetPosition().bounds).toEqual(expected);
    expect(created[0]!.win.setBounds).toHaveBeenCalledWith(expected);
    expect(readState(dir).bounds).toEqual(expected);
  });

  it('退出时开着写 openOnLaunch=true；用户关闭写 false', async () => {
    const { manager, dir } = createManager();
    await manager.open();
    manager.prepareQuit();
    expect(readState(dir).openOnLaunch).toBe(true);

    const second = createManager({ userDataDir: dir });
    await second.manager.open();
    second.manager.close();
    expect(readState(dir).openOnLaunch).toBe(false);
  });

  it('restoreOnLaunch 仅在上次开着时打开', async () => {
    const closedDir = tempDir();
    writeState(closedDir, { openOnLaunch: false });
    const closed = createManager({ userDataDir: closedDir });
    await closed.manager.restoreOnLaunch();
    expect(closed.factory).not.toHaveBeenCalled();

    const openDir = tempDir();
    writeState(openDir, { openOnLaunch: true });
    const opened = createManager({ userDataDir: openDir });
    await opened.manager.restoreOnLaunch();
    expect(opened.factory).toHaveBeenCalledTimes(1);
  });

  it('启动恢复失败清掉 openOnLaunch，静默跳过', async () => {
    const dir = tempDir();
    writeState(dir, { openOnLaunch: true });
    const { manager } = createManager({
      userDataDir: dir,
      createWindow: () => {
        throw new Error('boom');
      },
    });
    await manager.restoreOnLaunch();
    expect(readState(dir).openOnLaunch).toBe(false);
  });

  it('拖动结束靠近边缘时吸附并落盘', async () => {
    vi.useFakeTimers();
    try {
      const { manager, created, dir } = createManager();
      await manager.open();
      const win = created[0]!.win;
      win.emit('ready-to-show');
      vi.advanceTimersByTime(600);
      vi.mocked(win.getBounds).mockReturnValue({
        x: 1920 - 420 - 4,
        y: 300,
        width: 420,
        height: 640,
      });
      win.emit('moved');
      vi.advanceTimersByTime(250);
      const expected = { x: 1920 - 420 - 8, y: 300, width: 420, height: 640 };
      expect(win.setBounds).toHaveBeenCalledWith(expected);
      expect(readState(dir).bounds).toEqual(expected);
      manager.prepareQuit();
    } finally {
      vi.useRealTimers();
    }
  });
});
