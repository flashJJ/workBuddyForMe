import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  screen: { getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }] },
  shell: { openExternal: vi.fn() },
}));

import { buildPetChatUrl, buildPetChatWindowOptions, PetChatWindowManager, type PetChatWindowLike } from './pet-chat-window-manager';

const WORK_AREA = { x: 0, y: 0, width: 1920, height: 1040 };

function createFakeWindow(): PetChatWindowLike & { emit(event: string): void } {
  const handlers = new Map<string, Array<() => void>>();
  const wcHandlers = new Map<string, Array<() => void>>();
  const add = (map: Map<string, Array<() => void>>, event: string, cb: () => void) => {
    const list = map.get(event) ?? [];
    list.push(cb);
    map.set(event, list);
  };
  const win: PetChatWindowLike = {
    webContents: {
      send: vi.fn(),
      setWindowOpenHandler: vi.fn(),
      on: (event, cb) => add(wcHandlers, event, cb),
    },
    isDestroyed: vi.fn(() => false),
    isMinimized: vi.fn(() => false),
    restore: vi.fn(),
    show: vi.fn(),
    focus: vi.fn(),
    minimize: vi.fn(),
    close: vi.fn(() => {
      handlers.get('closed')?.forEach((cb) => cb());
    }),
    destroy: vi.fn(() => {
      handlers.get('closed')?.forEach((cb) => cb());
    }),
    getBounds: vi.fn(() => ({ x: 100, y: 100, width: 420, height: 640 })),
    once: (event, cb) => add(handlers, event, cb),
    on: (event, cb) => add(handlers, event, cb),
  };
  return Object.assign(win, {
    emit(event: string) {
      handlers.get(event)?.forEach((cb) => cb());
      wcHandlers.get(event)?.forEach((cb) => cb());
    },
  });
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
  const created: Array<{ win: PetChatWindowLike; url: string }> = [];
  const factory = vi.fn((_options: unknown, url: string) => {
    const win = createFakeWindow();
    created.push({ win, url });
    return win;
  });
  const manager = new PetChatWindowManager({
    userDataDir: 'C:/tmp/wbfm-test',
    boot: { url: 'http://127.0.0.1:42337', token: 't' },
    isDev: false,
    getMainWindow: () => main,
    getWorkAreas: () => [WORK_AREA],
    getAnchorBounds: () => null,
    createWindow: factory,
    ...overrides,
  });
  return { manager, main, factory, created };
}

describe('v6.4 M1：私聊窗管理器', () => {
  it('创建 frameless 可缩放窗并加载 host=pet-window', async () => {
    const { manager, factory, created } = createManager();
    expect(await manager.open()).toBe(true);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(created[0]!.url).toBe('http://127.0.0.1:42337/chat?pet=1&host=pet-window');
    const options = factory.mock.calls[0]![0] as Record<string, unknown>;
    expect(options.frame).toBe(false);
    expect(options.transparent).toBe(false);
    expect(options.resizable).toBe(true);
    expect(options.maximizable).toBe(false);
    expect((options.webPreferences as { sandbox?: boolean }).sandbox).toBe(true);
  });

  it('已打开时复用窗口并聚焦，不重复创建', async () => {
    const { manager, factory, created } = createManager();
    await manager.open();
    await manager.open();
    expect(factory).toHaveBeenCalledTimes(1);
    expect(created[0]!.win.focus).toHaveBeenCalled();
  });

  it('promptKey 在页面加载完成前挂起，加载后下发；已加载则立即下发', async () => {
    const { manager, created } = createManager();
    await manager.open('greet');
    const win = created[0]!.win;
    expect(win.webContents.send).not.toHaveBeenCalledWith('pet:chat-request', 'greet');
    (win as unknown as { emit(event: string): void }).emit('did-finish-load');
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

  it('M5：落盘归一化系统外扩，开关循环尺寸不漂移', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-pet-chat-'));
    const inset = { dx: 0, dy: -8, dw: 6, dh: 8 };
    const holder: { win: (PetChatWindowLike & { emit(event: string): void }) | null } = {
      win: null,
    };
    const factory = vi.fn(
      (options: { x?: number; y?: number; width?: number; height?: number }, _url: string) => {
        const win = createFakeWindow();
        const requested = {
          x: Number(options.x ?? 0),
          y: Number(options.y ?? 0),
          width: Number(options.width ?? 0),
          height: Number(options.height ?? 0),
        };
        vi.mocked(win.getBounds).mockImplementation(() => ({
          x: requested.x + inset.dx,
          y: requested.y + inset.dy,
          width: requested.width + inset.dw,
          height: requested.height + inset.dh,
        }));
        holder.win = win;
        return win;
      },
    );
    const { manager } = createManager({ userDataDir: dir, createWindow: factory });
    await manager.open();
    holder.win?.emit('ready-to-show');
    manager.close();
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'pet-chat-window.json'), 'utf8'));
    expect(saved.bounds).toEqual({ x: 1476, y: 200, width: 420, height: 640 });
  });

  it('地址与选项工厂保持约定', () => {    expect(buildPetChatUrl({ url: 'http://127.0.0.1:42337/', token: 't' })).toBe(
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
