import { copyFileSync, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, _electron, type ElectronApplication, type Page } from '@playwright/test';
import { waitForMainWindow } from './helpers/main-window';

/**
 * Electron 冒烟（TR-35.1）：在 pack:dir 生产构建产物上启动，
 * 验证窗口标题、首页渲染、四模块导航与安全基线
 * （webPreferences 安全开关、仅回环监听、托管令牌强制校验）。
 *
 * Smart App Control 开启时（run-e2e.mjs 注入 WBFM_SAC_BLOCKED=1），
 * 未签名打包 exe 必被系统拦截，降级为官方签名 electron.exe 加载
 * 打包产物 app.asar + WBFM_SERVER_PATH 指向打包内 standalone server，
 * 生产链路（fork server / cipher 桥 / 令牌守卫）验证等价。
 */
const releaseDir = process.env.WBFM_RELEASE_DIR
  ? path.resolve(__dirname, '..', process.env.WBFM_RELEASE_DIR)
  : path.join(__dirname, '..', 'release', 'win-unpacked');
const packagedExe = path.join(releaseDir, 'WorkBuddyForMe.exe');
const asarPath = path.join(releaseDir, 'resources', 'app.asar');
const officialElectron = path.join(__dirname, '..', '..', '..', 'node_modules', 'electron', 'dist', 'electron.exe');
const packagedServerPath = path.join(releaseDir, 'resources', 'server', 'apps', 'web', 'server.js');
const useOfficialElectron = process.env.WBFM_SAC_BLOCKED === '1';

/**
 * 复制官方 electron.exe 作为宿主：字节不变（签名与 hash 一致，SAC 放行），
 * 但 exe 名 ≠ electron 使 app.isPackaged === true，从而走完整生产链路
 * （托管 server + cipher 桥 + 令牌注入），与真实打包行为等价。
 */
function ensureElectronHost(): string {
  const hostExe = path.join(releaseDir, 'WbfmElectronHost.exe');
  if (!existsSync(hostExe)) copyFileSync(officialElectron, hostExe);
  return hostExe;
}

let electronApp: ElectronApplication;
let page: Page;
let dataRoot = '';

interface WbfmBridge {
  token: string;
  baseUrl: string;
  isManaged: boolean;
}

test.beforeAll(async () => {
  // 数据根与 userData 均重定向到临时目录：
  // 避免污染真实用户数据，也避免残留实例的单实例锁阻塞本次启动
  const dataRootDir = mkdtempSync(path.join(tmpdir(), 'wbfm-smoke-data-'));
  dataRoot = dataRootDir;
  const userData = mkdtempSync(path.join(tmpdir(), 'wbfm-smoke-user-'));
  electronApp = await _electron.launch({
    executablePath: useOfficialElectron ? ensureElectronHost() : packagedExe,
    args: useOfficialElectron ? [asarPath] : [],
    timeout: 120_000,
    env: {
      ...process.env,
      WBFM_DATA_ROOT: dataRootDir,
      WBFM_USER_DATA_DIR: userData,
      ...(useOfficialElectron ? { WBFM_SERVER_PATH: packagedServerPath } : {}),
    } as Record<string, string>,
  });
  page = await waitForMainWindow(electronApp);
  await page.waitForLoadState('domcontentloaded');
  // 全新数据根会异步弹出首次使用向导，遮罩会拦截侧栏导航点击；等它出现后跳过
  const onboardingSkip = page.getByRole('button', { name: /跳过|Skip/ });
  await expect(onboardingSkip).toBeVisible({ timeout: 30_000 });
  await onboardingSkip.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test.afterAll(async () => {
  await electronApp?.close();
});

test('窗口标题与首页渲染（重定向到 /chat）', async () => {
  await expect(page).toHaveTitle('WorkBuddyForMe', { timeout: 90_000 });
  await expect(page.getByTestId('chat-page')).toBeVisible({ timeout: 90_000 });
});

test('导航覆盖对话/知识库/助手/设置四模块', async () => {
  const appVersion = await electronApp.evaluate(({ app }) => app.getVersion());
  // v7.14 起知识库/助手收进可折叠「工作台」分组（默认折叠）；先展开再断言
  await page.getByTestId('sidebar-workbench-toggle').click();
  await expect(page.getByTestId('sidebar-workbench-group')).toBeVisible();
  await page.getByRole('link', { name: /知识库/ }).click();
  await expect(page.getByTestId('kb-sidebar')).toBeVisible();

  await page.getByRole('link', { name: /助手/ }).click();
  await expect(page.getByTestId('assistant-grid')).toBeVisible();

  await page.getByRole('link', { name: /设置/ }).click();
  // v7.14：设置默认「普通」模式（6 卡）；切到高级后才渲染 defaults/about 等旧面板
  await expect(page.getByTestId('settings-simple')).toBeVisible();
  await page.getByTestId('settings-switch-advanced').click();
  await expect(page.getByTestId('defaults-panel')).toBeVisible({ timeout: 30_000 });
  // about 分组在页面下方：按需挂载门控（SettingsSectionGate）需要滚动接近后才渲染
  await page.getByTestId('settings-section-about').scrollIntoViewIfNeeded();
  // M3：关于面板渲染版本号与更新通道（updater 桥经 preload 注入）
  await expect(page.getByTestId('about-panel')).toBeVisible({ timeout: 30_000 });
  // 版本号随 package 版本走（M4 bump 到 2.5.0 时无需再改断言）
  await expect(page.getByTestId('about-version')).toHaveText(`v${appVersion}`);

  await page.getByRole('link', { name: '对话', exact: true }).click();
  await expect(page.getByTestId('chat-page')).toBeVisible();
});

test('安全基线：webPreferences 安全开关与仅回环监听', async () => {
  const prefs = await electronApp.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]!;
    const webPreferences = win.webContents.getLastWebPreferences();
    return {
      contextIsolation: webPreferences?.contextIsolation ?? null,
      nodeIntegration: webPreferences?.nodeIntegration ?? null,
      sandbox: webPreferences?.sandbox ?? null,
      url: win.webContents.getURL(),
    };
  });

  expect(prefs.contextIsolation).toBe(true);
  expect(prefs.nodeIntegration).toBe(false);
  expect(prefs.sandbox).toBe(true);
  expect(prefs.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\//);
});

test('v0.7 M1 控制通道：发现文件可读，无 token 401，带 token 截图为 PNG', async () => {
  // 发现文件由主进程启动时写入数据根（WBFM_DATA_ROOT 已重定向到临时目录）
  const channelFile = path.join(dataRoot, 'computer-channel.json');
  await expect
    .poll(() => existsSync(channelFile), { timeout: 15_000 })
    .toBe(true);
  const info = JSON.parse(readFileSync(channelFile, 'utf8')) as {
    version: number;
    url: string;
    token: string;
  };
  expect(info.version).toBe(1);
  expect(info.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  expect(info.token).toBeTruthy();

  const snapshotUrl = `${info.url}/screen/snapshot`;
  // 无 token 拒绝
  const denied = await fetch(snapshotUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ scope: 'fullscreen' }),
  });
  expect(denied.status).toBe(401);

  // 带 token 截图：返回 PNG 且尺寸契约完整
  const allowed = await fetch(snapshotUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${info.token}` },
    body: JSON.stringify({ scope: 'fullscreen' }),
  });
  expect(allowed.status).toBe(200);
  const snap = (await allowed.json()) as {
    imageBase64: string;
    mimeType: string;
    width: number;
    height: number;
    scaleFactor: number;
  };
  expect(snap.mimeType).toBe('image/png');
  expect(snap.width).toBeGreaterThan(0);
  expect(snap.height).toBeGreaterThan(0);
  expect(snap.scaleFactor).toBeGreaterThan(0);
  expect(snap.scaleFactor).toBeLessThanOrEqual(1);
  // PNG 魔数：0x89 0x50 0x4e 0x47
  const png = Buffer.from(snap.imageBase64, 'base64');
  expect([...png.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
});

test('托管令牌：无令牌 401 拒绝，携带令牌放行', async () => {
  const bridge = await page.evaluate((): Partial<WbfmBridge> => {
    const wbfm = (window as { wbfm?: WbfmBridge }).wbfm;
    return { token: wbfm?.token, baseUrl: wbfm?.baseUrl, isManaged: wbfm?.isManaged };
  });

  expect(bridge.isManaged).toBe(true);
  expect(bridge.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  expect(bridge.token).toBeTruthy();

  const denied = await fetch(`${bridge.baseUrl}/api/health`);
  expect(denied.status).toBe(401);

  const allowed = await fetch(`${bridge.baseUrl}/api/health`, {
    headers: { 'x-wbfm-token': bridge.token! },
  });
  expect(allowed.status).toBe(200);
  const payload = (await allowed.json()) as { success: boolean; data: { status: string } };
  expect(payload.success).toBe(true);
  expect(payload.data.status).toBe('ok');
});
