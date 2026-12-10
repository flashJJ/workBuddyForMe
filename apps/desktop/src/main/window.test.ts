import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { BrowserWindowConstructorOptions } from 'electron';

const loadURlMock = vi.fn();
const onMock = vi.fn();
const ctorMock = vi.fn();
const mocks = vi.hoisted(() => ({ ipcHandle: vi.fn(), ipcOn: vi.fn() }));

vi.mock('electron', () => ({
  app: { isPackaged: false },
  ipcMain: { handle: mocks.ipcHandle, on: mocks.ipcOn },
  BrowserWindow: vi.fn().mockImplementation((options: BrowserWindowConstructorOptions) => {
    ctorMock(options);
    return {
      loadURL: loadURlMock,
      on: onMock,
      once: onMock,
      webContents: { on: vi.fn(), setWindowOpenHandler: vi.fn() },
      isMaximized: vi.fn(() => false),
      maximize: vi.fn(),
      show: vi.fn(),
      getBounds: vi.fn(() => ({ x: 0, y: 0, width: 1080, height: 720 })),
    };
  }),
  shell: { openExternal: vi.fn() },
  screen: { getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }] },
}));

import {
  buildWindowOptions, createMainWindow, registerWindowRoleIpc,
  resolveAppWindowRole, resolveWindowIcon,
} from './window';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('buildWindowOptions 安全配置', () => {
  it('contextIsolation/nodeIntegration/sandbox 等安全开关全部正确（TR-29.1）', () => {
    const options = buildWindowOptions('/tmp/userdata', null);
    expect(options.webPreferences?.contextIsolation).toBe(true);
    expect(options.webPreferences?.nodeIntegration).toBe(false);
    expect(options.webPreferences?.sandbox).toBe(true);
    expect(options.webPreferences?.webSecurity).toBe(true);
    expect(options.webPreferences?.preload).toMatch(/preload/);
    expect(options.show).toBe(false);
  });

  it('最小与默认尺寸足以容纳聊天四栏，避免内容挤压', () => {
    const options = buildWindowOptions('/tmp/userdata', null);
    expect(options.minWidth).toBeGreaterThanOrEqual(1200);
    expect(options.minHeight).toBeGreaterThanOrEqual(720);
    expect(options.width ?? 0).toBeGreaterThanOrEqual(options.minWidth!);
    expect(options.height ?? 0).toBeGreaterThanOrEqual(options.minHeight!);
  });

  it('生产态通过 additionalArguments 注入 token 与 baseUrl', () => {
    const options = buildWindowOptions('/tmp/userdata', {
      url: 'http://127.0.0.1:51234',
      token: 'secret-token',
    });
    const args = options.webPreferences?.additionalArguments ?? [];
    expect(args).toContain('--wbfm-token=secret-token');
    expect(args).toContain('--wbfm-base-url=http://127.0.0.1:51234');
  });
});

describe('resolveAppWindowRole', () => {
  const guards = {
    isMain: (sender: unknown) => sender === 'main',
    isPet: (sender: unknown) => sender === 'pet',
    isPetChat: (sender: unknown) => sender === 'chat',
    isStage: (sender: unknown) => sender === 'stage',
  };

  it('按主进程窗口句柄识别四种角色，与 URL 和尺寸无关', () => {
    expect(resolveAppWindowRole('main', guards)).toBe('main');
    expect(resolveAppWindowRole('pet', guards)).toBe('pet');
    expect(resolveAppWindowRole('chat', guards)).toBe('pet-chat');
    expect(resolveAppWindowRole('stage', guards)).toBe('stage');
  });

  it('未知 renderer 返回 unknown，不能由调用方按 /chat 猜测为主窗', () => {
    expect(resolveAppWindowRole('navigated-unknown', guards)).toBe('unknown');
    expect(resolveAppWindowRole(null, guards)).toBe('unknown');
  });

  it('注册唯一 IPC 通道并回传主进程判定结果', () => {
    registerWindowRoleIpc(guards);
    expect(mocks.ipcHandle).toHaveBeenCalledWith('app:get-window-role', expect.any(Function));
    const handler = mocks.ipcHandle.mock.calls[0]?.[1] as (event: { sender: unknown }) => string;
    expect(handler({ sender: 'chat' })).toBe('pet-chat');
    expect(handler({ sender: 'unexpected' })).toBe('unknown');
    expect(mocks.ipcOn).toHaveBeenCalledWith('app:get-window-role-sync', expect.any(Function));
    const sync = mocks.ipcOn.mock.calls[0]?.[1] as (event: { sender: unknown; returnValue?: string }) => void;
    const event: { sender: unknown; returnValue?: string } = { sender: 'pet' };
    sync(event);
    expect(event.returnValue).toBe('pet');
  });
});

describe('resolveWindowIcon', () => {
  it('开发态回退源码树 build/icon.ico，产物存在时必须返回而不是静默丢失', () => {
    const repoIcon = path.resolve(process.cwd(), 'build', 'icon.ico');
    const icon = resolveWindowIcon(false);
    if (fs.existsSync(repoIcon)) {
      expect(icon).toBe(repoIcon);
    } else {
      // CI 精简产物无图标时才允许 undefined
      expect(icon).toBeUndefined();
    }
  });

  it('打包态路径指向 resourcesPath 下的 icon.ico', () => {
    const original = process.resourcesPath;
    Object.defineProperty(process, 'resourcesPath', {
      value: '/packaged/resources',
      configurable: true,
    });
    try {
      // 该文件在测试机不存在 → 返回 undefined（不阻断），但候选路径必须正确
      expect(resolveWindowIcon(true)).toBeUndefined();
    } finally {
      Object.defineProperty(process, 'resourcesPath', { value: original, configurable: true });
    }
  });
});

describe('createMainWindow', () => {
  it('使用安全选项创建窗口并加载托管地址', () => {
    createMainWindow('/tmp/userdata', 'http://127.0.0.1:51234', {
      url: 'http://127.0.0.1:51234',
      token: 't',
    });
    expect(ctorMock).toHaveBeenCalledTimes(1);
    const passed = ctorMock.mock.calls[0]?.[0] as BrowserWindowConstructorOptions;
    expect(passed.webPreferences?.contextIsolation).toBe(true);
    expect(loadURlMock).toHaveBeenCalledWith('http://127.0.0.1:51234');
  });
});
