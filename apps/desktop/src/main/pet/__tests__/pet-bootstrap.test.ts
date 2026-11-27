import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { getPath: () => '' },
  ipcMain: {},
  BrowserWindow: vi.fn(),
  screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
  powerMonitor: { getSystemIdleTime: () => 0, getSystemIdleState: () => 'active' },
}));

import type { PetManager } from '../pet-manager';
import { openFirstRunPet } from '../pet-bootstrap';
import { loadPetFirstRun, markPetFirstRunClosedByUser } from '../presence';

describe('openFirstRunPet（v5.6 M3 首启顺序）', () => {
  const dirs: string[] = [];

  function tempDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-pet-boot-'));
    dirs.push(dir);
    return dir;
  }

  function fakeManager(open = vi.fn().mockResolvedValue(true)): PetManager {
    return { open } as unknown as PetManager;
  }

  afterEach(() => {
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  it('首次运行打开桌宠并写 openedAt；第二次不重复打开', async () => {
    const dir = tempDir();
    const manager = fakeManager();
    await openFirstRunPet(manager, dir);
    expect(manager.open).toHaveBeenCalledTimes(1);
    expect(loadPetFirstRun(dir).openedAt).toBeTruthy();

    await openFirstRunPet(manager, dir);
    expect(manager.open).toHaveBeenCalledTimes(1);
  });

  it('用户主动关闭过则不再自动打开', async () => {
    const dir = tempDir();
    markPetFirstRunClosedByUser(dir);
    const manager = fakeManager();
    await openFirstRunPet(manager, dir);
    expect(manager.open).not.toHaveBeenCalled();
  });

  it('打开失败不阻塞主窗，也不写 openedAt', async () => {
    const dir = tempDir();
    const manager = fakeManager(vi.fn().mockRejectedValue(new Error('boom')));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(openFirstRunPet(manager, dir)).resolves.toBeUndefined();
    expect(loadPetFirstRun(dir).openedAt).toBeUndefined();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
