import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PetManager } from '../pet-manager';
import { createFakeMain, createFakePetWindow } from '../pet-test-fixtures';

describe('v7.71 U6-1：stage↔pet 反向窗口互斥', () => {
  let dir: string;
  let main: ReturnType<typeof createFakeMain>;
  let createWindow: ReturnType<typeof vi.fn>;
  let manager: PetManager;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-pet-stage-'));
    main = createFakeMain();
    createWindow = vi.fn(() => {
      const pet = createFakePetWindow();
      return pet.win;
    });
    manager = new PetManager({
      userDataDir: dir,
      boot: null,
      getMainWindow: () => main,
      createWindow,
      getCursor: () => ({ x: 0, y: 0 }),
      setInterval: () => 1 as unknown as ReturnType<typeof setInterval>,
      clearInterval: vi.fn(),
    });
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    vi.clearAllMocks();
  });

  it('舞台活跃时先等待关闭舞台，完成前不创建桌宠窗', async () => {
    let active = true;
    let resolveClose!: () => void;
    const guard = {
      isActive: vi.fn(() => active),
      closeForPet: vi.fn(
        () => new Promise<void>((resolve) => {
          resolveClose = () => {
            active = false;
            resolve();
          };
        }),
      ),
    };
    manager.setStageGuard(guard);
    const opening = manager.open('haru');
    await Promise.resolve();
    expect(guard.closeForPet).toHaveBeenCalledTimes(1);
    expect(createWindow).not.toHaveBeenCalled();

    resolveClose();
    expect(await opening).toBe(true);
    expect(manager.isOpen()).toBe(true);
    expect(createWindow).toHaveBeenCalledTimes(1);
  });

  it('舞台未打开时直接开桌宠，不调用 closeForPet', async () => {
    const guard = { isActive: vi.fn(() => false), closeForPet: vi.fn(async () => undefined) };
    manager.setStageGuard(guard);
    expect(await manager.open('haru')).toBe(true);
    expect(guard.closeForPet).not.toHaveBeenCalled();
    expect(createWindow).toHaveBeenCalledTimes(1);
  });

  it('守卫清空后恢复普通开窗路径', async () => {
    const guard = { isActive: vi.fn(() => true), closeForPet: vi.fn(async () => undefined) };
    manager.setStageGuard(guard);
    manager.setStageGuard(null);
    expect(await manager.open('haru')).toBe(true);
    expect(guard.closeForPet).not.toHaveBeenCalled();
  });
});
