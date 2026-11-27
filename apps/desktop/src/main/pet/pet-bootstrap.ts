/**
 * 应用启动时创建桌宠管理器并注册 pet:* IPC（index.ts 一行接线）。
 * v1.1 M2 从 pet-manager 抽出，控制 index.ts 与 manager 本身体积。
 */
import { app, ipcMain, type BrowserWindow } from 'electron';
import type { WindowBootInfo } from '../window';
import { PetManager } from './pet-manager';
import { markPetFirstRunOpened, shouldOpenPetOnFirstRun } from './presence';

export function createAppPetManager(
  boot: WindowBootInfo | null,
  getMainWindow: () => BrowserWindow | null,
): PetManager {
  const manager = new PetManager({
    userDataDir: app.getPath('userData'),
    boot,
    getMainWindow,
  });
  manager.registerIpc(ipcMain);
  return manager;
}

/** v5.6 M3：首次运行先开桌宠；失败不阻塞主窗 */
export async function openFirstRunPet(
  manager: PetManager,
  userDataDir: string,
): Promise<void> {
  if (!shouldOpenPetOnFirstRun(userDataDir)) return;
  try {
    await manager.open();
    markPetFirstRunOpened(userDataDir);
  } catch (error) {
    console.error('[wbfm] 首启桌宠打开失败（不阻塞主窗）:', error);
  }
}
