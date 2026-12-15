import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PET_DIRECTIVE_CANCEL_CHANNEL, PET_DIRECTIVE_READY_CHANNEL } from '@wbfm/shared/pet';

vi.mock('electron', () => ({ Menu: { buildFromTemplate: vi.fn(), popup: vi.fn() } }));

import { PetManager } from '../pet-manager';
import { createFakeIpc, createFakeMain, createFakePetWindow } from '../pet-test-fixtures';

describe('PetManager directive IPC wiring', () => {
  let dir: string;
  let manager: PetManager;
  let ipcKit: ReturnType<typeof createFakeIpc>;
  let main: ReturnType<typeof createFakeMain>;
  let pet: ReturnType<typeof createFakePetWindow>;

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-pet-directive-'));
    main = createFakeMain();
    pet = createFakePetWindow();
    ipcKit = createFakeIpc();
    manager = new PetManager({
      userDataDir: dir,
      boot: { url: 'http://127.0.0.1:59999', token: 't' },
      getMainWindow: () => main,
      createWindow: () => pet.win,
      getCursor: () => ({ x: 0, y: 0 }),
      setInterval: () => 1 as unknown as ReturnType<typeof setInterval>,
      clearInterval: vi.fn(),
    });
    manager.registerIpc(ipcKit.ipc);
    await manager.open('haru');
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('requestId 经 IPC/manager 传到定向取消，不在注册处丢失', async () => {
    const cancel = vi.spyOn(manager, 'cancelDirective');
    expect(await ipcKit.invoke(PET_DIRECTIVE_CANCEL_CHANNEL, main.webContents, 'req-a')).toBe(false);
    expect(cancel).toHaveBeenCalledWith('req-a');
  });

  it('新窗口 ready 前请求等待，当前 pet ready 后才发送', async () => {
    const request = { requestId: 'req-ready', command: { kind: 'say', text: '你好' } };
    const pending = manager.performDirective(request);
    expect(pet.wc.send).not.toHaveBeenCalledWith('pet:directive-request', expect.anything());

    ipcKit.emit(PET_DIRECTIVE_READY_CHANNEL, main.webContents);
    expect(pet.wc.send).not.toHaveBeenCalledWith('pet:directive-request', expect.anything());
    ipcKit.emit(PET_DIRECTIVE_READY_CHANNEL, pet.wc);
    await vi.waitFor(() => expect(pet.wc.send).toHaveBeenCalledWith(
      'pet:directive-request', expect.objectContaining({ rootRequestId: 'req-ready' }),
    ));
    manager.confirmDirective({
      requestId: 'a1', status: 'completed', ok: true, startedAt: 1, finishedAt: 2,
    });
    await expect(pending).resolves.toMatchObject({ requestId: 'req-ready', status: 'completed' });
  });

  it('rig 上报后可查询；关窗清空且拒绝关窗后的迟到上报', async () => {
    ipcKit.emit('pet:rig-report', pet.wc, 'vrm1', 'haru');
    expect(manager.getStatus()).toMatchObject({ open: true, rig: 'vrm1' });
    manager.reportRig('vrm0', 'vrm:old-model');
    expect(manager.getRig()).toBe('vrm1');
    await manager.close();
    expect(manager.getStatus()).toMatchObject({ open: false, rig: null });
    manager.reportRig('vrm0');
    expect(manager.getRig()).toBeNull();
  });

  it('热切换接受目标模型先到的 rig，拒绝旧模型迟到消息且确认后保留', async () => {
    await manager.open('haru');
    const swapping = manager.open('wanko');
    manager.reportRig('live2d', 'wanko');
    manager.reportRig('vrm1', 'haru');
    expect(manager.getRig()).toBe('live2d');
    ipcKit.emit('pet:model-applied', pet.wc, 'wanko');
    await expect(swapping).resolves.toBe(true);
    expect(manager.modelId).toBe('wanko');
    expect(manager.getRig()).toBe('live2d');
  });

  it('连续切换时旧请求不得清掉新目标，最终模型 rig 不被旧消息覆盖', async () => {
    await manager.open('haru');
    const first = manager.open('wanko');
    const second = manager.open('hiyori');
    manager.reportRig('live2d', 'hiyori');
    manager.reportRig('vrm1', 'wanko');
    expect(manager.getRig()).toBe('live2d');
    ipcKit.emit('pet:model-applied', pet.wc, 'hiyori');
    await Promise.all([first, second]);
    expect(manager.modelId).toBe('hiyori');
    expect(manager.getRig()).toBe('live2d');
  });

  it('perform 仍走 manager relay，并保持 IPC 入参不变', async () => {
    const perform = vi.spyOn(manager, 'performDirective').mockResolvedValue({
      requestId: 'req-a', status: 'completed', ok: true, startedAt: 1, finishedAt: 2,
    });
    const request = { requestId: 'req-a', command: { kind: 'say', text: '你好' } };
    await expect(ipcKit.invoke('pet:directive', main.webContents, request))
      .resolves.toMatchObject({ requestId: 'req-a', status: 'completed' });
    expect(perform).toHaveBeenCalledWith(request);
  });
});
