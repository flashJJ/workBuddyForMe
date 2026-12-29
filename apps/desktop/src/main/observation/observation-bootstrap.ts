/**
 * v7.67 M2：观察运行时主进程接线（powerMonitor / 抓屏 / IPC 广播 / 退出回收）。
 * 不直接读数据库、不读模型密钥；核心分析由内部环回通道交给 core。
 */
import { BrowserWindow, ipcMain, powerMonitor } from 'electron';
import { DEV_SERVER_URL } from '../config';
import type { ComputerControl } from '../computer/control-bootstrap';
import { getDesktopInternalControlToken } from '../computer/internal';
import { getAppPetChatWindow } from '../pet/pet-bootstrap';
import { onPetOpenChanged } from '../pet/lifecycle/pet-lifecycle-helpers';
import type { PetManager } from '../pet/pet-manager';
import { OBSERVATION_IPC_CHANNELS, registerObservationIpc } from './bridge';
import type { ObservationRect } from './contracts';
import { createElectronObservationCapture } from './electron-capture';
import { createObservationRuntime, type ObservationRuntime } from './runtime';
import {
  sendObservationAnalyze,
  sendObservationClear,
  type ObservationAnalyzeTransportOptions,
} from './transport';

export interface ObservationBootstrapDeps {
  /** v7.70：观察 IPC 多窗 sender 白名单（主窗/桌宠窗/私聊窗） */
  getMainWindow: () => BrowserWindow | null;
  getPetManager: () => PetManager | null;
  control: Pick<ComputerControl, 'probeForeground' | 'readDisplayGeometry' | 'getOverlayMaskRects'>;
  /** 托管 core 地址；dev 缺省 DEV_SERVER_URL（http://127.0.0.1:42337） */
  coreUrl?: string;
  internalToken?: string;
}

export interface ObservationBootstrapHandle {
  runtime: ObservationRuntime;
  dispose(): void;
}

export function startObservationBootstrap(
  deps: ObservationBootstrapDeps,
): ObservationBootstrapHandle {
  const getMaskRects = (): ObservationRect[] => {
    const rects: ObservationRect[] = [];
    const pet = deps.getPetManager();
    if (pet) rects.push(...pet.getObservationMaskRects());
    const chatBounds = getAppPetChatWindow()?.getBounds();
    if (chatBounds) rects.push(chatBounds);
    rects.push(...deps.control.getOverlayMaskRects());
    return rects;
  };

  const capture = createElectronObservationCapture({
    readGeometry: () => deps.control.readDisplayGeometry(),
    getMaskRects,
  });
  const transportOptions: ObservationAnalyzeTransportOptions = {
    coreUrl: deps.coreUrl ?? DEV_SERVER_URL,
    internalToken: deps.internalToken ?? getDesktopInternalControlToken(),
  };

  const runtime = createObservationRuntime({
    monitor: powerMonitor,
    probeForeground: () => deps.control.probeForeground(),
    capture,
    analyze: (payload) => sendObservationAnalyze(transportOptions, payload),
    onStatus: (status) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send(OBSERVATION_IPC_CHANNELS.statusEvent, status);
      }
    },
    onScene: (event) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send(OBSERVATION_IPC_CHANNELS.sceneEvent, event);
      }
    },
    onInvalidate: () => { void sendObservationClear(transportOptions); },
  });
  const isAllowedSender = (sender: unknown): boolean => {
    const main = deps.getMainWindow();
    if (main && !main.isDestroyed() && sender === main.webContents) return true;
    if (deps.getPetManager()?.isSender(sender) === true) return true;
    return getAppPetChatWindow()?.isSender(sender) === true;
  };
  const unregister = registerObservationIpc({ ipc: ipcMain, runtime, isAllowedSender });
  // v7.67 M5：桌宠窗口销毁（不触发 React unmount）时主进程侧立即拆除观察
  const unsubscribePet = onPetOpenChanged((open) => {
    if (!open) runtime.onPetClosed();
  });
  return {
    runtime,
    dispose() {
      unsubscribePet();
      unregister();
      runtime.dispose();
    },
  };
}
