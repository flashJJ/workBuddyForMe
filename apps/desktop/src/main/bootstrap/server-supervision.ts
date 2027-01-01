/**
 * v7.70 REL-03：把托管服务监督器接到桌面主进程。
 * 负责：非主动退出 → 有界退避重启（复用端口/令牌）→ 刷新全部窗口 → 失败弹窗。
 */
import { app, BrowserWindow, dialog } from 'electron';
import type { CipherEndpoint } from '../cipher-server';
import type { ManagedServer } from '../server-manager';
import { restartAppManagedServer } from './main-startup';
import {
  createServerSupervisor,
  type ServerExitInfo,
  type ServerSupervisor,
} from './server-supervisor';

export interface ManagedServerSupervision {
  supervisor: ServerSupervisor;
  handleExit(info: ServerExitInfo): void;
  dispose(): void;
}

function showFatalServerError(error: unknown): void {
  console.error('[wbfm] 托管服务连续重启失败', error);
  void dialog
    .showMessageBox({
      type: 'error',
      title: '本地服务异常',
      message: '本地服务多次重启失败',
      detail: '应用内的本地服务已断开。可以重启应用恢复；如果问题持续，请查看日志。',
      buttons: ['重启应用', '退出'],
      defaultId: 0,
      cancelId: 1,
    })
    .then(({ response }) => {
      if (response === 0) {
        app.relaunch();
        app.exit(0);
      } else {
        app.quit();
      }
    });
}

export function installManagedServerSupervision(input: {
  getServer: () => ManagedServer | null;
  setServer: (server: ManagedServer) => void;
  getCipher: () => CipherEndpoint | null;
}): ManagedServerSupervision {
  const supervisor: ServerSupervisor = createServerSupervisor({
    getServer: input.getServer,
    setServer: input.setServer,
    restart: async (previous) => {
      const cipher = input.getCipher();
      if (!cipher) throw new Error('密码桥不可用，无法重启托管服务');
      return restartAppManagedServer({ previous, cipher, onServerExit: handleExit });
    },
    reloadWindows: () => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.reload();
      }
    },
    onFatal: showFatalServerError,
  });
  function handleExit(info: ServerExitInfo): void {
    void supervisor.handleUnexpectedExit(info);
  }
  return {
    supervisor,
    handleExit,
    dispose: () => supervisor.stop(),
  };
}
