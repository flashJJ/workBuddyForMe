import { copyFileSync, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { expect, test, _electron, type ElectronApplication } from '@playwright/test';

const execFileAsync = promisify(execFile);

/**
 * v7.10 Task 0/4：桌面写通道默认关闭（写路由无票据一律 403 pre_execution）。
 * - 打包/托管链路（WorkBuddyForMe.exe）：托管服务就绪后写策略为 dispatch_enabled，
 *   无票据请求在在线 redeem 前拒绝（403 ticket_required），不执行任何 handler/input；
 * - SAC 开启时同 smoke.spec.ts：官方签名 electron.exe 宿主 + app.asar（开发壳默认写关闭
 *   → 403 write_channel_disabled）。
 * 本 spec 保留为 nut-js 原生依赖打包/加载（asarUnpack）与只读通道冒烟证据；
 * 受守卫写链路（RouteTicket + 在线 redeem → 真实 handler）需打包/托管主证据 E2E（见 tasks.md 缺口）。
 */
const releaseDir = process.env.WBFM_RELEASE_DIR
  ? path.resolve(__dirname, '..', process.env.WBFM_RELEASE_DIR)
  : path.join(__dirname, '..', 'release', 'win-unpacked');
const packagedExe = path.join(releaseDir, 'WorkBuddyForMe.exe');
const asarPath = path.join(releaseDir, 'resources', 'app.asar');
const officialElectron = path.join(__dirname, '..', '..', '..', 'node_modules', 'electron', 'dist', 'electron.exe');
const packagedServerPath = path.join(releaseDir, 'resources', 'server', 'apps', 'web', 'server.js');
const useOfficialElectron = process.env.WBFM_SAC_BLOCKED === '1';

const WRITE_DISABLED = {
  ok: false,
  phase: 'pre_execution',
  errorCode: 'write_channel_disabled',
  reasonCode: 'DESKTOP_WRITE_DISABLED',
};

/** 打包/托管写通道启用后：无 `x-wbfm-action-ticket` 票头的写请求在 redeem 前拒绝 */
const WRITE_TICKET_REQUIRED = {
  ok: false,
  phase: 'pre_execution',
  errorCode: 'ticket_required',
  reasonCode: 'TICKET_REQUIRED',
};

const EXPECTED_WRITE_REJECTION = useOfficialElectron ? WRITE_DISABLED : WRITE_TICKET_REQUIRED;

function ensureElectronHost(): string {
  const hostExe = path.join(releaseDir, 'WbfmElectronHost.exe');
  if (!existsSync(hostExe)) copyFileSync(officialElectron, hostExe);
  return hostExe;
}

let electronApp: ElectronApplication;
let dataRoot = '';

async function postChannel(
  info: { url: string; token: string },
  route: string,
  body: unknown,
): Promise<{ status: number; json: unknown }> {
  const res = await fetch(`${info.url}${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${info.token}` },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

async function readChannelInfo(): Promise<{ url: string; token: string }> {
  const channelFile = path.join(dataRoot, 'computer-channel.json');
  // 打包托管链路需先 fork Next server 并等待健康检查，冷启动可能超过 15s（启动 splash 上限 30s）
  await expect.poll(() => existsSync(channelFile), { timeout: 45_000 }).toBe(true);
  return JSON.parse(readFileSync(channelFile, 'utf8')) as { url: string; token: string };
}

test.beforeAll(async () => {
  const dataRootDir = mkdtempSync(path.join(tmpdir(), 'wbfm-m2-data-'));
  dataRoot = dataRootDir;
  const userData = mkdtempSync(path.join(tmpdir(), 'wbfm-m2-user-'));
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
  await electronApp.firstWindow();
});

test.afterAll(async () => {
  const pid = electronApp?.process().pid;
  // close() 在失败/受限桌面可能永久挂起，仅结束本次拉起的隔离应用进程树（/T 覆盖其子进程）
  if (pid) {
    await execFileAsync('taskkill', ['/PID', String(pid), '/T', '/F']).catch(() => undefined);
  }
});

test('只读通道冒烟：读取鼠标位置 200，写路由无票据 403 拒绝且位置未变', async () => {
  const info = await readChannelInfo();

  // 只读通道（nut-js 原生依赖打包/加载烟测）
  const before = await postChannel(info, '/input/mouse-position', {});
  expect(before.status).toBe(200);
  const beforePos = before.json as { x: number; y: number };

  // v7.10 Task 0/4：无票据写请求在在线 redeem 前拒绝（打包托管 dispatch_enabled → ticket_required）
  const moved = await postChannel(info, '/input/mouse-move', { x: 120, y: 120 });
  expect(moved.status).toBe(403);
  expect(moved.json).toEqual(EXPECTED_WRITE_REJECTION);

  const after = await postChannel(info, '/input/mouse-position', {});
  expect(after.status).toBe(200);
  expect(after.json).toEqual(beforePos);

  // 未知路由仍 404
  expect((await postChannel(info, '/input/nope', {})).status).toBe(404);
});

test('写通道负例：无票据启动/聚焦/点击/键入/按键均 403 且不产生记事本副作用', async () => {
  test.setTimeout(90_000);
  const info = await readChannelInfo();
  const titleKey = 'wbfm-m2-e2e';
  const filePath = path.join(tmpdir(), `${titleKey}-${Date.now()}.txt`);

  const cases: Array<[string, unknown]> = [
    ['/app/launch', { target: 'notepad.exe', args: [filePath] }],
    ['/windows/focus', { handle: '0x0' }],
    ['/input/mouse-click', { x: 10, y: 10, button: 'left' }],
    ['/input/keyboard-type', { text: 'WBFM-M2-UIA' }],
    ['/input/keyboard-press', { keys: ['enter'] }],
  ];
  for (const [route, body] of cases) {
    const res = await postChannel(info, route, body);
    expect(res.status, route).toBe(403);
    expect(res.json, route).toEqual(EXPECTED_WRITE_REJECTION);
  }

  // 给可能的错误副作用留出窗口，再确认未启动记事本、未生成文件
  await new Promise((resolve) => setTimeout(resolve, 800));
  const winsRes = await postChannel(info, '/windows/list', {});
  expect(winsRes.status).toBe(200);
  const wins = (winsRes.json as { windows: Array<{ title: string }> }).windows;
  expect(wins.some((w) => w.title.includes(titleKey))).toBe(false);
  expect(existsSync(filePath)).toBe(false);
});
