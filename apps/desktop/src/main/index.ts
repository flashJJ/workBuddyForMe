/**
 * 桌面主进程入口（v1.1 T2.4 后只保留 bootstrap 序列与应用生命周期）：
 * userData/单实例锁 → whenReady：菜单 → （打包态）密码桥+托管服务 →
 * 主窗 → 桌宠 → 更新器 → 全局快捷键 → 桌面控制通道。
 * 各职责接线模块：menu / cipher-server / server-manager / window / pet-bootstrap /
 * updater-bootstrap / global-shortcuts / computer/control-bootstrap。
 */
import { join } from 'node:path';
import {
  app, BrowserWindow, globalShortcut, ipcMain, powerMonitor,
} from 'electron';
import { getEnvFlag, isEnvFlagOn } from '@wbfm/config';

// Dev 调试：暴露 CDP 端口让 electron-mcp-server / Puppeteer 能连进来
// 注意：appendSwitch 必须在 app.whenReady() 之前调用
if (getEnvFlag('dev')) {
  app.commandLine.appendSwitch('remote-debugging-port', getEnvFlag('debugPort') ?? '42338');
}
import { DEV_SERVER_URL, resolveServerPath, resolveUserDataDir, resolveDataRoot } from './config';
import { installAppMenu } from './menu';
import type { CipherEndpoint } from './cipher-server';
import { captureDesktopInternalControlToken } from './computer/internal';
import { captureWriteChannelBootstrap } from './computer/control/write-channel-bootstrap';
import type { ComputerControl } from './computer/control-bootstrap';
import { startAppComputerControl } from './computer/control/app-control';
import { reportStartupFailure, startAppManagedStack } from './bootstrap/main-startup';
import { installManagedServerSupervision, type ManagedServerSupervision } from './bootstrap/server-supervision';
import type { ServerExitInfo } from './bootstrap/server-supervisor';
import type { ManagedServer } from './server-manager';
import { captureWindowState, createMainWindow, registerWindowRoleIpc, resolveWindowIcon, type WindowBootInfo } from './window';
import { saveWindowState } from './window-state';
import { PetManager } from './pet/pet-manager';
import { buildAppTrayDeps, createAppPetManager, getAppPetChatWindow, handleAppVoiceWindowClosed, openFirstRunPet, restoreAppPetChatWindow } from './pet/pet-bootstrap';
import { StageManager } from './stage/stage-manager';
import { createAppTray, type AppTray } from './tray/app-tray';
import { installUpdater } from './updater-bootstrap';
import { registerGlobalShortcuts } from './global-shortcuts';
import { createStageStopActiveRuns, runLocalEmergencyStop } from './stage/stop-active-runs';
import { registerNotifyIpc } from './notify-ipc';
import { registerDialogIpc } from './dialog-ipc';
import { registerBackgroundIpc } from './background/background-ipc';
import { registerSearchIpc } from './search/search-ipc';
import { registerAwarenessIpc } from './awareness/awareness-ipc';
import { seedBundledVoiceModelsForApp } from './voice/voice-models';
import { createBootSession, type BootSession } from './splash/boot-session';
import {
  clearSessionIfVersionChanged,
  resolveIntroMode,
  writeIntroSeen,
} from './splash/session-reset';

const isDev = !app.isPackaged || isEnvFlagOn('dev');
const writeChannelBootstrap = captureWriteChannelBootstrap(process.env, { defaultApp: (process as { defaultApp?: boolean }).defaultApp === true });
captureDesktopInternalControlToken(); // v7.10 R1-2：启动早期捕获并立即从 env 删除

// 测试隔离：userData 覆盖必须发生在单实例锁之前（锁基于 userData 路径）
const customUserData = resolveUserDataDir();
if (customUserData) {
  app.setPath('userData', customUserData);
}

let mainWindow: BrowserWindow | null = null;
let managedServer: ManagedServer | null = null;
let cipherEndpoint: CipherEndpoint | null = null;
let computerControl: ComputerControl | null = null;
let petManager: PetManager | null = null;
/** v1.9 全屏舞台窗（与桌宠互斥） */
let stageManager: StageManager | null = null;
/** v2.23 桌面常驻托盘：桌宠驻留时提供可见入口与「彻底退出」 */
let appTray: AppTray | null = null;
/** v4.5 启动画面会话（窗口、阶段、交接与耗时日志） */
let bootSession: BootSession | null = null;
/** v7.70 REL-03：托管服务运行期监督 */
let serverSupervision: ManagedServerSupervision | null = null;
let pendingServerExit: ServerExitInfo | null = null;

function handleServerExit(info: ServerExitInfo): void {
  if (serverSupervision) serverSupervision.handleExit(info);
  else pendingServerExit = info;
}

// 单实例锁：重复启动聚焦到已有窗口
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) {
      bootSession?.focus();
      return;
    }
    // M4：桌宠存活时主窗可能只是被隐藏（非最小化），focus 不会自动 show
    if (!mainWindow.isVisible()) mainWindow.show();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(start).catch(async (error) => {
    console.error('桌面端启动失败', error);
    await bootSession?.fail({
      message: error instanceof Error ? error.message : String(error),
      logPath: join(app.getPath('userData'), 'startup-error.log'),
    });
    reportStartupFailure(error);
    app.quit();
  });

  app.on('before-quit', () => {
    // v2.23：先撤托盘，避免退出过程中残留图标
    appTray?.destroy();
    appTray = null;
    // v4.5：启动画面先关，避免遮挡错误弹窗
    bootSession?.dispose();
    bootSession = null;
    // M4 伴身：退出前置位（拦截主窗关闭的 hide 语义放行）+ 立即销毁桌宠窗
    petManager?.prepareQuit();
    // v1.9：舞台窗几何持久化后立即销毁
    stageManager?.prepareQuit();
    if (mainWindow) saveWindowState(app.getPath('userData'), captureWindowState(mainWindow));
  });

  app.on('window-all-closed', () => app.quit());
}

async function start(): Promise<void> {
  // e2e 专用：让 Playwright 先完成 attach，再创建首个窗口；生产不设此变量
  const splashDelayMs = Number(getEnvFlag('splashDelayMs') ?? 0);
  if (Number.isFinite(splashDelayMs) && splashDelayMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, splashDelayMs));
  }
  // v4.5：最先创建启动画面；不 await 它的加载，托管服务紧随其后并行启动
  bootSession = createBootSession({
    isDev,
    userDataDir: app.getPath('userData'),
    version: app.getVersion(),
    locale: app.getLocale(),
    icon: resolveWindowIcon(app.isPackaged),
    onRevealed: () => writeIntroSeen(app.getPath('userData'), app.getVersion()),
  });
  bootSession.mark('app-ready');
  bootSession.mark('splash-created');

  if (!isDev) {
    await clearSessionIfVersionChanged(app.getPath('userData'), app.getVersion());
    bootSession.mark('session-cleared');
  }
  const intro = isDev
    ? (isEnvFlagOn('splashFull') ? 'full' : 'compact')
    : resolveIntroMode(app.getPath('userData'), app.getVersion());
  bootSession.setIntro(intro);

  console.error('[wbfm] boot: isDev=', isDev, 'serverPath=', isDev ? '(dev)' : resolveServerPath());
  installAppMenu(isDev);
  seedBundledVoiceModelsForApp({ resourcesPath: process.resourcesPath, dataRoot: resolveDataRoot(app.getPath('userData')), isPackaged: !isDev });

  const stack = await startAppManagedStack({
    isDev,
    bootOverride: writeChannelBootstrap.boot,
    bootSession,
    onServerExit: handleServerExit,
  });
  managedServer = stack.managedServer;
  cipherEndpoint = stack.cipherEndpoint;
  if (managedServer && cipherEndpoint) {
    serverSupervision = installManagedServerSupervision({
      getServer: () => managedServer,
      setServer: (next) => { managedServer = next; },
      getCipher: () => cipherEndpoint,
    });
    if (pendingServerExit) {
      const exited = pendingServerExit;
      pendingServerExit = null;
      serverSupervision.handleExit(exited);
    }
  }
  const boot = stack.boot;

  // v5.6 M3：首启先见到桌宠，再创建主窗/onboarding；无 Key 也能摸、能看。
  petManager = createAppPetManager(boot, () => mainWindow, undefined, () => stageManager?.getWebContents() ?? null, () => { computerControl?.emergencyStopInputs(); }, (target) => void stageManager?.open(target));
  await openFirstRunPet(petManager, app.getPath('userData'));

  await createWindow(boot);
  restoreAppPetChatWindow(); // v6.5 M2：按上次退出状态恢复私聊窗（失败静默）
  registerWindowRoleIpc({
    isMain: (sender) => sender === mainWindow?.webContents,
    isPet: (sender) => petManager?.isSender(sender) ?? false,
    isPetChat: (sender) => getAppPetChatWindow()?.isSender(sender) ?? false,
    isStage: (sender) => stageManager?.isSender(sender) ?? false,
  });
  // v1.7：系统通知兜底；v5.9 点击通知聚焦主窗
  registerNotifyIpc(ipcMain, undefined, {
    onClick: () => { if (mainWindow && !mainWindow.isDestroyed()) { mainWindow.show(); mainWindow.focus(); } },
    fromSender: (sender) => sender === mainWindow?.webContents || petManager?.isSender(sender) === true || getAppPetChatWindow()?.isSender(sender) === true,
  });
  // v2.11：外部代理工作目录选择（单通道）
  registerDialogIpc(ipcMain, { fromMain: (sender) => sender === mainWindow?.webContents });
  // v4.4 M2：背景图片/视频选择与受控副本（与托管服务共用 dataRoot）
  registerBackgroundIpc(ipcMain, {
    dir: join(resolveDataRoot(app.getPath('userData')), 'backgrounds'),
    fromMain: (sender) => sender === mainWindow?.webContents,
  });
  // 联网搜索：一键用本机 Docker 拉起 SearXNG（配置目录落 userData/searxng）
  registerSearchIpc(ipcMain, { dataDir: join(app.getPath('userData'), 'searxng'), isAllowedSender: (sender) => sender === mainWindow?.webContents || getAppPetChatWindow()?.isSender(sender) === true });
  // v2.0 M3：系统事件感知（默认关闭，渲染端按授权设置显式武装；广播给所有窗口）
  registerAwarenessIpc({
    ipc: ipcMain,
    powerMonitor,
    broadcast: (event) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send('awareness:event', event);
      }
    },
    fromSender: (sender) => sender === mainWindow?.webContents,
  });
  // v1.9：舞台窗（stage:* IPC + 菜单入口；与桌宠互斥、几何持久化）
  stageManager = new StageManager({
    boot,
    userDataDir: app.getPath('userData'),
    getMainWindow: () => mainWindow,
    petManager,
    onClosed: () => handleAppVoiceWindowClosed('stage'),
    stopActiveRuns: createStageStopActiveRuns({ pet: () => petManager, computer: () => computerControl, getManagedServer: () => managedServer }),
  });
  stageManager.registerIpc(ipcMain);
  installAppMenu(isDev, (target) => void stageManager?.open(target));
  appTray = createAppTray(buildAppTrayDeps({
    getMainWindow: () => mainWindow,
    getPetManager: () => petManager,
    openStage: (target) => void stageManager?.open(target),
    quit: () => app.quit(),
  }));
  appTray.start();
  installUpdater(() => mainWindow);
  const shortcutStatus = registerGlobalShortcuts({
    getManagedServer: () => managedServer,
    onEmergencyStop: () => runLocalEmergencyStop({ pet: () => petManager, computer: () => computerControl }),
  });
  // UX-06：仅暴露急停热键注册状态（只读），供快捷键浮层提示热键冲突
  ipcMain.handle('global-shortcuts:status', () => shortcutStatus);
  computerControl = await startAppComputerControl({
    isPackaged: app.isPackaged,
    getMainWindow: () => mainWindow,
    getPetManager: () => petManager,
    writeChannelPolicy: writeChannelBootstrap.policy, managedCoreUrl: managedServer?.url ?? null,
  });
}

async function createWindow(boot: WindowBootInfo | null = null): Promise<void> {
  const url = boot?.url ?? DEV_SERVER_URL;
  mainWindow = createMainWindow(app.getPath('userData'), url, boot, {
    deferShow: bootSession?.enabled ?? false,
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  // M4 伴身：桌宠存活时关主窗仅隐藏（双击桌宠可唤回）；prepareQuit 后正常退出
  mainWindow.on('close', (event) => {
    petManager?.handleMainClose(event);
  });
  bootSession?.attachMainWindow(mainWindow);

  // 开发态默认不自动开 DevTools：独立（detach）窗口在 Windows 上会与主窗口
  // 竞争键盘焦点，偶发造成页面输入框「有光标但打不出字」（需重开窗口才恢复）。
  // 需要时用菜单「视图 → 开发者工具」（Ctrl+Shift+I），或设 WBFM_DEVTOOLS=detach
  // 恢复旧的启动自动弹出行为。
  if (isDev && getEnvFlag('devtools') === 'detach') {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }
}

// 退出时回收全局快捷键、控制通道（指示圈/发现文件）、托管服务与密码桥
app.on('will-quit', async (event) => {
  globalShortcut.unregisterAll();
  serverSupervision?.dispose();
  serverSupervision = null;
  // 无异步收尾资源时：控制通道指示圈/发现文件同步清理后走默认退出
  if (!managedServer && !cipherEndpoint && !computerControl?.channel) {
    computerControl?.shutdownSync();
    return;
  }
  event.preventDefault();
  try {
    await computerControl?.close();
    await managedServer?.stop();
    await cipherEndpoint?.close();
  } finally {
    managedServer = null;
    cipherEndpoint = null;
    computerControl = null;
    app.exit(0);
  }
});
