/**
 * v6.4 M1：私聊独立窗接线（index.ts 一行装配）。
 *
 * 负责：创建 manager、注册 pet-chat:* IPC、注入「聊两句」打开器、
 * 主窗关闭级联与退出清理；窗口行为本身在 manager/state。
 */
import { app, ipcMain, type BrowserWindow } from 'electron';
import type { WindowBootInfo } from '../../window';
import type { PetManager } from '../pet-manager';
import { PetChatWindowManager } from './pet-chat-window-manager';
import { registerPetChatWindowIpc } from './pet-chat-window-ipc';

export interface AppPetChatWindowDeps {
  boot: WindowBootInfo | null;
  isDev: boolean;
  getMainWindow: () => BrowserWindow | null;
  getPetManager: () => PetManager | null;
  /** v6.4 M2：窗口关闭后释放语音出口 */
  onClosed?: () => void;
}

export function createAppPetChatWindow(deps: AppPetChatWindowDeps): PetChatWindowManager {
  const manager = new PetChatWindowManager({
    userDataDir: app.getPath('userData'),
    boot: deps.boot,
    isDev: deps.isDev,
    getMainWindow: deps.getMainWindow,
    getAnchorBounds: () => deps.getPetManager()?.getBounds() ?? null,
    onClosed: deps.onClosed,
  });
  registerPetChatWindowIpc(
    ipcMain,
    {
      open: (key) => manager.open(key),
      close: () => manager.close(),
      minimize: () => manager.minimize(),
      focusMain: (path) => manager.focusMain(path),
      // v6.5 M2：驻留状态四通道（置顶/静音/重置/快照）
      getState: () => manager.getState(),
      setPinned: (pinned) => manager.setPinned(pinned),
      setMuted: (muted) => manager.setMuted(muted),
      resetPosition: () => manager.resetPosition(),
    },
    {
      fromMain: (sender) => sender === deps.getMainWindow()?.webContents,
      fromPet: (sender) => deps.getPetManager()?.isSender(sender) ?? false,
      fromChatWindow: (sender) => manager.isSender(sender),
    },
  );
  deps.getPetManager()?.setChatWindowOpener((key) => manager.open(key));
  app.on('before-quit', () => manager.prepareQuit());
  return manager;
}
