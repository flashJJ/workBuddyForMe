import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PetManager } from '../pet-manager';
import { createFakeIpc, createFakeMain, createFakePetWindow } from '../pet-test-fixtures';

vi.mock('electron', () => ({ Menu: { buildFromTemplate: vi.fn(), popup: vi.fn() } }));

describe('PetManager model recreate drag cleanup', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-pet-recreate-drag-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); vi.clearAllMocks(); });

  it('超时重建前清旧锚点，新窗可立即重新拖拽', async () => {
    const main = createFakeMain();
    const ipcKit = createFakeIpc();
    let pet = createFakePetWindow();
    let fireTimeout: (() => void) | null = null;
    const position = { x: 400, y: 500 };
    const open = vi.fn(() => { pet = createFakePetWindow(); return pet.win; });
    const manager = new PetManager({
      userDataDir: dir,
      boot: null,
      getMainWindow: () => main,
      createWindow: open,
      getCursor: () => position,
      setInterval: () => 1 as unknown as ReturnType<typeof setInterval>,
      setTimeout: ((fn: () => void) => {
        fireTimeout = fn;
        return 1 as unknown as ReturnType<typeof setTimeout>;
      }) as typeof setTimeout,
      clearTimeout: vi.fn() as unknown as typeof clearTimeout,
    });
    manager.registerIpc(ipcKit.ipc);
    await manager.open('haru');
    const oldPet = pet;
    ipcKit.emit('pet:drag-begin', oldPet.wc);

    const swapping = manager.open('wanko');
    fireTimeout!();
    await swapping;
    const newPet = pet;
    expect(newPet).not.toBe(oldPet);
    position.x = 600;
    position.y = 700;
    ipcKit.emit('pet:drag-begin', newPet.wc);
    position.x = 620;
    position.y = 720;
    ipcKit.emit('pet:drag-to', newPet.wc);
    expect(newPet.setPosition).toHaveBeenCalled();
  });
});
