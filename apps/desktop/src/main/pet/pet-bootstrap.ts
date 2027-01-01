/**
 * 应用启动时创建桌宠管理器并注册 pet:* IPC（index.ts 一行接线）。
 * v1.1 M2 从 pet-manager 抽出，控制 index.ts 与 manager 本身体积。
 */
import { app, ipcMain, type BrowserWindow } from 'electron';
import { isEnvFlagOn } from '@wbfm/config';
import type { VoiceWindowRole } from '@wbfm/shared/pet';
import type { WindowBootInfo } from '../window';
import type { TrayDeps, TrayStageTarget } from '../tray/app-tray';
import { PetManager } from './pet-manager';
import type { PetChatWindowManager } from './chat-window/pet-chat-window-manager';
import { createAppPetChatWindow } from './chat-window/pet-chat-window-bootstrap';
import { createAppVoiceOutletBroker } from './voice-outlet/voice-outlet-bootstrap';
import type { VoiceOutletBroker } from './voice-outlet/voice-outlet-broker';
import { markPetFirstRunOpened, shouldOpenPetOnFirstRun } from './presence';

/** v6.5 M2：启动恢复需要在主窗 ready 后拿到私聊窗管理器 */
let appChatWindow: PetChatWindowManager | null = null;
/** v7.71 U6-1：舞台窗关闭时释放共用的语音出口租约 */
let appVoiceBroker: VoiceOutletBroker | null = null;

export function createAppPetManager(
  boot: WindowBootInfo | null,
  getMainWindow: () => BrowserWindow | null,
  getDisplayGeometry?: () => import('@wbfm/shared/schemas').DisplayGeometrySnapshot,
  getStageWebContents?: () => unknown | null,
  onLocalStop?: (reason: string) => void,
  openStage?: (target?: TrayStageTarget) => void,
): PetManager {
  const manager = new PetManager({
    userDataDir: app.getPath('userData'),
    boot,
    getMainWindow,
    getDisplayGeometry,
    ...(onLocalStop ? { onLocalStop } : {}),
    ...(openStage ? { openStage } : {}),
  });
  manager.registerIpc(ipcMain);
  // v6.4 M1/M2：私聊窗与语音出口仲裁一起装配（主窗级联由 manager 首次开窗时挂接）
  let chatWindow: PetChatWindowManager | null = null;
  let voiceBroker: VoiceOutletBroker | null = null;
  chatWindow = createAppPetChatWindow({
    boot,
    isDev: !app.isPackaged || isEnvFlagOn('dev'),
    getMainWindow,
    getPetManager: () => manager,
    onClosed: () => voiceBroker?.handleWindowClosed('pet-chat'),
  });
  appChatWindow = chatWindow;
  voiceBroker = createAppVoiceOutletBroker({
    getMainWindow,
    getChatWindow: () => chatWindow,
    ...(getStageWebContents ? { getStageWebContents } : {}),
    // 出口易主时清理桌宠旧场景（字幕/口型/表情），新 owner 再按需中继
    onOwnerChanged: () => manager.relayPerformance({ kind: 'conversation' }),
  });
  appVoiceBroker = voiceBroker;
  manager.setVoiceOwnerGuard((sender) => voiceBroker?.isOwnerSender(sender) ?? false);
  // v7.8 Task 7：仅显式隔离真机工装开启的主进程句柄（不参与生产路径）
  if (isEnvFlagOn('t7')) {
    (globalThis as { __wbfmPetManager?: PetManager }).__wbfmPetManager = manager;
  }
  return manager;
}

/** 主进程窗口身份判定使用；私聊窗尚未创建时为 null */
export function getAppPetChatWindow(): PetChatWindowManager | null {
  return appChatWindow;
}

/** 舞台/私聊等参与语音出口的窗口关闭时释放租约（未持有的角色为 no-op） */
export function handleAppVoiceWindowClosed(role: VoiceWindowRole): void {
  appVoiceBroker?.handleWindowClosed(role);
}

/** v7.8 Task 6：托盘依赖装配（含桌宠/陪伴/漫步控制），避免 main/index.ts 超过行数红线 */
export function buildAppTrayDeps(input: {
  getMainWindow: () => BrowserWindow | null;
  getPetManager: () => PetManager | null;
  openStage: (target?: TrayStageTarget) => void;
  quit: () => void;
}): TrayDeps {
  const pet = () => input.getPetManager();
  return {
    getMainWindow: input.getMainWindow,
    isPetOpen: () => pet()?.isOpen() ?? false,
    openPet: () => void pet()?.open(),
    closePet: () => void pet()?.close(),
    openStage: input.openStage,
    isPresenceAvailable: () => pet()?.isPresenceAvailable() ?? false,
    isPresencePaused: () => pet()?.isPresencePaused() ?? false,
    togglePresencePause: () => void pet()?.togglePresencePause(),
    isRoamingAvailable: () => pet()?.isRoamingAvailable() ?? false,
    isRoamingPaused: () => pet()?.isRoamingPaused() ?? false,
    roamingCanReturn: () => pet()?.canReturnRoamHome() ?? false,
    toggleRoamingPause: () => void pet()?.toggleRoamingPause(),
    returnRoamHome: () => void pet()?.returnRoamHomeByUser(),
    quit: input.quit,
  };
}

/** v6.5 M2：主窗建好后按上次退出状态恢复私聊窗；延迟避开启动画面，失败静默 */
export function restoreAppPetChatWindow(): void {
  const manager = appChatWindow;
  if (!manager) return;
  setTimeout(() => void manager.restoreOnLaunch(), 1200);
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
