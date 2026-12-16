import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PetManager } from '../pet-manager';
import { createFakeIpc, createFakeMain, createFakePetWindow } from '../pet-test-fixtures';

describe('v6.4 M2：语音出口发送方过滤', () => {
  let dir: string;
  let main: ReturnType<typeof createFakeMain>;
  let pet: ReturnType<typeof createFakePetWindow>;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-pet-owner-'));
    main = createFakeMain();
    pet = createFakePetWindow();
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    vi.clearAllMocks();
  });

  it('真实 manager 注册空间上下文查询，当前 pet sender 可读取', async () => {
    const geometry = {
      geometryVersion: 2, observedAt: 1,
      displays: [{ displayId: '1', geometryVersion: 2, scaleFactor: 1, isPrimary: true,
        boundsPhysical: { x: 0, y: 0, width: 1920, height: 1080 },
        workAreaPhysical: { x: 0, y: 0, width: 1920, height: 1040 },
        boundsDip: { x: 0, y: 0, width: 1920, height: 1080 }, observedAt: 1 }],
    };
    const manager = new PetManager({
      userDataDir: dir, boot: null, getMainWindow: () => main,
      createWindow: () => pet.win, getCursor: () => ({ x: 0, y: 0 }),
      setInterval: () => 1 as unknown as ReturnType<typeof setInterval>, clearInterval: vi.fn(),
      getDisplayGeometry: () => geometry,
      getWindowDisplayId: () => '1',
    });
    const ipcKit = createFakeIpc();
    manager.registerIpc(ipcKit.ipc);
    await manager.open('haru');
    const result = await ipcKit.invoke('pet:get-spatial-context', pet.wc);
    expect(result).toMatchObject({ displayId: '1', geometryVersion: 2, windowGeneration: 1 });
    expect(await ipcKit.invoke('pet:get-spatial-context', main.webContents)).toBeNull();
  });

  it('pet:relay 只接受当前 owner，主窗在非 owner 时被拒', async () => {
    const manager = new PetManager({
      userDataDir: dir,
      boot: null,
      getMainWindow: () => main,
      createWindow: () => {
        pet = createFakePetWindow();
        return pet.win;
      },
      getCursor: () => ({ x: 0, y: 0 }),
      setInterval: () => 1 as unknown as ReturnType<typeof setInterval>,
      clearInterval: vi.fn(),
    });
    const ipcKit = createFakeIpc();
    manager.registerIpc(ipcKit.ipc);
    await manager.open('haru');

    const owner = { id: 'chat-owner' };
    manager.setVoiceOwnerGuard((sender) => sender === owner);
    ipcKit.emit('pet:relay', main.webContents, { kind: 'state', state: 'thinking' });
    expect(pet.wc.send).not.toHaveBeenCalled();

    ipcKit.emit('pet:relay', owner, { kind: 'state', state: 'thinking' });
    expect(pet.wc.send).toHaveBeenLastCalledWith('pet:performance', {
      kind: 'state',
      state: 'thinking',
    });
  });
});
