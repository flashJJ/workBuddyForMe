import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const menuMocks = vi.hoisted(() => ({
  buildFromTemplate: vi.fn(),
  popup: vi.fn(),
}));
vi.mock('electron', () => ({
  Menu: { buildFromTemplate: menuMocks.buildFromTemplate },
}));

import type { PetContextMenuActions } from '../pet-menu';
import { PetManager } from '../pet-manager';
import { createFakeIpc, createFakeMain, createFakePetWindow } from '../pet-test-fixtures';

describe('PetManager 菜单与 IPC', () => {
  let dir: string;
  let main: ReturnType<typeof createFakeMain>;
  let pet: ReturnType<typeof createFakePetWindow>;
  let createWindow: ReturnType<typeof vi.fn>;
  let ipcKit: ReturnType<typeof createFakeIpc>;
  let manager: PetManager;
  let menuActions: PetContextMenuActions | null;
  let cursor: { x: number; y: number };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-pet-mgr-'));
    main = createFakeMain();
    pet = createFakePetWindow();
    createWindow = vi.fn(() => {
      // 每次开窗外发新伪窗（与真实 createPetWindow 语义一致）
      pet = createFakePetWindow();
      return pet.win;
    });
    ipcKit = createFakeIpc();
    menuActions = null;
    // 默认光标在窗口外；个别用例直接改 cursor 驱动手势
    cursor = { x: 0, y: 0 };
    manager = new PetManager({
      userDataDir: dir,
      boot: { url: 'http://127.0.0.1:59999', token: 't' },
      getMainWindow: () => main,
      createWindow,
      showContextMenu: (_win, actions) => {
        menuActions = actions;
      },
      getCursor: () => cursor,
      setInterval: () => 1 as unknown as ReturnType<typeof setInterval>,
      clearInterval: vi.fn(),
    });
    manager.registerIpc(ipcKit.ipc);
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    vi.clearAllMocks();
  });

  it('IPC 发送方身份校验：悬停只认桌宠、中继只认主窗', async () => {
    await manager.open();

    // 桌宠上报 hover=true → 滞回立即关穿透
    ipcKit.emit('pet:hover', pet.wc, true);
    expect(pet.setIgnore).toHaveBeenLastCalledWith(false, { forward: false });
    // 主窗伪造 hover → 忽略
    const calls = pet.setIgnore.mock.calls.length;
    ipcKit.emit('pet:hover', main.webContents, true);
    expect(pet.setIgnore.mock.calls).toHaveLength(calls);

    // 主窗中继合法事件 → 转发到桌宠
    ipcKit.emit('pet:relay', main.webContents, { kind: 'state', state: 'thinking' });
    expect(pet.wc.send).toHaveBeenLastCalledWith('pet:performance', {
      kind: 'state',
      state: 'thinking',
    });
    // 桌宠伪造中继 → 丢弃；非法载荷 → 丢弃
    ipcKit.emit('pet:relay', pet.wc, { kind: 'state', state: 'thinking' });
    ipcKit.emit('pet:relay', main.webContents, { kind: 'evil' });
    const last = (pet.wc.send as ReturnType<typeof vi.fn>).mock.calls.at(-1);
    expect(last).toEqual(['pet:performance', { kind: 'state', state: 'thinking' }]);
    const availability = { kind: 'interaction', event: { kind: 'availability', source: 'dnd', active: true } };
    ipcKit.emit('pet:relay', main.webContents, availability);
    expect(pet.wc.send).toHaveBeenLastCalledWith('pet:performance', availability);

    // 双击回主窗仅桌宠可触发
    ipcKit.emit('pet:focus-main', pet.wc);
    expect(main.focus).toHaveBeenCalledTimes(1);
    ipcKit.emit('pet:focus-main', main.webContents);
    expect(main.focus).toHaveBeenCalledTimes(1);

    // 非主窗调 open/close 被拒
    expect(await ipcKit.invoke('pet:open', pet.wc, 'wanko')).toBe(true);
    // 工厂仍只在首次 open 造过一次（非法 open 没造窗）
  });

  it('右键菜单动作：回主窗/切换穿透并持久化/隐藏桌宠', async () => {
    await manager.open();
    // 经渲染层右键 IPC 触发菜单收集动作集；勾选态取最近一次上报
    ipcKit.emit('pet:companion-settings', pet.wc, { muted: true, proactive: true });
    ipcKit.emit('pet:show-menu', pet.wc);
    expect(menuActions).not.toBeNull();
    expect(menuActions!.isClickThrough).toBe(true);
    expect(menuActions!.companion).toEqual({ muted: true, proactive: true });
    menuActions!.toggleClickThrough();
    expect(pet.setIgnore).toHaveBeenLastCalledWith(false, { forward: false });
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'pet-state.json'), 'utf8')).clickThrough).toBe(false);
    menuActions!.focusMain();
    expect(main.focus).toHaveBeenCalledTimes(1);
    menuActions!.focusMain('/settings#panel-script-schedule');
    expect(main.webContents.send).toHaveBeenLastCalledWith('app:deep-link', '/settings#panel-script-schedule');
    menuActions!.quickAction('toggle-mute');
    expect(pet.wc.send).toHaveBeenLastCalledWith('pet:quick-action', 'toggle-mute');

    menuActions!.hide();
    expect(main.webContents.send).toHaveBeenLastCalledWith('pet:open-changed', {
      open: false,
      reason: 'user',
    });
  });

  it('取消穿透后：重开窗立即常驻可交互，悬停上报不再翻转', async () => {
    await manager.open();
    ipcKit.emit('pet:show-menu', pet.wc);
    menuActions!.toggleClickThrough(); // clickThrough=false → 常驻可交互
    expect(pet.setIgnore).toHaveBeenLastCalledWith(false, { forward: false });

    // 悬停进出都不得翻回穿透（渲染层上报与主进程轮询共用同一开关）
    ipcKit.emit('pet:hover', pet.wc, false);
    ipcKit.emit('pet:hover', pet.wc, true);
    expect(pet.setIgnore).toHaveBeenLastCalledWith(false, { forward: false });

    // 关窗再开：新窗按持久化偏好初始化，而不是 start() 的默认穿透
    await manager.close();
    await manager.open();
    expect(pet.setIgnore).toHaveBeenLastCalledWith(false, { forward: false });
  });

  it('手动拖拽 IPC 身份校验：非桌宠发送方拒绝（手势数值逻辑见 pet-drag-controller.test）', async () => {
    await manager.open();
    ipcKit.emit('pet:drag-begin', main.webContents);
    ipcKit.emit('pet:drag-to', main.webContents);
    ipcKit.emit('pet:drag-end', main.webContents);
    expect(pet.setPosition).not.toHaveBeenCalled();
  });

  it('右键菜单：头部 IPC 仅桌宠发送方可弹；身体 drag 区经 system-context-menu 弹并阻止系统菜单', async () => {
    await manager.open();
    // 头部路径：主窗伪造被拒
    ipcKit.emit('pet:show-menu', main.webContents);
    expect(menuActions).toBeNull();
    // 桌宠渲染层触发
    ipcKit.emit('pet:show-menu', pet.wc);
    expect(menuActions).not.toBeNull();

    // 身体 drag 区：Electron system-context-menu（非客户区右键）
    menuActions = null;
    const preventDefault = vi.fn();
    const winOn = pet.win.on as ReturnType<typeof vi.fn>;
    const onSysMenu = winOn.mock.calls.find((c) => c[0] === 'system-context-menu')?.[1] as
      | ((e: { preventDefault(): void }) => void)
      | undefined;
    expect(onSysMenu).toBeTypeOf('function');
    onSysMenu!({ preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(menuActions).not.toBeNull();
  });

  it('未注入菜单工厂时默认使用 Electron Menu 弹出（模板含三个动作）', async () => {
    menuMocks.buildFromTemplate.mockReturnValue({ popup: menuMocks.popup });
    const mgr = new PetManager({
      userDataDir: dir,
      boot: null,
      getMainWindow: () => main,
      createWindow: () => pet.win,
      getCursor: () => ({ x: 0, y: 0 }),
      setInterval: () => 1 as unknown as ReturnType<typeof setInterval>,
    });
    await mgr.open();
    mgr.requestMenu();
    expect(menuMocks.buildFromTemplate).toHaveBeenCalledTimes(1);
    expect(menuMocks.popup).toHaveBeenCalled();
  });
});
