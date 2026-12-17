#!/usr/bin/env node
/**
 * v7.8 Task 7 真机长跑/资源/接管/环境矩阵工装（隔离 data 根 + 独立 userData + 独立 Next dev/Electron）。
 * 用法：
 *   node scripts/avatar/v78-task7-suite.mjs --mode=smoke
 *   node scripts/avatar/v78-task7-suite.mjs --mode=short --raw-dir=D:/caches/temp/wbfm-v78-t7-2026-12-17
 *   node scripts/avatar/v78-task7-suite.mjs --mode=long --duration-min=30 --raw-dir=...
 * 原始日志/样本写 raw-dir；仓内只保留汇总证据。
 */
import { spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync, closeSync, cpSync, existsSync, mkdirSync, openSync, writeFileSync,
} from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import koffi from 'koffi';
import { _electron as electronLauncher } from 'playwright';
import { sanitizeSamplerText } from './idle-presence-sample.mjs';
import {
  startTask3RafWindowInPage, stopTask3RafWindowInPage, installTask3RafProbeInPage,
} from './v78-task3-sample.mjs';
import { startElectronCounters } from './locomotion/v78-task3-resource.mjs';
import {
  readPetSnapshotInPage, runTask7FrameWindowInPage, task7MainPatch,
  task7PageProbeInit, task7ReadyInPage,
} from './locomotion/v78-task7-probes.mjs';
import {
  analyzeLongRun, evaluateTask7ResourceBudgets, evaluateWriteStats, round,
  summarizeCloseOpenRecords, summarizeCycleRecords, summarizeTakeoverRecords,
} from './locomotion/v78-task7-metrics.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '..', '..');
const DESKTOP_DIR = path.join(REPO_ROOT, 'apps', 'desktop');
const ELECTRON_EXE = path.join(REPO_ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const SANDBOX_HOST = path.join(REPO_ROOT, 'packages', 'sandbox', 'src', 'host-entry.mjs');
export const DEFAULT_SOURCE_DATA = 'D:/caches/temp/wbfm-v74-vrm1/data';
export const DEFAULT_RAW_DIR = 'D:/caches/temp/wbfm-v78-t7-2026-12-17';
const DEV_PORT = 42337;
const DEV_URL = `http://127.0.0.1:${DEV_PORT}`;
export const MODELS = [
  { token: 'vrm:builtin:feibi', short: 'vrm0', expectRig: 'vrm0' },
  { token: 'vrm:vrm-599fc2c0-b347-4b31-8bc3-1fd9ea2dc0e6.vrm', short: 'vrm1', expectRig: 'vrm1' },
];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const DEBUG_T7 = process.env.T7_DEBUG === '1';
let resourceDurationMs = 30_000;

function parseArgs(argv) {
  const options = {
    mode: 'smoke', rawDir: DEFAULT_RAW_DIR, durationMin: 30, out: null,
    dataRoot: null, keepData: true, resourceSeconds: 30, only: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const [key, inline] = argv[i].split('=', 2);
    const value = () => inline ?? argv[++i];
    if (key === '--mode') options.mode = value();
    else if (key === '--raw-dir') options.rawDir = value();
    else if (key === '--duration-min') options.durationMin = Number(value());
    else if (key === '--out') options.out = value();
    else if (key === '--data-root') options.dataRoot = value();
    else if (key === '--resource-seconds') options.resourceSeconds = Number(value());
    else if (key === '--only') options.only = value();
    else throw new Error(`未知参数：${key}`);
  }
  options.rawDir = path.resolve(options.rawDir);
  return options;
}

function killTree(pid) {
  if (!pid) return;
  try { spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); }
  catch { /* ignore */ }
}

function portOpen(port, timeoutMs = 800) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    const done = (ok) => { socket.destroy(); resolve(ok); };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

export function ensureIsolatedData(rawDir, explicit = null) {
  const dataRoot = explicit ? path.resolve(explicit) : path.join(rawDir, 'data');
  const vrmDir = path.join(dataRoot, 'vrm-avatars');
  if (!existsSync(vrmDir)) {
    if (!existsSync(DEFAULT_SOURCE_DATA)) throw new Error(`Task3 隔离数据根不存在：${DEFAULT_SOURCE_DATA}`);
    mkdirSync(path.dirname(dataRoot), { recursive: true });
    cpSync(DEFAULT_SOURCE_DATA, dataRoot, { recursive: true });
  }
  return dataRoot;
}

export async function startNextDev({ dataRoot, rawDir }) {
  if (await portOpen(DEV_PORT)) throw new Error(`端口 ${DEV_PORT} 已被占用，先清理残留 dev 进程`);
  mkdirSync(rawDir, { recursive: true });
  const logPath = path.join(rawDir, 'next-dev.log');
  const fd = openSync(logPath, 'a');
  const child = spawn('pnpm', [
    '--filter', '@wbfm/web', 'exec', 'next', 'dev', '-H', '127.0.0.1', '-p', String(DEV_PORT), '--turbopack',
  ], {
    cwd: REPO_ROOT, shell: true, stdio: ['ignore', fd, fd],
    env: {
      ...process.env,
      WBFM_DATA_ROOT: dataRoot,
      WBFM_SANDBOX_HOST: SANDBOX_HOST,
      NODE_OPTIONS: process.env.NODE_OPTIONS ?? '--max-old-space-size=4096',
    },
  });
  let exited = false;
  child.on('exit', () => { exited = true; });
  const deadline = Date.now() + 120_000;
  for (;;) {
    if (exited) throw new Error(`Next dev 提前退出，见 ${logPath}`);
    try {
      const res = await fetch(DEV_URL, { method: 'GET' });
      if (res.status > 0) break;
    } catch { /* not ready */ }
    if (Date.now() > deadline) throw new Error(`等待 Next dev 超时：${DEV_URL}`);
    await sleep(500);
  }
  return {
    child, logPath,
    stop: async () => {
      killTree(child.pid);
      closeSync(fd);
      await sleep(800);
    },
  };
}

export async function launchElectronApp({ dataRoot, userDataDir, rawDir, label }) {
  mkdirSync(userDataDir, { recursive: true });
  mkdirSync(rawDir, { recursive: true });
  const marker = path.join(userDataDir, 'pet-first-run.json');
  if (!existsSync(marker)) {
    writeFileSync(marker, JSON.stringify({ openedAt: new Date().toISOString() }), 'utf8');
  }
  const logPath = path.join(rawDir, `electron-${label}.log`);
  const app = await electronLauncher.launch({
    executablePath: ELECTRON_EXE,
    args: ['.', '--no-proxy-server'],
    cwd: DESKTOP_DIR,
    timeout: 120_000,
    env: {
      ...process.env,
      WBFM_DEV: '1',
      WBFM_DEV_SERVER_URL: DEV_URL,
      WBFM_DEBUG_PORT: '0',
      WBFM_DATA_ROOT: dataRoot,
      WBFM_USER_DATA_DIR: userDataDir,
      WBFM_SANDBOX_HOST: SANDBOX_HOST,
      WBFM_T7: '1',
    },
  });
  const proc = app.process();
  const pipe = (chunk) => { try { appendFileSync(logPath, chunk); } catch { /* ignore */ } };
  proc.stdout?.on('data', pipe);
  proc.stderr?.on('data', pipe);
  await app.evaluate(task7MainPatch, Date.now());
  await app.evaluate(({ app: electronApp }) => ({
    isPackaged: electronApp.isPackaged,
    userData: electronApp.getPath('userData'),
    version: electronApp.getVersion(),
  })).then((info) => { try { appendFileSync(logPath, `[t7] app=${JSON.stringify(info)}\n`); } catch { /* ignore */ } });
  await app.context().addInitScript(task7PageProbeInit);
  return { app, logPath };
}

export async function getWindowInfos(app) {
  const result = [];
  for (const page of app.windows()) {
    if (page.isClosed()) continue;
    const info = await page.evaluate(async () => {
      let role = null;
      try {
        role = (await window.wbfm?.appWindow?.getRole?.()) ?? null;
      } catch { role = null; }
      return {
        role,
        url: location.href,
        title: document.title,
        inner: [window.innerWidth, window.innerHeight],
        hasPetBridge: typeof window.wbfm?.pet?.open === 'function',
      };
    }).catch(() => null);
    if (info) result.push({ page, ...info });
  }
  return result;
}

export async function getPageByRole(app, role, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const infos = await getWindowInfos(app);
    const matches = infos.filter((item) => item.role === role ||
      (role === 'pet' && item.url.includes('/pet')) ||
      (role === 'main' && item.hasPetBridge));
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) {
      throw new Error(`找到多个 ${role} 窗口：${JSON.stringify(matches.map((m) => ({ role: m.role, url: m.url })))}`);
    }
    if (Date.now() > deadline) {
      throw new Error(`等待 ${role} 窗口超时；当前=${JSON.stringify(infos.map((i) => ({ role: i.role, url: i.url })))}`);
    }
    await sleep(300);
  }
}

export async function getMainState(app) {
  return app.evaluate(() => {
    const state = globalThis.__wbfmT7;
    if (!state?.describe) return { error: 't7-main-patch-missing' };
    return state.describe();
  });
}

export async function managerCall(app, method, args = []) {
  return app.evaluate((_electron, payload) => {
    const pm = globalThis.__wbfmPetManager;
    if (!pm) return { ok: false, error: 'no-manager' };
    try {
      return { ok: true, value: pm[payload.method]?.(...payload.args) };
    } catch (error) {
      return { ok: false, error: String(error?.message ?? error) };
    }
  }, { method, args });
}

export async function setupPetBounds(app, bounds) {
  return app.evaluate(({ BrowserWindow }, rect) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('/pet'));
    if (!win) return false;
    return globalThis.__wbfmT7?.setupBounds?.(win, rect) ?? false;
  }, bounds);
}

export async function resetMainStats(app) {
  await app.evaluate(() => globalThis.__wbfmT7?.reset?.());
}

export async function mainWrites(app, sinceMs = null, untilMs = null) {
  return app.evaluate((_electron, range) =>
    globalThis.__wbfmT7?.writesSnapshot?.(range.sinceMs, range.untilMs) ?? [], { sinceMs, untilMs });
}

export async function waitForMain(app, predicate, timeoutMs = 8000, label = '') {
  const started = Date.now();
  let last = null;
  for (;;) {
    last = await getMainState(app).catch(() => null);
    if (last && predicate(last)) return { state: last, elapsedMs: Date.now() - started };
    if (DEBUG_T7 && last && Date.now() - (waitForMain._lastLog ?? 0) >= 500) {
      waitForMain._lastLog = Date.now();
      console.log(`[wait ${label}]`, JSON.stringify({
        roam: last.manager?.roam?.state ?? null, roaming: last.manager?.roaming ?? null,
        sup: last.manager?.supervisorDebug ?? null, writes: last.stats?.productCount ?? null,
        fg: osForegroundInfo(),
        wins: last.windows?.map((w) => ({ hwnd: w.hwnd, focused: w.focused, fullscreen: w.fullscreen,
          url: String(w.url).slice(0, 32), bounds: w.bounds })),
      }));
    }
    if (Date.now() - started > timeoutMs) {
      throw new Error(`等待主进程状态超时：${label}；last=${JSON.stringify({
        roam: last?.manager?.roam?.state ?? null, roaming: last?.manager?.roaming ?? null,
        supervisor: last?.manager?.supervisorDebug ?? null,
        productCount: last?.stats?.productCount ?? null,
        fg: osForegroundInfo(),
      })}`);
    }
    await sleep(50);
  }
}

const watchedPages = new WeakSet();
export function watchPageErrors(page, bucket, label = 'pet') {
  if (watchedPages.has(page)) return;
  watchedPages.add(page);
  page.on('pageerror', (error) => {
    const message = sanitizeSamplerText(error?.message ?? String(error));
    bucket.push({ label, message });
  });
}

export async function waitPetReady(page, { expectRig = null, timeoutMs = 120_000 } = {}) {
  const started = Date.now();
  let last = null;
  for (;;) {
    last = await page.evaluate(task7ReadyInPage).catch(() => null);
    if (last?.ready && last.bones?.hips && last.bones?.feet && last.roamingLayerReady &&
        (!expectRig || last.rig === expectRig)) {
      return { ...last, waitedMs: Date.now() - started };
    }
    if (Date.now() - started > timeoutMs) {
      throw new Error(`等待桌宠 VRM/漫游层就绪超时：expectRig=${expectRig} last=${JSON.stringify(last)}`);
    }
    await sleep(400);
  }
}

export async function readPetSnapshot(page) {
  return page.evaluate(readPetSnapshotInPage);
}

export async function openPet(app, mainPage, modelToken) {
  const opened = await mainPage.evaluate(async (token) => {
    try { return Boolean(await window.wbfm?.pet?.open?.(token)); } catch { return false; }
  }, modelToken);
  if (!opened) throw new Error(`pet:open 返回 false（${modelToken}）`);
  const { page } = await getPageByRole(app, 'pet', 45_000);
  return page;
}

export async function closePet(app, mainPage) {
  await mainPage.evaluate(async () => {
    try { await window.wbfm?.pet?.close?.(); } catch { /* ignore */ }
  });
  const deadline = Date.now() + 15_000;
  for (;;) {
    const infos = await getWindowInfos(app);
    if (!infos.some((item) => item.role === 'pet' || item.url.includes('/pet'))) return;
    if (Date.now() > deadline) throw new Error('等待桌宠窗关闭超时');
    await sleep(150);
  }
}

export async function reportRoamConfig(petPage, config) {
  await petPage.evaluate((cfg) => {
    window.wbfm?.pet?.reportRoamingConfig?.(cfg);
  }, { scope: 'current-display', pausePolicy: 'conservative', ...config });
}

function cursorApi() {
  try {
    const user32 = koffi.load('user32.dll');
    return {
      SetCursorPos: user32.func('bool __stdcall SetCursorPos(int x, int y)'),
      SetForegroundWindow: user32.func('bool __stdcall SetForegroundWindow(void* hwnd)'),
      keybd_event: user32.func('void __stdcall keybd_event(uint8_t vk, uint8_t scan, uint32_t flags, uintptr_t extra)'),
    };
  } catch {
    return null;
  }
}

let osUser32Cache;
function osApi() {
  if (osUser32Cache !== undefined) return osUser32Cache;
  try {
    const user32 = koffi.load('user32.dll');
    const kernel32 = koffi.load('kernel32.dll');
    osUser32Cache = {
      GetForegroundWindow: user32.func('void* __stdcall GetForegroundWindow()'),
      GetShellWindow: user32.func('void* __stdcall GetShellWindow()'),
      GetWindowRect: user32.func('bool __stdcall GetWindowRect(void* h, _Out_ void* r)'),
      MonitorFromWindow: user32.func('void* __stdcall MonitorFromWindow(void* h, uint32_t f)'),
      GetMonitorInfoW: user32.func('bool __stdcall GetMonitorInfoW(void* m, _Inout_ void* info)'),
      SetForegroundWindow: user32.func('bool __stdcall SetForegroundWindow(void* h)'),
      SetCursorPos: user32.func('bool __stdcall SetCursorPos(int x, int y)'),
      GetCursorPos: user32.func('bool __stdcall GetCursorPos(_Out_ void* p)'),
      WindowFromPoint: user32.func('void* __stdcall WindowFromPoint(int64_t point)'),
      GetAncestor: user32.func('void* __stdcall GetAncestor(void* h, uint32_t flags)'),
      BringWindowToTop: user32.func('bool __stdcall BringWindowToTop(void* h)'),
      ShowWindow: user32.func('bool __stdcall ShowWindow(void* h, int cmd)'),
      keybd_event: user32.func('void __stdcall keybd_event(uint8_t vk, uint8_t scan, uint32_t flags, uintptr_t extra)'),
      mouse_event: user32.func('void __stdcall mouse_event(uint32_t flags, uint32_t dx, uint32_t dy, uint32_t data, uintptr_t extra)'),
      GetWindowThreadProcessId: user32.func('uint32_t __stdcall GetWindowThreadProcessId(void* h, _Out_ void* pid)'),
      AttachThreadInput: user32.func('bool __stdcall AttachThreadInput(uint32_t a, uint32_t b, bool attach)'),
      GetCurrentThreadId: kernel32.func('uint32_t __stdcall GetCurrentThreadId()'),
    };
  } catch (error) {
    osUser32Cache = { error: String(error?.message ?? error) };
  }
  return osUser32Cache;
}
function osForegroundInfo() {
  try {
    const api = osApi();
    if (api.error) return { error: api.error };
    const hwnd = api.GetForegroundWindow();
    const shell = api.GetShellWindow();
    const rect = Buffer.alloc(16);
    api.GetWindowRect(hwnd, rect);
    const monitor = api.MonitorFromWindow(hwnd, 2);
    const info = Buffer.alloc(40);
    info.writeUInt32LE(40, 0);
    api.GetMonitorInfoW(monitor, info);
    const pidBuf = Buffer.alloc(4);
    api.GetWindowThreadProcessId(hwnd, pidBuf);
    const read = (buf, offset) => ({
      left: buf.readInt32LE(offset), top: buf.readInt32LE(offset + 4),
      right: buf.readInt32LE(offset + 8), bottom: buf.readInt32LE(offset + 12),
    });
    return {
      hwnd: Number(koffi.address(hwnd)), shell: Number(koffi.address(shell)),
      pid: pidBuf.readUInt32LE(0),
      window: read(rect, 0), monitor: read(info, 4), work: read(info, 20),
    };
  } catch (error) {
    return { error: String(error?.message ?? error) };
  }
}
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function forceWindowForeground(hwnd, bounds = null, originalCursor = null) {
  const api = osApi();
  if (api.error || !hwnd) return false;
  try {
    const isFg = () => Number(koffi.address(api.GetForegroundWindow())) === hwnd;
    if (isFg()) return true;
    // 真实点击标题栏让 Windows 将前台授予本应用（后台进程 SetForegroundWindow 会被前台锁拒绝）
    if (bounds && typeof bounds.x === 'number' && typeof bounds.width === 'number') {
      const clickX = Math.round(bounds.x + bounds.width / 2);
      const clickY = Math.round(bounds.y + 14);
      if (DEBUG_T7) console.log('[forceClickBegin]', JSON.stringify({ hwnd, clickX, clickY, apiErr: api.error ?? null }));
      const setOk = api.SetCursorPos(clickX, clickY);
      if (DEBUG_T7) console.log('[forceClickSet]', JSON.stringify({ setOk }));
      sleepSync(45);
      api.mouse_event(0x0002, 0, 0, 0, 0);
      sleepSync(18);
      api.mouse_event(0x0004, 0, 0, 0, 0);
      sleepSync(55);
      if (DEBUG_T7) {
        try {
          const cursorBuf = Buffer.alloc(8);
          api.GetCursorPos(cursorBuf);
          console.log('[forceClick]', JSON.stringify({
            hwnd, clickX, clickY,
            cursorRead: [cursorBuf.readInt32LE(0), cursorBuf.readInt32LE(4)],
            fgAfter: Number(koffi.address(api.GetForegroundWindow())),
          }));
        } catch (e) { console.log('[forceClickLogErr]', String(e?.message ?? e)); }
      }
      if (originalCursor) {
        try { api.SetCursorPos(Math.round(originalCursor.x), Math.round(originalCursor.y)); } catch { /* ignore */ }
        sleepSync(40);
      }
      if (isFg()) return true;
    }
    api.ShowWindow(hwnd, 9);
    api.BringWindowToTop(hwnd);
    api.SetForegroundWindow(hwnd);
    sleepSync(80);
    if (isFg()) return true;
    const fgHwnd = api.GetForegroundWindow();
    const pidBuf = Buffer.alloc(4);
    const fgThread = api.GetWindowThreadProcessId(fgHwnd, pidBuf);
    const curThread = api.GetCurrentThreadId();
    if (fgThread) {
      api.AttachThreadInput(curThread, fgThread, true);
      api.BringWindowToTop(hwnd);
      api.SetForegroundWindow(hwnd);
      api.AttachThreadInput(curThread, fgThread, false);
      sleepSync(80);
    }
    return isFg();
  } catch (error) {
    if (DEBUG_T7) console.log('[forceErr]', JSON.stringify({ stage: 'force', message: String(error?.message ?? error) }));
    return false;
  }
}

function coversMonitor(fg) {
  if (!fg?.window || !fg?.monitor) return false;
  const tol = 2;
  return fg.window.left <= fg.monitor.left + tol && fg.window.top <= fg.monitor.top + tol &&
    fg.window.right >= fg.monitor.right - tol && fg.window.bottom >= fg.monitor.bottom - tol;
}

/** 隔离环境宿主可能有全屏前台应用（如 Trae）间歇抢焦点；仅在外部全屏抢焦点时真实点击回本应用的非全屏焦点助手窗。 */
function createForegroundGuard(app, electronPid, focusTarget = null) {
  let stopped = false;
  let busy = false;
  let timer = null;
  let mainInfo = focusTarget ? { ...focusTarget } : null;
  const stats = { interventions: 0, checks: 0, errors: [], target: focusTarget ? 'focus-helper' : 'main' };
  const refreshMain = async () => {
    mainInfo = await app.evaluate(({ BrowserWindow }) => {
      const helper = globalThis.__wbfmT7FocusHelper;
      if (helper && !helper.isDestroyed()) {
        try {
          const buf = helper.getNativeWindowHandle();
          return {
            hwnd: buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0),
            bounds: helper.getBounds(),
          };
        } catch { /* fallthrough */ }
      }
      const main = BrowserWindow.getAllWindows().find((w) => {
        const url = w.webContents.getURL();
        return url.includes('/chat') || (!url.includes('/pet') && w.isVisible());
      });
      if (!main) return null;
      try {
        const buf = main.getNativeWindowHandle();
        return {
          hwnd: buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0),
          bounds: main.getBounds(),
        };
      } catch {
        return null;
      }
    }).catch(() => null);
  };
  const tick = async () => {
    if (stopped || busy) return;
    busy = true;
    try {
      stats.checks += 1;
      if (!mainInfo) await refreshMain();
      if (!mainInfo) return;
      const fg = osForegroundInfo();
      if (fg?.error || !fg?.hwnd || fg.hwnd === mainInfo.hwnd) return;
      if (fg.pid === electronPid) return; // 本应用窗口（含故意全屏测试窗/焦点助手）不干预
      if (!coversMonitor(fg)) return; // 非全屏外部窗口不会触发 conservative 暂停
      stats.interventions += 1;
      let ok = forceWindowForeground(mainInfo.hwnd, mainInfo.bounds, null);
      if (!ok) {
        await refreshMain();
        if (mainInfo) ok = forceWindowForeground(mainInfo.hwnd, mainInfo.bounds, null);
      }
      if (DEBUG_T7) console.log('[guard]', JSON.stringify({ fgHwnd: fg.hwnd, fgPid: fg.pid, ok }));
    } catch (error) {
      if (stats.errors.length < 5) stats.errors.push(String(error?.message ?? error));
    } finally {
      busy = false;
    }
  };
  return {
    start() {
      if (timer) return;
      refreshMain();
      timer = setInterval(tick, 60);
    },
    async stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      timer = null;
      await sleep(150);
    },
    stats,
  };
}

async function createFocusHelper(app) {
  const info = await app.evaluate(async ({ BrowserWindow, screen }) => {
    if (globalThis.__wbfmT7FocusHelper && !globalThis.__wbfmT7FocusHelper.isDestroyed()) {
      const buf = globalThis.__wbfmT7FocusHelper.getNativeWindowHandle();
      return {
        hwnd: buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0),
        bounds: globalThis.__wbfmT7FocusHelper.getBounds(),
      };
    }
    const d = screen.getPrimaryDisplay();
    const win = new BrowserWindow({
      x: d.workArea.x, y: d.workArea.y, width: 12, height: 12,
      frame: false, transparent: false, backgroundColor: '#101010',
      alwaysOnTop: true, skipTaskbar: true, focusable: true,
      resizable: false, minimizable: false, maximizable: false, show: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    });
    globalThis.__wbfmT7FocusHelper = win;
    await win.loadURL('data:text/html,<body style="margin:0;background:%23101010"></body>');
    win.setAlwaysOnTop(true, 'screen-saver');
    win.showInactive();
    const buf = win.getNativeWindowHandle();
    return {
      hwnd: buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0),
      bounds: win.getBounds(),
    };
  }).catch(() => null);
  await sleep(150);
  return info;
}

async function destroyFocusHelper(app) {
  await app.evaluate(({ BrowserWindow }) => {
    const helper = globalThis.__wbfmT7FocusHelper;
    globalThis.__wbfmT7FocusHelper = null;
    if (helper && !helper.isDestroyed()) helper.destroy();
  }).catch(() => null);
}

export async function focusMainWindow(app) {
  const hwndResult = await app.evaluate(({ BrowserWindow, app: electronApp, screen }) => {
    const main = BrowserWindow.getAllWindows().find((w) => {
      const url = w.webContents.getURL();
      return url.includes('/chat') || (!url.includes('/pet') && w.isVisible());
    });
    if (!main) return { hwnd: null };
    if (!main.isVisible()) main.show();
    main.focus();
    try { electronApp.focus({ steal: true }); } catch { /* ignore */ }
    try {
      const buf = main.getNativeWindowHandle();
      return {
        hwnd: buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0),
        bounds: main.getBounds(),
        cursor: screen.getCursorScreenPoint(),
      };
    } catch {
      return { hwnd: null };
    }
  }).catch(() => ({ hwnd: null }));
  await sleep(80);
  const beforeFg = osForegroundInfo();
  const ok = forceWindowForeground(hwndResult.hwnd, hwndResult.bounds, hwndResult.cursor);
  await sleep(120);
  let retryOk = ok;
  if (!ok) {
    // 二次尝试（窗口刚聚焦/恢复时首次点击可能只激活）
    retryOk = forceWindowForeground(hwndResult.hwnd, hwndResult.bounds, hwndResult.cursor);
    await sleep(100);
  }
  if (DEBUG_T7) {
    console.log('[focusMain]', JSON.stringify({
      hwnd: hwndResult.hwnd, bounds: hwndResult.bounds, cursor: hwndResult.cursor,
      beforeFg: beforeFg.hwnd, beforeWindow: beforeFg.window, ok, retryOk,
      afterFg: osForegroundInfo().hwnd, afterWindow: osForegroundInfo().window,
    }));
  }
}

async function readSettingsOnMain(mainPage) {
  return mainPage.evaluate(async () => {
    const res = await fetch('/api/voice/settings', { method: 'GET' });
    const json = await res.json().catch(() => null);
    return { status: res.status, data: json?.data ?? null, raw: json };
  });
}

async function putSettingsOnMain(mainPage, patch, { broadcast = true } = {}) {
  const res = await mainPage.evaluate(async (body) => {
    const response = await fetch('/api/voice/settings', {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    const json = await response.json().catch(() => null);
    if (response.ok && typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel('wbfm:settings-changed');
      channel.postMessage('updated');
      channel.close();
    }
    return { status: response.status, data: json?.data ?? null };
  }, patch);
  return res;
}

async function getPetSpatialContext(page) {
  return page.evaluate(async () => {
    try { return await window.wbfm?.pet?.getSpatialContext?.() ?? null; } catch { return null; }
  });
}

async function takeScreenshot(page, rawDir, name) {
  const file = path.join(rawDir, 'screens', `${name}.png`);
  mkdirSync(path.dirname(file), { recursive: true });
  try {
    await page.screenshot({ path: file, type: 'png' });
    return file;
  } catch {
    return null;
  }
}

async function ensurePetModel(app, mainPage, model, errors) {
  const infos = await getWindowInfos(app);
  const existing = infos.find((item) => item.role === 'pet' || item.url.includes('/pet')) ?? null;
  let page;
  if (!existing) {
    page = await openPet(app, mainPage, model.token);
  } else {
    const mainState = await getMainState(app);
    if (mainState.manager?.modelId !== model.token) {
      // 同步设置 avatarModelId，避免 pet 页设置兜底在热替换后把模型拉回旧值
      await putSettingsOnMain(mainPage, { avatarModelId: model.token });
      await sleep(300);
      const opened = await mainPage.evaluate(async (token) => {
        try { return Boolean(await window.wbfm?.pet?.open?.(token)); } catch { return false; }
      }, model.token);
      if (!opened) throw new Error(`pet:open 切换失败：${model.token}`);
      await sleep(500);
    }
    const after = await getPageByRole(app, 'pet', 30_000);
    page = after.page;
  }
  watchPageErrors(page, errors, `pet-${model.short}`);
  const ready = await waitPetReady(page, { expectRig: model.expectRig });
  return { page, ready };
}

function metricValue(metrics, name) {
  if (!Array.isArray(metrics)) return null;
  const row = metrics.find((item) => item?.name === name);
  return row && finite(row.value) ? row.value : null;
}

async function runPowerShellEnv() {
  const script = [
    'Add-Type -AssemblyName System.Windows.Forms;',
    "$dpi=(Get-ItemProperty 'HKCU:\\Control Panel\\Desktop\\WindowMetrics' -ErrorAction SilentlyContinue).AppliedDPI;",
    "$s=(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StuckRects3' -ErrorAction SilentlyContinue).Settings;",
    '$autoHide=$false; if($s -and $s.Length -gt 8){ $autoHide=(([int]$s[8] -band 1) -ne 0) };',
    "$remote=[System.Windows.Forms.SystemInformation]::TerminalServerSession;",
    "[pscustomobject]@{appliedDpi=$dpi; taskbarAutoHide=$autoHide; taskbarSettingByte=if($s -and $s.Length -gt 8){[int]$s[8]}else{$null}; remoteSession=$remote} | ConvertTo-Json -Compress",
  ].join(' ');
  const res = spawnSync('powershell.exe', ['-NoProfile', '-Command', script], {
    encoding: 'utf8', windowsHide: true, timeout: 20_000,
  });
  try {
    return JSON.parse(String(res.stdout ?? '').trim().split(/\r?\n/).filter(Boolean).pop() ?? 'null');
  } catch {
    return { error: sanitizeSamplerText(res.stderr || res.stdout || 'env-parse-failed') };
  }
}

async function smokeMain(options) {
  const rawDir = options.rawDir;
  mkdirSync(rawDir, { recursive: true });
  const dataRoot = ensureIsolatedData(rawDir, options.dataRoot);
  const userDataDir = path.join(rawDir, 'user-data-smoke');
  const next = await startNextDev({ dataRoot, rawDir });
  let electron = null;
  try {
    electron = await launchElectronApp({ dataRoot, userDataDir, rawDir, label: 'smoke' });
    const { app } = electron;
    const mainWin = await getPageByRole(app, 'main', 90_000);
    await mainWin.page.waitForLoadState('domcontentloaded').catch(() => {});
    const mainErrors = [];
    watchPageErrors(mainWin.page, mainErrors, 'main');
    const envBefore = await app.evaluate(({ screen }) => ({
      displays: screen.getAllDisplays().map((d) => ({
        id: d.id, bounds: d.bounds, workArea: d.workArea, scaleFactor: d.scaleFactor,
        primary: d.id === screen.getPrimaryDisplay().id,
      })),
      cursor: screen.getCursorScreenPoint(),
    }));
    const petPage = await openPet(app, mainWin.page, MODELS[0].token);
    watchPageErrors(petPage, mainErrors, 'pet-vrm0');
    const ready = await waitPetReady(petPage, { expectRig: MODELS[0].expectRig });
    const initialMain = await getMainState(app);
    const initialSnapshot = await readPetSnapshot(petPage);
    await focusMainWindow(app);
    await reportRoamConfig(petPage, { enabled: true, pausePolicy: 'conservative' });
    const started = await waitForMain(app, (state) =>
      ['moving', 'dwelling'].includes(state.manager?.roam?.state) &&
      (state.stats?.productCount ?? 0) > 0, 9000, 'roam moving');
    await sleep(3000);
    const movingMain = await getMainState(app);
    const movingSnapshot = await readPetSnapshot(petPage);
    await reportRoamConfig(petPage, { enabled: false, pausePolicy: 'conservative' });
    const stopped = await waitForMain(app, (state) =>
      ['stopped', 'idle'].includes(state.manager?.roam?.state) &&
      (state.manager?.motion?.active ?? null) === null, 5000, 'roam stopped');
    await sleep(300);
    const stoppedSnapshot = await readPetSnapshot(petPage);
    await focusMainWindow(app);
    await reportRoamConfig(petPage, { enabled: true, pausePolicy: 'conservative' });
    for (let dbg = 0; dbg < 12; dbg += 1) {
      await sleep(500);
      const st = await getMainState(app);
      console.log(`[dbg] ${dbg} ${JSON.stringify({
        roam: st.manager?.roam?.state ?? null, roaming: st.manager?.roaming ?? null,
        sup: st.manager?.supervisorDebug ?? null, writes: st.stats?.productCount ?? null,
      })}`);
      if (['moving', 'dwelling'].includes(st.manager?.roam?.state)) break;
    }
    await reportRoamConfig(petPage, { enabled: false, pausePolicy: 'conservative' });
    await waitForMain(app, (state) => ['stopped', 'idle'].includes(state.manager?.roam?.state), 3000, 'dbg stop').catch(() => null);

    // 光标校准（仅测试，不参与产品路径）
    let cursorCalibration = null;
    const api = cursorApi();
    if (api) {
      const original = envBefore.cursor;
      const scale = envBefore.displays.find((d) => d.primary)?.scaleFactor ?? 1.5;
      const target = { x: 600, y: 400 };
      const ok = api.SetCursorPos(Math.round(target.x * scale), Math.round(target.y * scale));
      await sleep(150);
      const read = await app.evaluate(({ screen }) => screen.getCursorScreenPoint());
      api.SetCursorPos(Math.round(original.x * scale), Math.round(original.y * scale));
      cursorCalibration = { scale, target, physical: { x: Math.round(target.x * scale), y: Math.round(target.y * scale) }, ok, read };
    }
    const out = {
      at: new Date().toISOString(),
      rawDir, dataRoot,
      displays: envBefore.displays,
      ready,
      initial: {
        main: { hasManager: initialMain.hasManager, petWindow: initialMain.petWindow,
          roaming: initialMain.manager?.roaming, roam: initialMain.manager?.roam, motion: initialMain.manager?.motion },
        snapshot: {
          rig: initialSnapshot.rig, restHash: initialSnapshot.restHash,
          spatial: initialSnapshot.spatial, resources: initialSnapshot.resources,
          memory: initialSnapshot.memory, pageProbe: initialSnapshot.pageProbe,
          roaming: initialSnapshot.roaming,
        },
      },
      started,
      moving: {
        writes: movingMain.stats,
        bounds: movingMain.petBounds,
        roam: movingMain.manager?.roam,
        motion: movingMain.manager?.motion,
        roaming: movingMain.manager?.roaming,
        rendererRoaming: movingSnapshot.roaming,
        restHash: movingSnapshot.restHash,
        resources: movingSnapshot.resources,
        pageProbe: movingSnapshot.pageProbe,
      },
      stoppedState: stopped.state.manager?.roam,
      finalSnapshot: {
        roamState: stoppedSnapshot.roaming,
        restHash: stoppedSnapshot.restHash,
        pageProbe: stoppedSnapshot.pageProbe,
        errors: stoppedSnapshot.pageProbe?.errors,
      },
      cursorCalibration,
      pageErrors: mainErrors,
    };
    await writeFile(path.join(rawDir, 'smoke-summary.json'), `${JSON.stringify(out, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify(out, null, 2));
  } finally {
    try { await electron?.app?.close(); } catch { /* ignore */ }
    await next.stop();
  }
}

async function ensureHelperForeground(focusHelper, app) {
  if (focusHelper) {
    forceWindowForeground(focusHelper.hwnd, focusHelper.bounds, null);
    await sleep(100);
    return;
  }
  await focusMainWindow(app);
}

async function runResourceWindow({
  app, petPage, cdpSession, model, mode, round: roundIndex, label, errors, focusHelper = null,
}) {
  if (mode === 'baseline') {
    await reportRoamConfig(petPage, { enabled: false });
    await waitForMain(app, (s) => ['stopped', 'idle'].includes(s.manager?.roam?.state) &&
      !s.manager?.motion?.active, 5000, `${label} static idle`).catch(() => null);
    await ensureHelperForeground(focusHelper, app);
    await sleep(400);
  } else {
    await ensureHelperForeground(focusHelper, app);
    await reportRoamConfig(petPage, { enabled: true });
    await waitForMain(app, (s) => ['moving', 'dwelling'].includes(s.manager?.roam?.state) &&
      (s.stats?.productCount ?? 0) > 0, 8000, `${label} roam start`);
    await sleep(400);
  }
  const restBefore = (await readPetSnapshot(petPage)).restHash;
  await resetMainStats(app);
  const errStart = errors.length;
  const snapErrStart = (await readPetSnapshot(petPage)).pageProbe?.errors?.length ?? 0;
  const perfBefore = cdpSession ? await cdpSession.send('Performance.getMetrics').catch(() => null) : null;
  await petPage.evaluate(installTask3RafProbeInPage);
  await petPage.evaluate(startTask3RafWindowInPage);
  const counters = startElectronCounters({ samples: Math.max(2, Math.ceil(resourceDurationMs / 1000) + 1), intervalSeconds: 1 });
  await Promise.race([counters.ready, sleep(15_000)]);
  const wallStart = Date.now();
  const frame = await petPage.evaluate(runTask7FrameWindowInPage, { durationMs: resourceDurationMs, sampleEveryMs: 500 });
  const wallMs = Date.now() - wallStart;
  const rafStats = await petPage.evaluate(stopTask3RafWindowInPage, { bucketMs: 10_000 }).catch(() => null);
  const perfAfter = cdpSession ? await cdpSession.send('Performance.getMetrics').catch(() => null) : null;
  const counterDone = await counters.done.catch(() => null);
  const mainState = await getMainState(app);
  const stats = mainState.stats;
  const snapshotAfter = await readPetSnapshot(petPage);
  const modeErrors = errors.slice(errStart).map((e) => e.message);
  const snapErrors = (snapshotAfter.pageProbe?.errors ?? []).slice(snapErrStart);
  if (mode === 'candidate') {
    await reportRoamConfig(petPage, { enabled: false });
    await waitForMain(app, (s) => ['stopped', 'idle'].includes(s.manager?.roam?.state) &&
      !s.manager?.motion?.active, 5000, `${label} stop`).catch(() => null);
    await sleep(250);
  }
  const counterSummary = counterDone?.summary ?? {
    cpuAvailable: false, cpuAveragePct: null, gpuAvailable: false, gpuAveragePct: null,
    gpuReason: 'counter-not-started', cpuSampleCount: 0, gpuSampleCount: 0, sampleCount: 0,
  };
  let scriptDurationMsPerSec = null;
  let scriptDurationDeltaSec = null;
  if (perfBefore && perfAfter) {
    const start = metricValue(perfBefore.metrics, 'ScriptDuration');
    const end = metricValue(perfAfter.metrics, 'ScriptDuration');
    if (start !== null && end !== null && wallMs > 0) {
      scriptDurationDeltaSec = end - start;
      scriptDurationMsPerSec = (scriptDurationDeltaSec * 1000) / (wallMs / 1000);
    }
  }
  const roamStates = frame.states.map((s) => s.roaming).filter(Boolean);
  const movingFraction = roamStates.length
    ? roamStates.filter((r) => r.moving).length / roamStates.length : null;
  const appliedFramesDelta = roamStates.length >= 2
    ? roamStates[roamStates.length - 1].appliedFrames - roamStates[0].appliedFrames : null;
  return {
    schema: '7.8-task7-resource-run-v1', label, modelToken: model.token, modelShort: model.short,
    mode, round: roundIndex, durationMs: wallMs,
    cpuAvailable: counterSummary.cpuAvailable, cpuAveragePct: counterSummary.cpuAveragePct,
    cpuSampleCount: counterSummary.cpuSampleCount,
    gpuAvailable: counterSummary.gpuAvailable, gpuAveragePct: counterSummary.gpuAveragePct,
    gpuSampleCount: counterSummary.gpuSampleCount, gpuReason: counterSummary.gpuReason ?? null,
    counterSampleCount: counterSummary.sampleCount, counterError: counterSummary.error ?? null,
    counterSamples: Array.isArray(counterDone?.raw?.samples)
      ? counterDone.raw.samples.map((row) => ({
        index: row.index, cpuSum: row.cpuSum, cpuInstances: row.cpuInstances,
        gpu3dSum: row.gpu3dSum, gpuInstances: row.gpuInstances,
      })) : [],
    scriptDurationMsPerSec: round(scriptDurationMsPerSec, 3),
    scriptDurationDeltaSec: round(scriptDurationDeltaSec, 6),
    rafP95AvgMs: round(rafStats?.bucketP95AvgMs ?? rafStats?.overallP95Ms ?? null, 3),
    heapStartMB: round(frame.heapStartMB, 3), heapPeakMB: round(frame.heapPeakMB, 3),
    heapEndMB: round(frame.heapEndMB, 3),
    sampleIntervalP95Ms: round(frame.frameP95Ms, 3), frameP50Ms: round(frame.frameP50Ms, 3),
    frameMaxMs: round(frame.frameMaxMs, 3), fps: round(frame.fps, 3),
    productWrites: stats?.productCount ?? null, setupWrites: stats?.setupCount ?? null,
    avgWritesHz: round((stats?.productCount ?? 0) / (wallMs / 1000), 3),
    maxWritesIn1s: stats?.maxWritesIn1s ?? null, minGapMs: round(stats?.minGapMs ?? null, 3),
    outsideArbiter: stats?.outsideArbiter ?? null, setPositionCount: stats?.setPositionCount ?? null,
    sizeKeys: Object.keys(stats?.sizeKeys ?? {}), sources: stats?.sources ?? null,
    roamState: mainState.manager?.roam?.state ?? null,
    roamMovementId: mainState.manager?.roam?.movementId ?? null,
    movingFraction: round(movingFraction, 3), appliedFramesDelta,
    dipToMeters: round(snapshotAfter.roaming?.dipToMeters ?? null, 8),
    rendererRoaming: snapshotAfter.roaming,
    restHashBefore: restBefore, restHashAfter: snapshotAfter.restHash,
    pageErrors: [...modeErrors, ...snapErrors],
    pageErrorCount: modeErrors.length + snapErrors.length,
  };
}

async function runResourcePhase({ app, mainPage, errors, seconds = 30, focusHelper = null }) {
  resourceDurationMs = seconds * 1000;
  const runs = [];
  const baselineByModel = {};
  const candidateByModel = {};
  // 隔离资源测量：隐藏主窗（避免聊天页后台轮询/渲染噪声），baseline 与 candidate 同条件；结束后恢复显示
  await app.evaluate(({ BrowserWindow }) => {
    const main = BrowserWindow.getAllWindows().find((w) => {
      const url = w.webContents.getURL();
      return url.includes('/chat') || (!url.includes('/pet') && w.isVisible());
    });
    if (!main) return false;
    main.hide();
    return true;
  }).catch(() => false);
  await sleep(300);
  try {
    for (const model of MODELS) {
      const { page } = await ensurePetModel(app, mainPage, model, errors);
      const cdpSession = await page.context().newCDPSession(page).catch(() => null);
      if (cdpSession) await cdpSession.send('Performance.enable').catch(() => {});
      baselineByModel[model.token] = [];
      candidateByModel[model.token] = [];
      for (let roundIndex = 1; roundIndex <= 2; roundIndex += 1) {
        const labelBase = `wbfm-v78-t7-res-${model.short}-r${roundIndex}`;
        const baseline = await runResourceWindow({
          app, petPage: page, cdpSession, model, mode: 'baseline', round: roundIndex,
          label: `${labelBase}-static`, errors, focusHelper,
        });
        runs.push(baseline);
        baselineByModel[model.token].push(baseline);
        console.log(`[short] resource ${model.short} r${roundIndex} static cpu=${baseline.cpuAveragePct} gpu=${baseline.gpuAveragePct} heap=${baseline.heapPeakMB} writes=${baseline.productWrites}`);
        const candidate = await runResourceWindow({
          app, petPage: page, cdpSession, model, mode: 'candidate', round: roundIndex,
          label: `${labelBase}-roam`, errors, focusHelper,
        });
        runs.push(candidate);
        candidateByModel[model.token].push(candidate);
        console.log(`[short] resource ${model.short} r${roundIndex} roam cpu=${candidate.cpuAveragePct} gpu=${candidate.gpuAveragePct} heap=${candidate.heapPeakMB} hz=${candidate.avgWritesHz} max1s=${candidate.maxWritesIn1s}`);
      }
      cdpSession?.detach?.()?.catch?.(() => {});
    }
  } finally {
    await app.evaluate(({ BrowserWindow }) => {
      const main = BrowserWindow.getAllWindows().find((w) => {
        const url = w.webContents.getURL();
        return url.includes('/chat') || !url.includes('/pet');
      });
      if (main && !main.isDestroyed() && !main.isVisible()) main.showInactive();
    }).catch(() => null);
    await sleep(250);
  }
  const evaluation = evaluateTask7ResourceBudgets({
    models: MODELS.map((m) => m.token), baselineByModel, candidateByModel,
  });
  return { runs, baselineByModel, candidateByModel, evaluation, mainWindowHiddenForIsolation: true };
}

async function runCyclePhase({ app, mainPage, petPage, errors }) {
  await reportRoamConfig(petPage, { enabled: false });
  await waitForMain(app, (s) => ['stopped', 'idle'].includes(s.manager?.roam?.state), 4000, 'cycles idle').catch(() => null);
  const displayInfo = await app.evaluate(({ screen }) => {
    const d = screen.getPrimaryDisplay();
    return { id: d.id, workArea: d.workArea, bounds: d.bounds, scaleFactor: d.scaleFactor };
  });
  const area = displayInfo.workArea;
  const safe = {
    x: Math.round(area.x + (area.width - 270) / 2),
    y: Math.round(area.y + area.height - 480 - 8), width: 270, height: 480,
  };
  await setupPetBounds(app, safe);
  await sleep(150);
  await focusMainWindow(app);
  await resetMainStats(app);
  const phaseStart = Date.now();
  const records = [];
  const initialMain = await getMainState(app);
  const initialSize = initialMain.petBounds;
  const errStart = errors.length;
  for (let i = 1; i <= 100; i += 1) {
    const reverseCycle = i % 5 === 0;
    const record = {
      index: i, kind: reverseCycle ? 'start-stop-reverse' : 'start-stop', started: false,
      stopped: false, reversalObserved: false, ok: false, error: null, movementId: null,
      startLatencyMs: null, stopLatencyMs: null, reversalAtMs: null, writesDelta: null,
      boundsMoved: false, boundsBefore: null, boundsAfter: null, directionAfterReversal: null,
    };
    let beforeCount = 0;
    try {
      const before = await getMainState(app);
      beforeCount = before.stats.productCount;
      const turnsBefore = before.manager?.roam?.turns ?? 0;
      record.boundsBefore = before.petBounds;
      const t0 = Date.now();
      await reportRoamConfig(petPage, { enabled: true });
      const started = await waitForMain(app, (s) =>
        ['moving', 'dwelling'].includes(s.manager?.roam?.state) &&
        Boolean(s.manager?.roam?.movementId) && (s.stats?.productCount ?? 0) > beforeCount,
      6500, `cycle ${i} start`);
      record.started = true;
      record.movementId = started.state.manager?.roam?.movementId ?? null;
      record.startLatencyMs = Date.now() - t0;
      if (reverseCycle) {
        const reversed = await waitForMain(app, (s) =>
          (s.manager?.roam?.turns ?? 0) >= turnsBefore + 1, 6000, `cycle ${i} reversal`);
        record.reversalObserved = true;
        record.reversalAtMs = reversed.elapsedMs;
        record.directionAfterReversal = reversed.state.manager?.roam?.direction ?? null;
        await sleep(120);
      } else {
        await sleep(180);
      }
      const mid = await getMainState(app);
      record.boundsMid = mid.petBounds;
      const tDisable = Date.now();
      await reportRoamConfig(petPage, { enabled: false });
      const stopped = await waitForMain(app, (s) =>
        ['stopped', 'idle'].includes(s.manager?.roam?.state) &&
        (s.manager?.motion?.active ?? null) === null, 2500, `cycle ${i} stop`);
      record.stopped = true;
      record.stopLatencyMs = Date.now() - tDisable;
      await sleep(50);
      const after = await getMainState(app);
      record.boundsAfter = after.petBounds;
      record.writesDelta = (after.stats?.productCount ?? 0) - beforeCount;
      record.boundsMoved = Boolean(record.boundsBefore && record.boundsMid &&
        (record.boundsBefore.x !== record.boundsMid.x || record.boundsBefore.y !== record.boundsMid.y));
      const sizeOk = after.petBounds && initialSize &&
        Math.abs(after.petBounds.width - initialSize.width) <= 2 &&
        Math.abs(after.petBounds.height - initialSize.height) <= 2;
      record.ok = record.started && record.stopped && record.writesDelta > 0 && sizeOk &&
        (!reverseCycle || (record.reversalObserved && record.directionAfterReversal === -1));
      if (!record.ok) record.error = 'cycle condition false';
    } catch (error) {
      record.error = sanitizeSamplerText(error?.message ?? String(error));
      await reportRoamConfig(petPage, { enabled: false }).catch(() => {});
      await sleep(300);
    }
    records.push(record);
    if (i % 10 === 0 || record.error) {
      console.log(`[short] cycles ${i}/100 reversal=${record.reversalObserved} ok=${record.ok} err=${record.error ?? '-'} ` +
        `start=${record.startLatencyMs}ms stop=${record.stopLatencyMs}ms`);
    }
  }
  const phaseDurationMs = Date.now() - phaseStart;
  const finalMain = await getMainState(app);
  const evalPhase = evaluateWriteStats({
    writes: finalMain.stats, durationMs: phaseDurationMs, requireProductWrites: true,
  });
  const summary = summarizeCycleRecords(records, 100);
  summary.summary.writeEvaluation = { status: evalPhase.status, checks: evalPhase.checks, avgHz: evalPhase.avgHz };
  summary.checks.push(...evalPhase.checks.map((c) => ({ ...c, id: `cycles-${c.id}` })));
  if (evalPhase.status !== 'pass') summary.status = 'fail';
  return {
    summary, writeEvaluation: evalPhase, phaseDurationMs, records,
    size: { initial: initialSize, final: finalMain.petBounds },
    pageErrors: errors.slice(errStart).map((e) => e.message),
  };
}

async function calibrateCursor(app, api) {
  const before = await app.evaluate(({ screen }) => {
    const d = screen.getPrimaryDisplay();
    return { cursor: screen.getCursorScreenPoint(), display: { id: d.id, bounds: d.bounds, workArea: d.workArea, scaleFactor: d.scaleFactor } };
  });
  api.SetCursorPos(400, 300);
  await sleep(120);
  const first = await app.evaluate(({ screen }) => screen.getCursorScreenPoint());
  api.SetCursorPos(800, 500);
  await sleep(120);
  const second = await app.evaluate(({ screen }) => screen.getCursorScreenPoint());
  const dxDip = second.x - first.x;
  const dyDip = second.y - first.y;
  if (!dxDip || !dyDip) throw new Error(`光标校准失败 dips=${JSON.stringify([first, second])}`);
  const scaleX = 400 / dxDip;
  const scaleY = 200 / dyDip;
  const offsetX = 400 - first.x * scaleX;
  const offsetY = 300 - first.y * scaleY;
  const map = (dipX, dipY) => ({
    x: Math.round(dipX * scaleX + offsetX), y: Math.round(dipY * scaleY + offsetY),
  });
  const target = map(600, 400);
  api.SetCursorPos(target.x, target.y);
  await sleep(100);
  const verify = await app.evaluate(({ screen }) => screen.getCursorScreenPoint());
  const restored = map(before.cursor.x, before.cursor.y);
  api.SetCursorPos(restored.x, restored.y);
  return {
    ok: Math.abs(verify.x - 600) <= 4 && Math.abs(verify.y - 400) <= 4,
    scaleX, scaleY, offsetX, offsetY, first, second, verify,
    originalCursorDip: before.cursor, display: before.display, map,
  };
}

async function runTakeoverPhase({ app, mainPage, petPage, errors, rawDir }) {
  const api = cursorApi();
  if (!api) throw new Error('koffi user32 不可用，无法校准真实光标');
  const calibration = await calibrateCursor(app, api);
  const cal = { ...calibration, toPhysical: calibration.map };
  delete cal.map;
  const moveCursor = async (dipX, dipY) => {
    const physical = cal.toPhysical(dipX, dipY);
    api.SetCursorPos(physical.x, physical.y);
    await sleep(22);
  };
  await reportRoamConfig(petPage, { enabled: false });
  await waitForMain(app, (s) => ['stopped', 'idle'].includes(s.manager?.roam?.state), 4000, 'takeover idle').catch(() => null);
  const displayInfo = await app.evaluate(({ screen }) => {
    const d = screen.getPrimaryDisplay();
    return { workArea: d.workArea, bounds: d.bounds, scaleFactor: d.scaleFactor };
  });
  const area = displayInfo.workArea;
  const safe = {
    x: Math.round(area.x + (area.width - 270) / 2),
    y: Math.round(area.y + area.height - 480 - 8), width: 270, height: 480,
  };
  await setupPetBounds(app, safe);
  await sleep(180);
  await focusMainWindow(app);
  await app.evaluate(() => globalThis.__wbfmT7?.setCapture?.({ captureStacks: true, captureWrites: true }));
  await resetMainStats(app);
  const phaseStart = Date.now();
  const records = [];
  const errStart = errors.length;
  const initialMain = await getMainState(app);
  const baselineSize = initialMain.petBounds;
  for (let i = 1; i <= 20; i += 1) {
    const kind = i <= 8 ? 'drag' : i <= 14 ? 'throw' : 'click';
    const record = {
      index: i, kind, ok: false, error: null, roamStopped: false, sizeFixed: false,
      windowAlive: false, settleMs: null, sourceDelta: null, postRoamWrites: 0,
      boundsBefore: null, boundsAfter: null, writesDelta: null, points: null,
    };
    try {
      await reportRoamConfig(petPage, { enabled: false });
      await waitForMain(app, (s) => ['stopped', 'idle'].includes(s.manager?.roam?.state), 3000, `takeover ${i} idle`).catch(() => null);
      await setupPetBounds(app, safe);
      await sleep(120);
      await focusMainWindow(app);
      const before = await getMainState(app);
      record.boundsBefore = before.petBounds;
      const beforeSources = { ...(before.stats?.sources ?? {}) };
      const beforeCount = before.stats?.productCount ?? 0;
      await reportRoamConfig(petPage, { enabled: true });
      await waitForMain(app, (s) => ['moving', 'dwelling'].includes(s.manager?.roam?.state) &&
        (s.stats?.productCount ?? 0) > beforeCount, 5000, `takeover ${i} roam start`);
      await sleep(220);
      const tAction = Date.now();
      let tDragEnd = null;
      let points = null;
      if (kind === 'drag' || kind === 'throw') {
        const bounds = (await getMainState(app)).petBounds;
        const startX = bounds.x + Math.round(bounds.width / 2);
        const startY = bounds.y + Math.round(bounds.height * 0.55);
        points = { start: { x: startX, y: startY } };
        await moveCursor(startX, startY);
        await sleep(30);
        await petPage.evaluate(() => window.wbfm?.pet?.dragBegin?.());
        await sleep(35);
        if (kind === 'drag') {
          for (const dx of [30, 60, 100]) {
            await moveCursor(startX + dx, startY);
            await petPage.evaluate(() => window.wbfm?.pet?.dragTo?.());
            await sleep(35);
          }
          await sleep(120);
          await petPage.evaluate(() => window.wbfm?.pet?.dragEnd?.());
          tDragEnd = Date.now();
        } else {
          for (const [dx, wait] of [[15, 25], [35, 25], [65, 8]]) {
            await moveCursor(startX + dx, startY);
            await petPage.evaluate(() => window.wbfm?.pet?.dragTo?.());
            await sleep(wait);
          }
          await petPage.evaluate(() => window.wbfm?.pet?.dragEnd?.());
          tDragEnd = Date.now();
        }
        points.end = { x: startX + (kind === 'drag' ? 100 : 65), y: startY };
      } else {
        const box = await petPage.locator('[data-testid="pet-hithead"]').boundingBox();
        if (!box) throw new Error('未找到 pet-hithead');
        await petPage.mouse.click(Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2), { button: 'right' });
        await sleep(180);
        api.keybd_event(0x1B, 0, 0, 0);
        api.keybd_event(0x1B, 0, 2, 0);
        tDragEnd = Date.now();
      }
      const settled = await waitForMain(app, (s) =>
        ['stopped', 'idle'].includes(s.manager?.roam?.state) &&
        (s.manager?.motion?.active ?? null) === null, 6000, `takeover ${i} settle`);
      const after = settled.state;
      await sleep(80);
      const after2 = await getMainState(app);
      const writes = (after2.writes ?? []).filter((w) => w.t >= tAction);
      const sourceDelta = {};
      for (const [key, value] of Object.entries(after2.stats?.sources ?? {})) {
        sourceDelta[key] = value - (beforeSources[key] ?? 0);
      }
      record.sourceDelta = sourceDelta;
      record.postRoamWrites = writes.filter((w) => w.source === 'roam' && w.t > tAction + 120).length;
      record.boundsAfter = after2.petBounds;
      record.writesDelta = (after2.stats?.productCount ?? 0) - beforeCount;
      record.settleMs = tDragEnd ? Date.now() - tDragEnd : null;
      record.roamStopped = ['stopped', 'idle'].includes(after.manager?.roam?.state) &&
        !['roam'].includes(after.manager?.motion?.active?.source ?? '');
      record.windowAlive = Boolean(after2.petWindow && after2.petWindow.destroyed !== true);
      record.sizeFixed = Boolean(after2.petBounds && baselineSize &&
        Math.abs(after2.petBounds.width - baselineSize.width) <= 2 &&
        Math.abs(after2.petBounds.height - baselineSize.height) <= 2);
      const sourceOk = kind === 'drag' ? (sourceDelta.drag ?? 0) > 0
        : kind === 'throw' ? (sourceDelta.throw ?? 0) > 0 : true;
      const noFootprint = kind === 'click' ? ((sourceDelta.drag ?? 0) === 0 && (sourceDelta.throw ?? 0) === 0) : true;
      record.ok = record.roamStopped && record.sizeFixed && record.windowAlive &&
        sourceOk && noFootprint && record.postRoamWrites === 0 && record.writesDelta > 0;
      if (!record.ok) record.error = 'takeover condition false';
    } catch (error) {
      record.error = sanitizeSamplerText(error?.message ?? String(error));
      await reportRoamConfig(petPage, { enabled: false }).catch(() => {});
      await sleep(300);
    }
    records.push(record);
    console.log(`[short] takeover ${i}/20 ${kind} ok=${record.ok} settle=${record.settleMs}ms ` +
      `sources=${JSON.stringify(record.sourceDelta)} err=${record.error ?? '-'}`);
  }
  await reportRoamConfig(petPage, { enabled: false }).catch(() => {});
  await waitForMain(app, (s) => ['stopped', 'idle'].includes(s.manager?.roam?.state), 3000, 'takeover end idle').catch(() => null);
  const restoredPhysical = cal.toPhysical(cal.originalCursorDip.x, cal.originalCursorDip.y);
  api.SetCursorPos(restoredPhysical.x, restoredPhysical.y);
  const phaseDurationMs = Date.now() - phaseStart;
  const finalMain = await getMainState(app);
  const writeEvaluation = evaluateWriteStats({
    writes: finalMain.stats, durationMs: phaseDurationMs, requireProductWrites: true,
  });
  await app.evaluate(() => globalThis.__wbfmT7?.setCapture?.({ captureWrites: false }));
  const summary = summarizeTakeoverRecords(records, 20);
  summary.summary.writeEvaluation = { status: writeEvaluation.status, checks: writeEvaluation.checks };
  summary.checks.push(...writeEvaluation.checks.map((c) => ({ ...c, id: `takeover-${c.id}` })));
  if (writeEvaluation.status !== 'pass') summary.status = 'fail';
  return {
    summary, writeEvaluation, calibration, phaseDurationMs, records, baselineSize,
    finalBounds: finalMain.petBounds, pageErrors: errors.slice(errStart).map((e) => e.message),
  };
}

async function runCloseOpenPhase({ app, mainPage, petPage: initialPage, errors }) {
  let petPage = initialPage;
  await reportRoamConfig(petPage, { enabled: false }).catch(() => {});
  await waitForMain(app, (s) => ['stopped', 'idle'].includes(s.manager?.roam?.state), 4000, 'closeopen idle').catch(() => null);
  // 关开/换模型会重新挂载 pet 页 usePetRoamingConfig；用真实设置链开启，避免新页按旧设置上报 false
  const primaryDisplay = await app.evaluate(({ screen }) => {
    const d = screen.getPrimaryDisplay();
    return { workArea: d.workArea };
  });
  const safePrimary = {
    x: Math.round(primaryDisplay.workArea.x + (primaryDisplay.workArea.width - 270) / 2),
    y: Math.round(primaryDisplay.workArea.y + primaryDisplay.workArea.height - 480 - 8),
    width: 270, height: 480,
  };
  await setupPetBounds(app, safePrimary);
  await sleep(180);
  let currentToken = MODELS[0].token;
  await putSettingsOnMain(mainPage, {
    petRoamingEnabled: true, petRoamingPausePolicy: 'conservative', avatarModelId: currentToken,
  });
  await waitForMain(app, (s) => s.manager?.roaming?.config?.enabled === true, 5000, 'closeopen config enabled');
  await focusMainWindow(app);
  await reportRoamConfig(petPage, { enabled: true });
  await waitForMain(app, (s) => ['moving', 'dwelling'].includes(s.manager?.roam?.state) &&
    (s.stats?.productCount ?? 0) > 0, 6000, 'closeopen roam start');
  const initialMain = await getMainState(app);
  const baselineSize = initialMain.petBounds;
  const records = [];
  const errStart = errors.length;
  for (let i = 1; i <= 10; i += 1) {
    const kind = i % 2 === 1 ? 'close-open' : 'model-swap';
    const targetModel = MODELS.find((m) => m.token !== currentToken);
    const record = {
      index: i, kind, fromToken: currentToken, targetToken: targetModel.token, ok: false, error: null,
      modelReady: false, sizeFixed: false, roamResumed: false, windowAlive: false,
      generationBefore: null, generationAfter: null, movementId: null, writesWhileClosed: null,
      readyRig: null, boundsAfter: null,
    };
    try {
      const before = await getMainState(app);
      record.generationBefore = before.manager?.motion?.windowGeneration ?? null;
      if (kind === 'close-open') {
        await closePet(app, mainPage);
        const afterClose = await getMainState(app);
        if (afterClose.manager?.isOpen !== false) throw new Error('close 后 manager.isOpen 非 false');
        const closedCount = afterClose.stats?.productCount ?? 0;
        await sleep(450);
        const afterClosedWait = await getMainState(app);
        record.writesWhileClosed = (afterClosedWait.stats?.productCount ?? 0) - closedCount;
        record.putSettings = await putSettingsOnMain(mainPage, {
          petRoamingEnabled: true, petRoamingPausePolicy: 'conservative', avatarModelId: targetModel.token,
        }).then((res) => ({ status: res.status, enabled: res.data?.petRoamingEnabled ?? null,
          avatarModelId: res.data?.avatarModelId ?? null })).catch((e) => ({ error: String(e?.message ?? e) }));
        petPage = await openPet(app, mainPage, targetModel.token);
        watchPageErrors(petPage, errors, `pet-${targetModel.short}-co${i}`);
      } else {
        // 真实用户换模型会同时更新设置 avatarModelId；仅调 pet:open 会被 pet 页设置兜底按旧设置拉回
        record.putSettings = await putSettingsOnMain(mainPage, {
          petRoamingEnabled: true, petRoamingPausePolicy: 'conservative', avatarModelId: targetModel.token,
        }).then((res) => ({ status: res.status, enabled: res.data?.petRoamingEnabled ?? null,
          avatarModelId: res.data?.avatarModelId ?? null })).catch((e) => ({ error: String(e?.message ?? e) }));
        await sleep(350);
        const opened = await mainPage.evaluate(async (token) => {
          try { return Boolean(await window.wbfm?.pet?.open?.(token)); } catch { return false; }
        }, targetModel.token);
        if (!opened) throw new Error('hot swap pet:open 返回 false');
        await sleep(500);
        const found = await getPageByRole(app, 'pet', 30_000);
        petPage = found.page;
        watchPageErrors(petPage, errors, `pet-${targetModel.short}-swap${i}`);
      }
      const ready = await waitPetReady(petPage, { expectRig: targetModel.expectRig });
      record.modelReady = true;
      record.readyRig = ready.rig;
      await reportRoamConfig(petPage, { enabled: true, pausePolicy: 'conservative' });
      await focusMainWindow(app);
      const beforeResumeCount = (await getMainState(app)).stats?.productCount ?? 0;
      const resumed = await waitForMain(app, (s) =>
        ['moving', 'dwelling'].includes(s.manager?.roam?.state) &&
        (s.manager?.motion?.active === null || s.manager?.motion?.active?.source === 'roam') &&
        (s.stats?.productCount ?? 0) > beforeResumeCount, 9000, `closeopen ${i} resume`);
      record.roamResumed = true;
      const after = await getMainState(app);
      record.generationAfter = after.manager?.motion?.windowGeneration ?? null;
      record.movementId = after.manager?.roam?.movementId ?? null;
      record.boundsAfter = after.petBounds;
      record.windowAlive = Boolean(after.petWindow && after.petWindow.destroyed !== true);
      record.sizeFixed = Boolean(after.petBounds && baselineSize &&
        Math.abs(after.petBounds.width - baselineSize.width) <= 2 &&
        Math.abs(after.petBounds.height - baselineSize.height) <= 2);
      record.ok = record.modelReady && record.sizeFixed && record.roamResumed && record.windowAlive &&
        (kind !== 'close-open' || record.writesWhileClosed === 0);
      if (!record.ok) record.error = 'closeopen condition false';
      currentToken = targetModel.token;
    } catch (error) {
      const lastState = await getMainState(app).catch(() => null);
      record.failureState = lastState ? {
        roam: lastState.manager?.roam?.state ?? null,
        stopReason: lastState.manager?.roam?.stopReason ?? null,
        roaming: lastState.manager?.roaming ?? null,
        supervisor: lastState.manager?.supervisorDebug ?? null,
        fg: osForegroundInfo(),
      } : null;
      record.error = sanitizeSamplerText(error?.message ?? String(error));
      try {
        const found = await getPageByRole(app, 'pet', 3000);
        petPage = found.page;
        await reportRoamConfig(petPage, { enabled: false }).catch(() => {});
      } catch { /* ignore */ }
    }
    records.push(record);
    console.log(`[short] closeopen ${i}/10 ${kind} -> ${targetModel.short} ok=${record.ok} ` +
      `gen=${record.generationBefore}->${record.generationAfter} err=${record.error ?? '-'}`);
  }
  await reportRoamConfig(petPage, { enabled: false }).catch(() => {});
  await putSettingsOnMain(mainPage, { petRoamingEnabled: false, petRoamingPausePolicy: 'conservative' }).catch(() => null);
  await waitForMain(app, (s) => s.manager?.roaming?.config?.enabled === false, 4000, 'closeopen config disable').catch(() => null);
  await sleep(900);
  const summary = summarizeCloseOpenRecords(records, 10);
  return { summary, records, baselineSize, pageErrors: errors.slice(errStart).map((e) => e.message) };
}

async function setPowerOverride(app, override) {
  return app.evaluate(({ powerMonitor }, ov) => {
    const g = globalThis;
    if (!g.__t7PowerOrig) {
      g.__t7PowerOrig = {
        idle: typeof powerMonitor.getSystemIdleState === 'function'
          ? powerMonitor.getSystemIdleState.bind(powerMonitor) : null,
        battery: typeof powerMonitor.isOnBatteryPower === 'function'
          ? powerMonitor.isOnBatteryPower.bind(powerMonitor) : null,
      };
    }
    try {
      if (ov.locked === undefined) {
        if (g.__t7PowerOrig.idle) powerMonitor.getSystemIdleState = g.__t7PowerOrig.idle;
      } else {
        powerMonitor.getSystemIdleState = () => (ov.locked ? 'locked' : 'active');
      }
      if (ov.onBattery === undefined) {
        if (g.__t7PowerOrig.battery) powerMonitor.isOnBatteryPower = g.__t7PowerOrig.battery;
      } else {
        powerMonitor.isOnBatteryPower = () => ov.onBattery === true;
      }
      return { ok: true };
    } catch (error) {
      return { ok: false, error: String(error?.message ?? error) };
    }
  }, override);
}

async function emitPower(app, channel) {
  return app.evaluate(({ powerMonitor }, ch) => {
    try { powerMonitor.emit(ch); return true; } catch (error) { return String(error?.message ?? error); }
  }, channel);
}

async function runPauseCase({
  app, petPage, errors, name, trigger, clear, expectedReason, grace = true,
  waitPausedMs = 4000, holdMs = 500,
}) {
  const out = {
    name, pass: false, error: null, pauseLatencyMs: null, pausedReasons: null,
    writesDuringPause: null, rendererSettledDuringPause: null, resumeAfterClearMs: null,
    graceOk: null, resumedState: null,
  };
  const errStart = errors.length;
  try {
    await reportRoamConfig(petPage, { enabled: false });
    await waitForMain(app, (s) => ['stopped', 'idle'].includes(s.manager?.roam?.state), 3000, `${name} pre-idle`).catch(() => null);
    await focusMainWindow(app);
    const beforeEnable = await getMainState(app);
    const beforeCount = beforeEnable.stats?.productCount ?? 0;
    await reportRoamConfig(petPage, { enabled: true, pausePolicy: 'conservative' });
    await waitForMain(app, (s) => ['moving', 'dwelling'].includes(s.manager?.roam?.state) &&
      (s.stats?.productCount ?? 0) > beforeCount, 7000, `${name} moving`);
    await sleep(250);
    const t0 = Date.now();
    await trigger();
    const paused = await waitForMain(app, (s) =>
      s.manager?.roaming?.paused === true &&
      s.manager?.roaming?.reasons?.includes(expectedReason) &&
      s.manager?.roam?.state === 'paused', waitPausedMs, `${name} paused`);
    out.pauseLatencyMs = Date.now() - t0;
    out.pausedReasons = paused.state.manager?.roaming?.reasons ?? null;
    const pausedCount = paused.state.stats?.productCount ?? 0;
    await sleep(holdMs);
    const held = await getMainState(app);
    out.writesDuringPause = (held.stats?.productCount ?? 0) - pausedCount;
    const snap = await readPetSnapshot(petPage);
    out.rendererSettledDuringPause = snap.roaming
      ? (!snap.roaming.moving && !snap.roaming.settling) : null;
    out.rendererRoaming = snap.roaming;
    const tClear = Date.now();
    await clear();
    await sleep(200);
    await focusMainWindow(app);
    const resumed = await waitForMain(app, (s) =>
      s.manager?.roaming?.paused === false &&
      ['moving', 'dwelling'].includes(s.manager?.roam?.state) &&
      (s.stats?.productCount ?? 0) >= (held.stats?.productCount ?? 0), 9000, `${name} resumed`);
    out.resumeAfterClearMs = Date.now() - tClear;
    out.resumedState = resumed.state.manager?.roam?.state ?? null;
    out.graceOk = grace ? out.resumeAfterClearMs >= 2900 : true;
    out.pass = out.writesDuringPause === 0 && out.rendererSettledDuringPause === true &&
      out.graceOk === true && errors.length === errStart;
  } catch (error) {
    const lastState = await getMainState(app).catch(() => null);
    out.failureState = lastState ? {
      roam: lastState.manager?.roam?.state ?? null,
      roaming: lastState.manager?.roaming ?? null,
      supervisor: lastState.manager?.supervisorDebug ?? null,
      fg: osForegroundInfo(),
    } : null;
    out.error = sanitizeSamplerText(error?.message ?? String(error));
    await reportRoamConfig(petPage, { enabled: false }).catch(() => {});
    await sleep(300);
  }
  console.log(`[short] pause ${name} pass=${out.pass} writes=${out.writesDuringPause} ` +
    `resume=${out.resumeAfterClearMs}ms grace=${out.graceOk} err=${out.error ?? '-'}`);
  return out;
}

async function runPauseMatrixPhase({ app, mainPage, petPage, errors }) {
  const cases = [];
  await sleep(600);
  let lockOverride = { ok: false };
  const lockCase = await runPauseCase({
    app, petPage, errors, name: 'lock-screen',
    trigger: async () => {
      lockOverride = await setPowerOverride(app, { locked: true });
      await emitPower(app, 'lock-screen');
    },
    clear: async () => {
      await setPowerOverride(app, { locked: false });
      await emitPower(app, 'unlock-screen');
    },
    expectedReason: 'locked', grace: true, holdMs: 550,
  });
  lockCase.overrideApplied = lockOverride.ok;
  cases.push(lockCase);
  const lockOverrideReset = await setPowerOverride(app, { locked: undefined });
  lockCase.overrideReset = lockOverrideReset.ok;

  cases.push(await runPauseCase({
    app, petPage, errors, name: 'suspend-resume',
    trigger: async () => { await emitPower(app, 'suspend'); },
    clear: async () => { await emitPower(app, 'resume'); },
    expectedReason: 'suspended', grace: true, holdMs: 600,
  }));

  let batteryOverride = { ok: false };
  const batteryCase = await runPauseCase({
    app, petPage, errors, name: 'on-battery',
    trigger: async () => {
      batteryOverride = await setPowerOverride(app, { onBattery: true });
      await emitPower(app, 'on-battery');
    },
    clear: async () => {
      await setPowerOverride(app, { onBattery: false });
      await emitPower(app, 'on-ac');
    },
    expectedReason: 'battery', grace: true, holdMs: 550,
  });
  batteryCase.overrideApplied = batteryOverride.ok;
  cases.push(batteryCase);
  await setPowerOverride(app, { onBattery: undefined });

  for (const signal of ['meeting', 'presentation']) {
    cases.push(await runPauseCase({
      app, petPage, errors, name: `external-${signal}`,
      trigger: async () => { await managerCall(app, 'setRoamingExternalSignal', [signal, true]); },
      clear: async () => { await managerCall(app, 'setRoamingExternalSignal', [signal, false]); },
      expectedReason: signal, grace: true, holdMs: 600,
    }));
  }

  let fullscreenInfo = null;
  const fullscreenCase = await runPauseCase({
    app, petPage, errors, name: 'fullscreen-window',
    trigger: async () => {
      fullscreenInfo = await app.evaluate(async ({ BrowserWindow, screen }) => {
        const d = screen.getPrimaryDisplay();
        const win = new BrowserWindow({
          x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height,
          frame: false, fullscreen: true, show: true, skipTaskbar: true,
          backgroundColor: '#101010', focusable: true,
        });
        globalThis.__wbfmT7Fullscreen = win;
        await win.loadURL('data:text/html,<body style="margin:0;background:%23101010"></body>');
        win.setFullScreen(true);
        win.show();
        win.focus();
        const buf = win.getNativeWindowHandle();
        return {
          bounds: win.getBounds(), isFullScreen: win.isFullScreen(), display: d.bounds,
          hwnd: buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0),
        };
      });
      // 同进程新窗在后台不一定拿到 OS 前台；真实点击本测试全屏窗中心使其成为前台全屏窗口
      forceWindowForeground(fullscreenInfo.hwnd, fullscreenInfo.bounds, null);
      await sleep(180);
    },
    clear: async () => {
      await app.evaluate(({ BrowserWindow }) => {
        const win = globalThis.__wbfmT7Fullscreen;
        globalThis.__wbfmT7Fullscreen = null;
        if (win && !win.isDestroyed()) win.destroy();
      });
      await sleep(250);
      await focusMainWindow(app);
    },
    expectedReason: 'fullscreen', grace: true, holdMs: 550, waitPausedMs: 6000,
  });
  fullscreenCase.fullscreenInfo = fullscreenInfo;
  cases.push(fullscreenCase);

  // 停止并回到默认位置（设置/托盘归位）与急停可恢复性
  const returnHome = { name: 'return-home', pass: false, error: null };
  try {
    await reportRoamConfig(petPage, { enabled: false });
    await waitForMain(app, (s) => ['stopped', 'idle'].includes(s.manager?.roam?.state), 3000, 'return pre-idle').catch(() => null);
    await focusMainWindow(app);
    await reportRoamConfig(petPage, { enabled: true });
    const moving = await waitForMain(app, (s) => ['moving', 'dwelling'].includes(s.manager?.roam?.state), 6000, 'return moving');
    await sleep(500);
    const homeBefore = moving.state.manager?.roam?.home ?? null;
    const t0 = Date.now();
    const invoked = await mainPage.evaluate(async () => {
      try { return await window.wbfm?.pet?.returnRoamingHome?.(); } catch (e) { return { error: String(e) }; }
    });
    returnHome.invoked = invoked;
    const returned = await waitForMain(app, (s) =>
      s.manager?.roam?.state === 'idle' && s.manager?.roaming?.pausedByUser === true, 6000, 'return home idle');
    returnHome.returnMs = Date.now() - t0;
    const pos = returned.state.manager?.roam?.position ?? null;
    returnHome.homeMatched = Boolean(homeBefore && pos && pos.x === homeBefore.x && pos.y === homeBefore.y);
    const countAtIdle = returned.state.stats?.productCount ?? 0;
    await sleep(700);
    const afterWait = await getMainState(app);
    returnHome.writesAfterIdle = (afterWait.stats?.productCount ?? 0) - countAtIdle;
    returnHome.stillPaused = afterWait.manager?.roaming?.pausedByUser === true;
    const resumed = await managerCall(app, 'toggleRoamingPause');
    await focusMainWindow(app);
    const afterResume = await waitForMain(app, (s) =>
      s.manager?.roaming?.paused === false &&
      ['moving', 'dwelling'].includes(s.manager?.roam?.state), 9000, 'return resume');
    returnHome.resumeOk = resumed.ok && Boolean(afterResume);
    returnHome.pass = returnHome.invoked === true && returnHome.homeMatched &&
      returnHome.writesAfterIdle === 0 && returnHome.stillPaused === true && returnHome.resumeOk;
  } catch (error) {
    returnHome.error = sanitizeSamplerText(error?.message ?? String(error));
    await reportRoamConfig(petPage, { enabled: false }).catch(() => {});
  }
  console.log(`[short] pause return-home pass=${returnHome.pass} homeMatched=${returnHome.homeMatched} writesAfter=${returnHome.writesAfterIdle} err=${returnHome.error ?? '-'}`);
  cases.push(returnHome);

  const emergency = { name: 'emergency-stop', pass: false, error: null };
  try {
    await reportRoamConfig(petPage, { enabled: false });
    await waitForMain(app, (s) => ['stopped', 'idle'].includes(s.manager?.roam?.state), 3000, 'emergency pre-idle').catch(() => null);
    await focusMainWindow(app);
    await reportRoamConfig(petPage, { enabled: true });
    await waitForMain(app, (s) => ['moving', 'dwelling'].includes(s.manager?.roam?.state), 6000, 'emergency moving');
    await sleep(250);
    const t0 = Date.now();
    const stoppedRes = await managerCall(app, 'emergencyStopRoaming');
    emergency.invoked = stoppedRes.ok;
    const stopped = await waitForMain(app, (s) =>
      s.manager?.roam?.state === 'stopped' && s.manager?.roaming?.pausedByUser === true &&
      (s.manager?.motion?.active ?? null) === null, 3000, 'emergency stopped');
    emergency.stopMs = Date.now() - t0;
    const countAtStop = stopped.state.stats?.productCount ?? 0;
    await sleep(600);
    const held = await getMainState(app);
    emergency.writesAfterStop = (held.stats?.productCount ?? 0) - countAtStop;
    const resumed = await managerCall(app, 'toggleRoamingPause');
    const afterResume = await waitForMain(app, (s) =>
      s.manager?.roaming?.paused === false &&
      ['moving', 'dwelling'].includes(s.manager?.roam?.state), 9000, 'emergency resume');
    emergency.resumeOk = resumed.ok && Boolean(afterResume);
    emergency.pass = emergency.invoked && emergency.writesAfterStop === 0 && emergency.resumeOk;
  } catch (error) {
    emergency.error = sanitizeSamplerText(error?.message ?? String(error));
    await reportRoamConfig(petPage, { enabled: false }).catch(() => {});
  }
  console.log(`[short] pause emergency-stop pass=${emergency.pass} writesAfter=${emergency.writesAfterStop} err=${emergency.error ?? '-'}`);
  cases.push(emergency);

  // 默认关闭：禁用配置后 2.5s 无任何漫游写入
  const defaultOff = { name: 'default-disabled-no-writes', pass: false, error: null };
  try {
    await reportRoamConfig(petPage, { enabled: false });
    await waitForMain(app, (s) => ['stopped', 'idle'].includes(s.manager?.roam?.state) &&
      (s.manager?.motion?.active ?? null) === null, 4000, 'default off idle');
    await sleep(250);
    await resetMainStats(app);
    await sleep(2500);
    const st = await getMainState(app);
    defaultOff.productWrites = st.stats?.productCount ?? null;
    defaultOff.pass = defaultOff.productWrites === 0;
  } catch (error) {
    defaultOff.error = sanitizeSamplerText(error?.message ?? String(error));
  }
  console.log(`[short] pause default-off pass=${defaultOff.pass}`);
  cases.push(defaultOff);
  return { cases };
}

async function runSettingsChainPhase({ app, mainPage, petPage, errors }) {
  const errStart = errors.length;
  const record = { pass: false, error: null };
  try {
    const initial = await readSettingsOnMain(mainPage);
    record.initialStatus = initial.status;
    record.initialEnabled = initial.data?.petRoamingEnabled ?? null;
    record.initialPolicy = initial.data?.petRoamingPausePolicy ?? null;
    const putFalse = await putSettingsOnMain(mainPage,
      { petRoamingEnabled: false, petRoamingPausePolicy: 'conservative' });
    record.putFalseStatus = putFalse.status;
    await sleep(500);
    const afterFalse = await getMainState(app);
    record.configAfterFalse = afterFalse.manager?.roaming?.config ?? null;
    await focusMainWindow(app);
    const putTrue = await putSettingsOnMain(mainPage,
      { petRoamingEnabled: true, petRoamingPausePolicy: 'standard' });
    record.putTrueStatus = putTrue.status;
    const enabled = await waitForMain(app, (s) =>
      s.manager?.roaming?.config?.enabled === true &&
      s.manager?.roaming?.config?.pausePolicy === 'standard', 6000, 'settings enabled');
    record.enabledConfig = enabled.state.manager?.roaming?.config ?? null;
    const moving = await waitForMain(app, (s) =>
      ['moving', 'dwelling'].includes(s.manager?.roam?.state), 6000, 'settings roam');
    record.movingState = moving.state.manager?.roam?.state ?? null;
    const putFinalFalse = await putSettingsOnMain(mainPage,
      { petRoamingEnabled: false, petRoamingPausePolicy: 'conservative' });
    record.putFinalFalseStatus = putFinalFalse.status;
    const disabled = await waitForMain(app, (s) =>
      s.manager?.roaming?.config?.enabled === false &&
      ['stopped', 'idle'].includes(s.manager?.roam?.state), 6000, 'settings disabled');
    record.disabledConfig = disabled.state.manager?.roaming?.config ?? null;
    record.disabledState = disabled.state.manager?.roam?.state ?? null;
    record.pageErrors = errors.slice(errStart).map((e) => e.message);
    record.pass = record.putTrueStatus === 200 && record.enabledConfig?.enabled === true &&
      record.enabledConfig?.pausePolicy === 'standard' &&
      ['moving', 'dwelling'].includes(record.movingState) &&
      record.disabledConfig?.enabled === false &&
      ['stopped', 'idle'].includes(record.disabledState) && record.pageErrors.length === 0;
  } catch (error) {
    record.error = sanitizeSamplerText(error?.message ?? String(error));
  }
  console.log(`[short] settings-chain pass=${record.pass} state=${record.movingState} err=${record.error ?? '-'}`);
  return record;
}

async function testDisplayRoam({ app, petPage, display, label, errors }) {
  const record = {
    label, displayId: String(display.id), bounds: display.bounds, workArea: display.workArea,
    scaleFactor: display.scaleFactor, primary: display.primary === true, pass: false, error: null,
  };
  const errStart = errors.length;
  try {
    await reportRoamConfig(petPage, { enabled: false });
    await waitForMain(app, (s) => ['stopped', 'idle'].includes(s.manager?.roam?.state), 3000, `${label} idle`).catch(() => null);
    const area = display.workArea;
    const target = {
      x: Math.round(area.x + (area.width - 270) / 2),
      y: Math.round(area.y + area.height - 480 - 8), width: 270, height: 480,
    };
    await setupPetBounds(app, target);
    await sleep(250);
    const placed = await getMainState(app);
    record.placedBounds = placed.petBounds;
    const spatial = await getPetSpatialContext(petPage);
    record.spatialContext = spatial;
    await focusMainWindow(app);
    await resetMainStats(app);
    const t0 = Date.now();
    await reportRoamConfig(petPage, { enabled: true });
    const started = await waitForMain(app, (s) =>
      ['moving', 'dwelling'].includes(s.manager?.roam?.state) &&
      (s.stats?.productCount ?? 0) > 0, 8000, `${label} roam start`);
    const snapStart = await readPetSnapshot(petPage);
    const samples = [];
    for (let i = 0; i < 10; i += 1) {
      await sleep(300);
      const st = await getMainState(app);
      samples.push({ atMs: Date.now() - t0, bounds: st.petBounds, roamState: st.manager?.roam?.state ?? null });
    }
    const snapEnd = await readPetSnapshot(petPage);
    const stEnd = await getMainState(app);
    await reportRoamConfig(petPage, { enabled: false });
    await waitForMain(app, (s) => ['stopped', 'idle'].includes(s.manager?.roam?.state), 3000, `${label} stop`).catch(() => null);
    const tol = 3;
    const inArea = samples.every((s) => s.bounds &&
      s.bounds.x >= area.x - tol && s.bounds.x + s.bounds.width <= area.x + area.width + tol &&
      s.bounds.y >= area.y - tol && s.bounds.y + s.bounds.height <= area.y + area.height + tol);
    const sizeKeysActual = [...new Set(samples.map((s) => `${s.bounds?.width}x${s.bounds?.height}`))];
    const widthValues = samples.map((s) => s.bounds?.width).filter(finite);
    const heightValues = samples.map((s) => s.bounds?.height).filter(finite);
    const sizeRangeOk = widthValues.length > 0 && heightValues.length > 0 &&
      Math.max(...widthValues) - Math.min(...widthValues) <= 2 &&
      Math.max(...heightValues) - Math.min(...heightValues) <= 2;
    const writeEval = evaluateWriteStats({
      writes: stEnd.stats, durationMs: Math.max(1, Date.now() - t0), requireProductWrites: true,
    });
    const appliedDelta = (snapEnd.roaming?.appliedFrames ?? 0) - (snapStart.roaming?.appliedFrames ?? 0);
    record.writeEvaluation = writeEval;
    record.stats = {
      productWrites: stEnd.stats?.productCount ?? null, maxWritesIn1s: stEnd.stats?.maxWritesIn1s ?? null,
      sizeKeys: Object.keys(stEnd.stats?.sizeKeys ?? {}), outsideArbiter: stEnd.stats?.outsideArbiter ?? null,
    };
    record.samples = samples;
    record.actualSizeKeys = sizeKeysActual;
    record.appliedFramesDelta = appliedDelta;
    record.dipToMeters = round(snapEnd.roaming?.dipToMeters ?? null, 8);
    record.roamStateEnd = stEnd.manager?.roam?.state ?? null;
    record.pageErrors = errors.slice(errStart).map((e) => e.message);
    const spatialOk = !spatial || String(spatial.displayId) === String(display.id);
    record.spatialDisplayMatched = spatial ? String(spatial.displayId) === String(display.id) : null;
    const negative = samples.some((s) => s.bounds && s.bounds.x < 0);
    record.negativeCoordinatesObserved = negative;
    record.pass = inArea && sizeRangeOk && writeEval.status === 'pass' &&
      appliedDelta > 0 && spatialOk && record.pageErrors.length === 0;
    if (!record.pass) record.error = 'display condition false';
  } catch (error) {
    record.error = sanitizeSamplerText(error?.message ?? String(error));
    await reportRoamConfig(petPage, { enabled: false }).catch(() => {});
  }
  console.log(`[short] display ${label} pass=${record.pass} placed=${JSON.stringify(record.placedBounds)} ` +
    `actualSizes=${JSON.stringify(record.actualSizeKeys)} applied=${record.appliedFramesDelta} err=${record.error ?? '-'}`);
  return record;
}

async function runEnvironmentPhase({ app, petPage, errors, osEnv }) {
  const displays = await app.evaluate(({ screen }) => screen.getAllDisplays().map((d) => ({
    id: d.id, bounds: d.bounds, workArea: d.workArea, scaleFactor: d.scaleFactor,
    primary: d.id === screen.getPrimaryDisplay().id,
  })));
  const displayRecords = [];
  for (const display of displays) {
    const label = `${display.primary ? 'primary' : 'secondary'}-${display.id}-${display.scaleFactor}x`;
    displayRecords.push(await testDisplayRoam({ app, petPage, display, label, errors }));
  }
  // 跨屏强制移动：漫游中把窗口移到另一块屏，应触发 display-changed / workArea 变化安全停止
  const displayChanged = { pass: false, error: null };
  try {
    const primary = displays.find((d) => d.primary) ?? displays[0];
    const other = displays.find((d) => d.id !== primary.id);
    if (!other) {
      displayChanged.blocked = 'no-secondary-display';
    } else {
      await reportRoamConfig(petPage, { enabled: false });
      await waitForMain(app, (s) => ['stopped', 'idle'].includes(s.manager?.roam?.state), 3000, 'display-change idle').catch(() => null);
      await focusMainWindow(app);
      await reportRoamConfig(petPage, { enabled: true });
      await waitForMain(app, (s) => ['moving', 'dwelling'].includes(s.manager?.roam?.state), 6000, 'display-change moving');
      await sleep(250);
      const target = {
        x: Math.round(other.workArea.x + (other.workArea.width - 270) / 2),
        y: Math.round(other.workArea.y + other.workArea.height - 480 - 8), width: 270, height: 480,
      };
      await setupPetBounds(app, target);
      const stopped = await waitForMain(app, (s) =>
        ['stopped', 'idle'].includes(s.manager?.roam?.state) &&
        (s.manager?.motion?.active ?? null) === null, 2500, 'display-changed stop');
      displayChanged.stopReason = stopped.state.manager?.roam?.stopReason ?? null;
      displayChanged.afterBounds = stopped.state.petBounds;
      await sleep(300);
      const after = await getMainState(app);
      displayChanged.writesAfterStop = (after.stats?.productCount ?? 0) - (stopped.state.stats?.productCount ?? 0);
      displayChanged.pass = ['display-changed', 'work-area-changed', 'write-rejected', 'stopped'].includes(displayChanged.stopReason) &&
        displayChanged.writesAfterStop === 0;
      await reportRoamConfig(petPage, { enabled: false });
    }
  } catch (error) {
    displayChanged.error = sanitizeSamplerText(error?.message ?? String(error));
    await reportRoamConfig(petPage, { enabled: false }).catch(() => {});
  }
  console.log(`[short] display-changed pass=${displayChanged.pass} reason=${displayChanged.stopReason ?? '-'} err=${displayChanged.error ?? '-'}`);

  const scales = [...new Set(displays.map((d) => d.scaleFactor))];
  const has125 = scales.some((s) => Math.abs(s - 1.25) < 0.01);
  const has150 = scales.some((s) => Math.abs(s - 1.5) < 0.01);
  const hasNegative = displays.some((d) => d.bounds.x < 0);
  const cases = [];
  cases.push({
    id: 'single-screen-primary', status: displayRecords.some((d) => d.primary && d.pass) ? 'covered' : 'fail',
    evidence: { displays: displays.length, primary: displayRecords.find((d) => d.primary)?.label ?? null },
  });
  cases.push({
    id: 'multi-screen-negative-coords',
    status: hasNegative ? (displayRecords.filter((d) => d.bounds.x < 0).every((d) => d.pass) ? 'covered' : 'fail') : 'blocked',
    evidence: displayRecords.filter((d) => d.bounds.x < 0).map((d) => ({
      label: d.label, pass: d.pass, placed: d.placedBounds, actualSizes: d.actualSizeKeys,
      negativeObserved: d.negativeCoordinatesObserved, spatialDisplayMatched: d.spatialDisplayMatched,
    })),
  });
  cases.push({
    id: 'dpi-150', status: !has150 ? 'blocked' : (displayRecords.filter((d) => Math.abs(d.scaleFactor - 1.5) < 0.01).every((d) => d.pass) ? 'covered' : 'fail'),
    evidence: { scales, appliedDpi: osEnv.appliedDpi ?? null },
  });
  cases.push({
    id: 'dpi-125', status: has125 ? (displayRecords.filter((d) => Math.abs(d.scaleFactor - 1.25) < 0.01).every((d) => d.pass) ? 'covered' : 'fail') : 'blocked',
    reason: has125 ? null : '当前环境无 125% DPI 显示器（scales=' + JSON.stringify(scales) + '）',
  });
  cases.push({
    id: 'taskbar-always-visible', status: displayRecords.some((d) => d.pass) ? 'covered' : 'fail',
    evidence: { workAreaDiffersFromBounds: displays.map((d) => ({
      id: d.id, bounds: d.bounds, workArea: d.workArea,
    })) },
  });
  cases.push({
    id: 'taskbar-auto-hide',
    status: osEnv.taskbarAutoHide === true && displayRecords.some((d) => d.pass) ? 'covered' : 'blocked',
    reason: osEnv.taskbarAutoHide === true ? null : '当前任务栏未启用自动隐藏（不修改用户系统设置）',
    evidence: { taskbarAutoHide: osEnv.taskbarAutoHide ?? null, taskbarSettingByte: osEnv.taskbarSettingByte ?? null },
  });
  cases.push({
    id: 'remote-desktop', status: osEnv.remoteSession === true ? 'blocked' : 'blocked',
    reason: osEnv.remoteSession === true ? '远程会话中未执行真机走查' : '当前为本地会话（remoteSession=false），无法在非远程桌面验证 remote 专用路径；由单测覆盖',
    evidence: { remoteSession: osEnv.remoteSession ?? null },
  });
  cases.push({
    id: 'real-os-sleep', status: 'blocked',
    reason: '不可在自动化中安全挂起宿主系统；已通过 powerMonitor suspend/resume 信号注入覆盖暂停/3s 宽限恢复路径',
  });
  cases.push({
    id: 'display-unplug', status: 'blocked',
    reason: '不可安全物理拔屏；已通过跨屏强制移动（display-changed 安全停止）与多屏/负坐标实测覆盖邻近路径',
    evidence: { displayChanged },
  });
  cases.push({
    id: 'fullscreen-window', status: null, // filled by short main from pause matrix
  });
  return { displays, displayRecords, displayChanged, osEnv, cases };
}

async function captureRubricScreenshots({ app, mainPage, petPage, errors, rawDir }) {
  const shots = { vrm0: [], vrm1: [] };
  const primary = await app.evaluate(({ screen }) => {
    const d = screen.getPrimaryDisplay();
    return { workArea: d.workArea, bounds: d.bounds };
  });
  const area = primary.workArea;
  const safe = {
    x: Math.round(area.x + (area.width - 270) / 2),
    y: Math.round(area.y + area.height - 480 - 8), width: 270, height: 480,
  };
  for (const model of MODELS) {
    const { page } = model.short === 'vrm0'
      ? { page: petPage } : await ensurePetModel(app, mainPage, model, errors);
    await reportRoamConfig(page, { enabled: false });
    await waitForMain(app, (s) => ['stopped', 'idle'].includes(s.manager?.roam?.state), 3000, 'shots idle').catch(() => null);
    await setupPetBounds(app, safe);
    await sleep(150);
    await focusMainWindow(app);
    await reportRoamConfig(page, { enabled: true });
    await waitForMain(app, (s) => ['moving', 'dwelling'].includes(s.manager?.roam?.state), 6000, 'shots moving');
    const prefix = `wbfm-v78-t7-${model.short}`;
    for (let i = 0; i < 4; i += 1) {
      await sleep(420);
      const file = await takeScreenshot(page, rawDir, `${prefix}-roam-${i + 1}`);
      if (file) shots[model.short].push(file);
    }
    await reportRoamConfig(page, { enabled: false });
    await waitForMain(app, (s) => ['stopped', 'idle'].includes(s.manager?.roam?.state), 3000, 'shots stop').catch(() => null);
    await sleep(320);
    const stopped = await takeScreenshot(page, rawDir, `${prefix}-stopped`);
    if (stopped) shots[model.short].push(stopped);
    shots[model.short].push(`${prefix}-stop-state:${JSON.stringify((await readPetSnapshot(page)).roaming)}`);
  }
  // 截图阶段若切换到了 VRM1，切回 feibi 供后续一致
  return shots;
}

async function shortMain(options) {
  const rawDir = options.rawDir;
  mkdirSync(rawDir, { recursive: true });
  const dataRoot = ensureIsolatedData(rawDir, options.dataRoot);
  const userDataDir = path.join(rawDir, 'user-data-short');
  const osEnv = await runPowerShellEnv();
  const next = await startNextDev({ dataRoot, rawDir });
  let electron = null;
  let guard = null;
  const startedAt = new Date().toISOString();
  try {
    electron = await launchElectronApp({ dataRoot, userDataDir, rawDir, label: 'short' });
    const { app } = electron;
    const mainWin = await getPageByRole(app, 'main', 90_000);
    await mainWin.page.waitForLoadState('domcontentloaded').catch(() => {});
    const focusHelper = await createFocusHelper(app);
    guard = createForegroundGuard(app, app.process().pid, focusHelper);
    guard.start();
    const errors = [];
    watchPageErrors(mainWin.page, errors, 'main');
    const displaysInfo = await app.evaluate(({ screen }) => ({
      displays: screen.getAllDisplays().map((d) => ({
        id: d.id, bounds: d.bounds, workArea: d.workArea, scaleFactor: d.scaleFactor,
        primary: d.id === screen.getPrimaryDisplay().id,
      })),
      cursor: screen.getCursorScreenPoint(),
    }));

    let petPage = await openPet(app, mainWin.page, MODELS[0].token);
    watchPageErrors(petPage, errors, 'pet-vrm0');
    let ready = await waitPetReady(petPage, { expectRig: MODELS[0].expectRig });
    const defaultMain = await getMainState(app);
    const only = options.only ? new Set(options.only.split(',').map((s) => s.trim()).filter(Boolean)) : null;
    const want = (name) => !only || only.has('all') || only.has(name);
    const settingsChain = want('settings')
      ? await runSettingsChainPhase({ app, mainPage: mainWin.page, petPage, errors }) : null;
    await reportRoamConfig(petPage, { enabled: false });

    let resources = null;
    if (want('resources')) {
      resources = await runResourcePhase({
        app, mainPage: mainWin.page, errors, seconds: options.resourceSeconds,
        focusHelper: await createFocusHelper(app),
      });
      console.log(`[short] resources status=${resources.evaluation.status}`);
    }
    let cycles = null;
    if (want('cycles')) {
      const feibi = await ensurePetModel(app, mainWin.page, MODELS[0], errors);
      petPage = feibi.page;
      cycles = await runCyclePhase({ app, mainPage: mainWin.page, petPage, errors });
      console.log(`[short] cycles status=${cycles.summary.status} starts=${cycles.summary.summary.starts} reversals=${cycles.summary.summary.reversals}`);
    }
    let takeovers = null;
    if (want('takeovers')) {
      const got = await ensurePetModel(app, mainWin.page, MODELS[0], errors);
      petPage = got.page;
      takeovers = await runTakeoverPhase({ app, mainPage: mainWin.page, petPage, errors, rawDir });
      console.log(`[short] takeovers status=${takeovers.summary.status}`);
    }
    let closeOpen = null;
    if (want('closeopen')) {
      const got = await ensurePetModel(app, mainWin.page, MODELS[0], errors);
      petPage = got.page;
      closeOpen = await runCloseOpenPhase({ app, mainPage: mainWin.page, petPage, errors });
      console.log(`[short] closeopen status=${closeOpen.summary.status}`);
    }
    let pauseMatrix = null;
    if (want('pause')) {
      const got = await ensurePetModel(app, mainWin.page, MODELS[0], errors);
      petPage = got.page;
      pauseMatrix = await runPauseMatrixPhase({ app, mainPage: mainWin.page, petPage, errors });
      console.log(`[short] pause ${pauseMatrix.cases.filter((c) => c.pass).length}/${pauseMatrix.cases.length}`);
    }
    let environment = null;
    if (want('env')) {
      const got = await ensurePetModel(app, mainWin.page, MODELS[0], errors);
      petPage = got.page;
      environment = await runEnvironmentPhase({ app, petPage, errors, osEnv });
    }
    const fullscreenCase = pauseMatrix?.cases?.find((c) => c.name === 'fullscreen-window');
    const fsEntry = environment?.cases?.find((c) => c.id === 'fullscreen-window');
    if (fsEntry) {
      fsEntry.status = fullscreenCase?.pass ? 'covered' : 'fail';
      fsEntry.evidence = { pass: fullscreenCase?.pass ?? false, pauseLatencyMs: fullscreenCase?.pauseLatencyMs ?? null,
        resumeAfterClearMs: fullscreenCase?.resumeAfterClearMs ?? null, reasons: fullscreenCase?.pausedReasons ?? null };
    }
    let screenshots = null;
    if (want('screens')) {
      const got = await ensurePetModel(app, mainWin.page, MODELS[0], errors);
      petPage = got.page;
      screenshots = await captureRubricScreenshots({ app, mainPage: mainWin.page, petPage, errors, rawDir });
    }

    const calibrations = await Promise.all(MODELS.map(async (model) => {
      const run = resources?.runs?.find((r) => r.modelToken === model.token && r.mode === 'candidate');
      const ref = model.short === 'vrm0'
        ? { dipToMeters: 0.00393304, legLength: 0.72177, groundY: 0.038816 }
        : { dipToMeters: 0.00393304, legLength: 0.81236, groundY: 0.105667 };
      const dip = run?.dipToMeters ?? null;
      const deviationPct = dip ? Math.abs(dip - ref.dipToMeters) / ref.dipToMeters * 100 : null;
      const speedWorldPerSec = dip ? 76.28 * dip : null;
      return {
        modelToken: model.token, short: model.short, measuredDipToMeters: dip,
        referenceDipToMeters: ref.dipToMeters, deviationPct: round(deviationPct, 3),
        gaitSpeedWorldPerSecAt76_28Dip: round(speedWorldPerSec, 4),
        targetSpeedWorldPerSec: 0.30,
        speedDeviationPct: speedWorldPerSec ? round(Math.abs(speedWorldPerSec - 0.30) / 0.30 * 100, 3) : null,
        pass: deviationPct !== null && deviationPct <= 5,
      };
    }));

    const out = {
      schema: '7.8-task7-short-raw-v1',
      startedAt, finishedAt: new Date().toISOString(),
      rawDir, dataRoot, userDataDir,
      osEnv, displays: displaysInfo.displays,
      initial: {
        ready, defaultRoaming: defaultMain.manager?.roaming ?? null,
        defaultRoam: defaultMain.manager?.roam ?? null,
      },
      settingsChain,
      calibrations,
      resources,
      cycles,
      takeovers,
      closeOpen,
      pauseMatrix: pauseMatrix ? {
        cases: pauseMatrix.cases,
        passCount: pauseMatrix.cases.filter((c) => c.pass).length,
        total: pauseMatrix.cases.length,
      } : null,
      environment,
      screenshots,
      foregroundGuard: guard?.stats ?? null,
      pageErrors: errors,
      notes: [
        '全部写入/移动均来自真实 Electron BrowserWindow + 主进程 PetManager/PetRoamingController；setupBounds 用于环境/接管前摆位并单独计 setupCount。',
        '锁屏/睡眠/电池暂停通过 powerMonitor 事件注入（非真实系统锁屏/睡眠/拔电）；真实 OS 睡眠与物理拔屏标记 blocked。',
        '拖拽/抛掷接管使用 koffi user32 SetCursorPos 真实移动系统光标并走 pet: dragBegin/dragTo/dragEnd IPC；点击接管为真实右键命中盒触发 showMenu 停止漫游后 ESC 关闭菜单。',
        '右键菜单取消使用 keybd_event ESC；若注入失败会在 pageErrors/控制台及 records 体现。',
      ],
    };
    const outPath = path.join(rawDir, 'short-summary.json');
    await writeFile(outPath, `${JSON.stringify(out, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify({
      outPath,
      settingsChain: settingsChain?.pass ?? null,
      resources: resources?.evaluation?.status ?? null,
      cycles: cycles?.summary?.status ?? null,
      takeovers: takeovers?.summary?.status ?? null,
      closeOpen: closeOpen?.summary?.status ?? null,
      pause: pauseMatrix ? `${pauseMatrix.cases.filter((c) => c.pass).length}/${pauseMatrix.cases.length}` : null,
      env: environment?.cases?.map((c) => `${c.id}:${c.status}`) ?? null,
      calibrations: calibrations.map((c) => `${c.short}:${c.deviationPct}%`),
      pageErrors: errors.length,
    }, null, 2));
  } finally {
    try { await guard?.stop(); } catch { /* ignore */ }
    try { await destroyFocusHelper(electron?.app); } catch { /* ignore */ }
    try { await electron?.app?.close(); } catch { /* ignore */ }
    await next.stop();
  }
}

async function longMain(options) {
  const rawDir = options.rawDir;
  mkdirSync(rawDir, { recursive: true });
  const dataRoot = ensureIsolatedData(rawDir, options.dataRoot);
  const userDataDir = path.join(rawDir, 'user-data-long');
  const osEnv = await runPowerShellEnv();
  const next = await startNextDev({ dataRoot, rawDir });
  let electron = null;
  let guard = null;
  const startedAt = new Date().toISOString();
  const durationMs = Math.max(1, options.durationMin) * 60_000;
  try {
    electron = await launchElectronApp({ dataRoot, userDataDir, rawDir, label: 'long' });
    const { app } = electron;
    const mainWin = await getPageByRole(app, 'main', 90_000);
    await mainWin.page.waitForLoadState('domcontentloaded').catch(() => {});
    const focusHelper = await createFocusHelper(app);
    guard = createForegroundGuard(app, app.process().pid, focusHelper);
    guard.start();
    const errors = [];
    watchPageErrors(mainWin.page, errors, 'main');
    const petPage = await openPet(app, mainWin.page, MODELS[0].token);
    watchPageErrors(petPage, errors, 'pet-vrm0');
    await waitPetReady(petPage, { expectRig: MODELS[0].expectRig });
    const cdpSession = await petPage.context().newCDPSession(petPage).catch(() => null);
    if (cdpSession) await cdpSession.send('Performance.enable').catch(() => {});
    await focusMainWindow(app);
    const baseMain = await getMainState(app);
    const baseSnap = await readPetSnapshot(petPage);
    const restBaseline = baseSnap.restHash;
    const displays = await app.evaluate(({ screen }) => screen.getAllDisplays().map((d) => ({
      id: d.id, bounds: d.bounds, workArea: d.workArea, scaleFactor: d.scaleFactor,
      primary: d.id === screen.getPrimaryDisplay().id,
    })));
    await reportRoamConfig(petPage, { enabled: false });
    await waitForMain(app, (s) => ['stopped', 'idle'].includes(s.manager?.roam?.state), 3000, 'long pre-idle').catch(() => null);
    await focusMainWindow(app);
    await app.evaluate(() => globalThis.__wbfmT7?.setCapture?.({ captureStacks: true, captureWrites: false }));
    await resetMainStats(app);
    await reportRoamConfig(petPage, { enabled: true, pausePolicy: 'conservative' });
    await waitForMain(app, (s) => ['moving', 'dwelling'].includes(s.manager?.roam?.state) &&
      (s.stats?.productCount ?? 0) > 0, 8000, 'long roam start');
    await sleep(3000);
    await petPage.evaluate(installTask3RafProbeInPage);
    const samples = [];
    const jsonlPath = path.join(rawDir, 'long-samples.jsonl');
    writeFileSync(jsonlPath, '', 'utf8');
    const startedWall = Date.now();
    let nextFull = 0;
    let nextHeartbeat = 0;
    let nextFrame = 0;
    let heartbeatCount = 0;
    let heartbeatLost = 0;
    let sampleIndex = 0;
    let lastFrameStats = null;
    const screenshotPath = await takeScreenshot(petPage, rawDir, 'wbfm-v78-t7-long-start');
    while (Date.now() - startedWall < durationMs) {
      const elapsed = Date.now() - startedWall;
      if (elapsed >= nextHeartbeat) {
        nextHeartbeat += 5000;
        heartbeatCount += 1;
        const hb = await getMainState(app).catch(() => null);
        const alive = Boolean(hb?.petWindow && hb.petWindow.destroyed !== true);
        if (!alive) heartbeatLost += 1;
      }
      if (elapsed >= nextFrame) {
        nextFrame += 60_000;
        await petPage.evaluate(startTask3RafWindowInPage).catch(() => null);
        const frame = await petPage.evaluate(runTask7FrameWindowInPage, { durationMs: 2000, sampleEveryMs: 500 }).catch(() => null);
        const raf = await petPage.evaluate(stopTask3RafWindowInPage, { bucketMs: 1000 }).catch(() => null);
        lastFrameStats = frame ? {
          atMs: Date.now() - startedWall, fps: round(frame.fps, 3),
          frameP95Ms: round(frame.frameP95Ms, 3), frameP50Ms: round(frame.frameP50Ms, 3),
          rafP95AvgMs: round(raf?.bucketP95AvgMs ?? raf?.overallP95Ms ?? null, 3),
          heapPeakMB: round(frame.heapPeakMB, 3),
        } : null;
      }
      if (elapsed >= nextFull) {
        nextFull += 15_000;
        const atMs = Date.now() - startedWall;
        const mainState = await getMainState(app).catch(() => null);
        const snap = await readPetSnapshot(petPage).catch(() => null);
        const perf = cdpSession ? await cdpSession.send('Performance.getMetrics').catch(() => null) : null;
        const alive = Boolean(mainState?.petWindow && mainState.petWindow.destroyed !== true);
        if (!alive) {
          heartbeatLost += 1;
          const lostSample = {
            index: sampleIndex, atMs, alive: false, bounds: null, heapMB: null, domNodes: null,
            resources: null, listeners: null, activeIntervals: null, activeTimeouts: null, activeRafs: null,
            restHash: null, mainRoamState: mainState?.manager?.roam?.state ?? null,
            mainTurns: mainState?.manager?.roam?.turns ?? null, fps: null, error: 'window-lost',
          };
          samples.push(lostSample);
          appendFileSync(jsonlPath, `${JSON.stringify(lostSample)}\n`);
          break;
        }
        const sample = {
          index: sampleIndex, atMs, alive: true,
          bounds: mainState.petWindow.bounds,
          heapMB: snap?.memory ? round(snap.memory.usedJSHeapSize / 1048576, 3) : null,
          domNodes: snap?.domNodes ?? null,
          resources: snap?.resources ?? null,
          listeners: metricValue(perf?.metrics, 'JSEventListeners'),
          activeIntervals: snap?.pageProbe?.activeIntervals ?? null,
          activeTimeouts: snap?.pageProbe?.activeTimeouts ?? null,
          activeRafs: snap?.pageProbe?.activeRafs ?? null,
          restHash: snap?.restHash ?? null,
          restDrift: snap?.rest?.drift ?? null,
          mainRoamState: mainState.manager?.roam?.state ?? null,
          mainTurns: mainState.manager?.roam?.turns ?? null,
          mainDistanceDip: round(mainState.manager?.roam?.distanceMovedDip ?? null, 2),
          movementId: mainState.manager?.roam?.movementId ?? null,
          generation: mainState.manager?.motion?.windowGeneration ?? null,
          pausedReasons: mainState.manager?.roaming?.reasons ?? null,
          rendererRoaming: snap?.roaming ?? null,
          spatialRest: snap?.rest ?? null,
          probeErrors: snap?.pageProbe?.errors ?? null,
          cdpHeapUsedMB: perf ? round((metricValue(perf.metrics, 'JSHeapUsedSize') ?? 0) / 1048576, 3) : null,
          cdpNodes: metricValue(perf?.metrics, 'Nodes'),
          fps: lastFrameStats?.fps ?? null,
          frameP95Ms: lastFrameStats?.frameP95Ms ?? null,
          rafP95AvgMs: lastFrameStats?.rafP95AvgMs ?? null,
          writeStatsAtSample: mainState.stats ? {
            productCount: mainState.stats.productCount, maxWritesIn1s: mainState.stats.maxWritesIn1s,
            minGapMs: round(mainState.stats.minGapMs, 3), sizeKeys: mainState.stats.sizeKeys,
            outsideArbiter: mainState.stats.outsideArbiter, sources: mainState.stats.sources,
          } : null,
        };
        samples.push(sample);
        appendFileSync(jsonlPath, `${JSON.stringify(sample)}\n`);
        if (sampleIndex % 8 === 0) {
          console.log(`[long] ${(atMs / 60000).toFixed(1)}m heap=${sample.heapMB}MB dom=${sample.domNodes} ` +
            `listeners=${sample.listeners} timers=${sample.activeIntervals}+${sample.activeTimeouts} ` +
            `geo=${sample.resources?.geometries} tex=${sample.resources?.textures} prog=${sample.resources?.programs} ` +
            `roam=${sample.mainRoamState} turns=${sample.mainTurns} rest=${sample.restHash}`);
        }
        sampleIndex += 1;
      }
      const nowElapsed = Date.now() - startedWall;
      const waits = [nextHeartbeat - nowElapsed, nextFull - nowElapsed, nextFrame - nowElapsed].filter((v) => v > 0);
      const waitMs = Math.min(1000, waits.length ? Math.min(...waits) : 200);
      await sleep(Math.max(50, waitMs));
    }
    const wallDurationMs = Date.now() - startedWall;
    const endMain = await getMainState(app).catch(() => null);
    const endSnap = await readPetSnapshot(petPage).catch(() => null);
    const writeStats = endMain?.stats ?? null;
    const finalScreenshot = await takeScreenshot(petPage, rawDir, 'wbfm-v78-t7-long-end').catch(() => null);
    await reportRoamConfig(petPage, { enabled: false }).catch(() => {});
    await waitForMain(app, (s) => ['stopped', 'idle'].includes(s.manager?.roam?.state) &&
      (s.manager?.motion?.active ?? null) === null, 5000, 'long settle').catch(() => null);
    await sleep(500);
    const settledSnap = await readPetSnapshot(petPage).catch(() => null);
    const settledMain = await getMainState(app).catch(() => null);
    const pageErrors = errors.slice().map((e) => e.message);
    const probeErrors = settledSnap?.pageProbe?.errors ?? [];
    const allErrors = [...pageErrors, ...probeErrors.map((e) => e.message ?? String(e))];
    const analysis = analyzeLongRun({
      samples, writeStats, durationMs: wallDurationMs, pageErrors: allErrors,
      expectedWidth: 270, expectedHeight: 480,
    });
    // 实际窗口尺寸（271x481 等 OS DPI 取整）常量性单独核对
    const actualSizes = [...new Set(samples.filter((s) => s.bounds).map((s) =>
      `${round(s.bounds.width, 2)}x${round(s.bounds.height, 2)}`))];
    const actualWidths = samples.map((s) => s.bounds?.width).filter(finite);
    const actualHeights = samples.map((s) => s.bounds?.height).filter(finite);
    const actualWidthRange = actualWidths.length ? Math.max(...actualWidths) - Math.min(...actualWidths) : null;
    const actualHeightRange = actualHeights.length ? Math.max(...actualHeights) - Math.min(...actualHeights) : null;
    const restAfterSettle = settledSnap?.restHash ?? null;
    const extraChecks = [
      { id: 'heartbeat-window-alive', status: heartbeatLost === 0 ? 'pass' : 'fail',
        value: { heartbeatCount, heartbeatLost }, threshold: 0 },
      { id: 'actual-size-constant',
        status: actualWidthRange !== null && actualHeightRange !== null &&
          actualWidthRange <= 2 && actualHeightRange <= 2 ? 'pass' : 'fail',
        value: { actualSizes, actualWidthRange: round(actualWidthRange, 3), actualHeightRange: round(actualHeightRange, 3), toleranceDip: 2 },
        threshold: 'range≤2 DIP' },
      { id: 'rest-after-settle', status: restAfterSettle && restAfterSettle === restBaseline ? 'pass' : 'fail',
        value: { baseline: restBaseline, afterSettle: restAfterSettle }, threshold: 'equal-baseline' },
    ];
    analysis.checks.push(...extraChecks);
    if (extraChecks.some((c) => c.status !== 'pass')) analysis.status = 'fail';
    const out = {
      schema: '7.8-task7-long-raw-v1',
      startedAt, finishedAt: new Date().toISOString(),
      rawDir, dataRoot, userDataDir, osEnv, displays,
      requestedDurationMs: durationMs, wallDurationMs,
      model: MODELS[0],
      baseline: {
        main: { roaming: baseMain.manager?.roaming ?? null, roam: baseMain.manager?.roam ?? null },
        snapshot: { rig: baseSnap.rig, restHash: baseSnap.restHash, resources: baseSnap.resources,
          memory: baseSnap.memory, pageProbe: baseSnap.pageProbe },
      },
      end: {
        main: endMain ? { roaming: endMain.manager?.roaming ?? null, roam: endMain.manager?.roam ?? null,
          motion: endMain.manager?.motion ?? null, stats: endMain.stats ?? null } : null,
        snapshot: endSnap ? { rig: endSnap.rig, restHash: endSnap.restHash, resources: endSnap.resources,
          memory: endSnap.memory, pageProbe: endSnap.pageProbe } : null,
        settled: settledSnap ? { restHash: settledSnap.restHash, roaming: settledSnap.roaming,
          pageProbe: settledSnap.pageProbe } : null,
        settledRoamState: settledMain?.manager?.roam?.state ?? null,
      },
      sampleCount: samples.length,
      jsonlPath,
      screenshots: [screenshotPath, finalScreenshot].filter(Boolean),
      analysis,
      foregroundGuard: guard?.stats ?? null,
      pageErrors,
      probeErrors,
      notes: [
        '30 分钟长跑为当前主屏/feibi（VRM0）；VRM1 短资源与换模型已覆盖。',
        '样本每 15s 一次（窗口/尺寸/heap/DOM/WebGL/监听器/定时器/REST/主进程状态），心跳每 5s 一次，fps/rAF 每 60s 采 2s。',
        'baseline 为启动漫游 3s 后第一个样本；所有样本与失败样本原样保留在 rawDir/long-samples.jsonl。',
      ],
    };
    const outPath = path.join(rawDir, 'long-summary.json');
    await writeFile(outPath, `${JSON.stringify(out, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify({
      outPath, status: analysis.status, samples: samples.length, wallDurationMs,
      checks: analysis.checks.map((c) => `${c.id}:${c.status}`), summary: analysis.summary,
    }, null, 2));
  } finally {
    try { await guard?.stop(); } catch { /* ignore */ }
    try { await destroyFocusHelper(electron?.app); } catch { /* ignore */ }
    try { await electron?.app?.close(); } catch { /* ignore */ }
    await next.stop();
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.mode === 'smoke') {
    await smokeMain(options);
    return;
  }
  if (options.mode === 'short') {
    await shortMain(options);
    return;
  }
  if (options.mode === 'long') {
    await longMain(options);
    return;
  }
  throw new Error(`mode ${options.mode} 尚未实现`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[v78-task7-suite] ${error?.stack ?? sanitizeSamplerText(error?.message ?? error)}`);
    process.exitCode = 1;
  });
}
