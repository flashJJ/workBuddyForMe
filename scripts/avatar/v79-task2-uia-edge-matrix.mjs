#!/usr/bin/env node
/**
 * v7.9 Task 2 剩余项真机验收：自绘 UI / 虚拟化 / 元素级遮挡 / 权限边界。
 * - 隔离 Next 42352 / Electron CDP 43152，数据根 D:/caches/temp/wbfm-v79-task2-edge；
 * - 只读控制通道路由：/displays/list、/windows/list、/uia/list（不调用写/激活路由）；
 * - 临时 WPF fixture（main/custom/virtualized/blocker）由本脚本启动/关闭，固定合成内容；
 * - Win32 只读命中测试/自有 fixture 层叠安排；元素级遮挡由产品 /uia/list 5 点 WindowFromPoint 建模；
 * - 权限不足真实高完整性窗口需 UAC 提升，遵守边界不触发 UAC，该真实场景记 UNCOVERED，映射由单测覆盖；
 * - 证据仅保留脱敏摘要（句柄/PID/token/用户路径均不落盘）。
 *
 * 用法：
 *   node scripts/avatar/v79-task2-uia-edge-matrix.mjs
 *     [--out=docs/plan/archive/v7/v7.9/evidence/task2-uia-edge-20261218.json]
 *     [--raw-dir=D:/caches/temp/wbfm-v79-task2-edge]
 */
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { _electron as electronLauncher } from 'playwright';
import {
  DESKTOP_DIR, ELECTRON_EXE, REPO_ROOT, cleanupRuntime, channelPost, killTree, parseCliArgs,
  pidAlive, prepareIsolatedData, requirePortsFree, sanitizeError, sleep, startNextDev,
  waitForDiscovery,
} from './v79-isolated-runtime.mjs';

const DEV_PORT = 42352;
const DEBUG_PORT = 43152;
const DEFAULT_RAW_DIR = 'D:/caches/temp/wbfm-v79-task2-edge';
const DEFAULT_OUT = 'docs/plan/archive/v7/v7.9/evidence/task2-uia-edge-20261218.json';
const FIXTURE_SCRIPT = path.join(REPO_ROOT, 'scripts', 'avatar', 'v79-task2-uia-fixture.ps1');
const TSX_CLI = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const MAIN_TITLE = 'WBFM V79 Task2 Edge Main';
const BLOCKER_TITLE = 'WBFM V79 Task2 Edge Occluder';
const CUSTOM_TITLE = 'WBFM V79 Task2 Edge Custom';
const VIRTUAL_TITLE = 'WBFM V79 Task2 Edge Virtual';
const READ_ONLY_ROUTES = new Set(['/displays/list', '/windows/list', '/uia/list']);
const FORBIDDEN_ROUTES = new Set([
  '/windows/focus', '/input/mouse-move', '/input/mouse-click', '/input/mouse-scroll',
  '/input/keyboard-type', '/input/keyboard-press', '/app/launch',
  '/browser/open', '/browser/read', '/browser/snapshot', '/browser/click', '/browser/type', '/browser/close',
  '/screen/snapshot', '/pet/status', '/pet/command',
]);

function digestHandle(handle) {
  if (handle === undefined || handle === null || handle === '') return null;
  return `hwnd:${createHash('sha256').update(String(handle)).digest('hex').slice(0, 12)}`;
}
function digestPid(pid) {
  return pid ? `pid:${createHash('sha256').update(String(pid)).digest('hex').slice(0, 12)}` : null;
}
function digestText(value) {
  if (value === undefined || value === null || value === '') return null;
  return `sha256:${createHash('sha256').update(String(value)).digest('hex').slice(0, 16)}`;
}
function rectValid(rect) {
  return Boolean(rect && typeof rect === 'object' &&
    [rect.x, rect.y, rect.width, rect.height].every((n) => typeof n === 'number' && Number.isFinite(n)) &&
    rect.width > 0 && rect.height > 0);
}
function powershellExe() {
  return `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
}

async function launchElectronDirect({ dataRoot, userDataDir, rawDir, devUrl, debugPort, electronExe }) {
  mkdirSync(userDataDir, { recursive: true });
  mkdirSync(rawDir, { recursive: true });
  const marker = path.join(userDataDir, 'pet-first-run.json');
  if (!existsSync(marker)) {
    writeFileSync(marker, JSON.stringify({ openedAt: new Date().toISOString(), closedByUser: true }), 'utf8');
  }
  const logPath = path.join(rawDir, 'electron.log');
  const env = {
    ...process.env,
    WBFM_DEV: '1',
    WBFM_DEV_SERVER_URL: devUrl,
    WBFM_DEBUG_PORT: String(debugPort),
    WBFM_DATA_ROOT: dataRoot,
    WBFM_USER_DATA_DIR: userDataDir,
  };
  delete env.WBFM_SANDBOX_HOST;
  const app = await electronLauncher.launch({
    executablePath: electronExe,
    args: [DESKTOP_DIR, '--no-proxy-server'],
    cwd: rawDir,
    timeout: 120_000,
    env,
  });
  const proc = app.process();
  const pipe = (chunk) => { try { appendFileSync(logPath, chunk); } catch { /* ignore */ } };
  proc.stdout?.on('data', pipe);
  proc.stderr?.on('data', pipe);
  return { app, logPath, pid: proc.pid ?? null };
}

function launchFixture({ mode, title, x, y, readyFile, rawDir, label }) {
  if (existsSync(readyFile)) rmSync(readyFile, { force: true });
  let stderr = '';
  const child = spawn(powershellExe(), [
    '-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
    '-File', FIXTURE_SCRIPT, '-Mode', mode, '-Title', title, '-X', String(x), '-Y', String(y), '-ReadyFile', readyFile,
  ], { cwd: rawDir, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  child.stderr?.on('data', (chunk) => { if (stderr.length < 2000) stderr += String(chunk); });
  let exited = false;
  let exitCode = null;
  child.on('exit', (code) => { exited = true; exitCode = code; });
  return {
    child, mode, title, readyFile, label,
    get exited() { return exited; },
    get exitCode() { return exitCode; },
    get stderrTail() { return stderr.slice(-300); },
  };
}

async function waitFixtureReady(fixture, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (existsSync(fixture.readyFile)) {
      const text = readFileSync(fixture.readyFile, 'utf8').trim();
      const [handleLine, pidLine] = text.split(/\r?\n/);
      const handle = String(handleLine ?? '').trim();
      const pid = Number(pidLine);
      if (/^\d+$/.test(handle) && Number.isSafeInteger(pid) && pid > 0) return { handle, pid, hwnd: Number(handle) };
    }
    if (fixture.exited) throw new Error(`fixture(${fixture.mode}) 提前退出 stderr=${fixture.stderrTail}`);
    if (Date.now() > deadline) throw new Error(`等待 fixture(${fixture.mode}) 就绪超时`);
    await sleep(150);
  }
}

async function waitListed(callChannel, handle, timeoutMs = 12_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await callChannel('/windows/list', {});
    const win = res.json?.windows?.find?.((w) => String(w.handle) === String(handle)) ?? null;
    if (win) return win;
    await sleep(250);
  }
  return null;
}

async function closeFixture(fixture, info, win32) {
  const out = { mode: fixture?.mode ?? null, closedByMessage: false, killed: false, aliveAfter: null };
  if (!fixture) return { ...out, aliveAfter: false };
  if (win32 && info?.hwnd) {
    try { out.closedByMessage = win32.postClose(info.hwnd); } catch { /* ignore */ }
  }
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    if (!pidAlive(info?.pid) || fixture.exited) break;
    await sleep(120);
  }
  if (pidAlive(info?.pid) || (!fixture.exited && fixture.child?.pid)) {
    try { killTree(fixture.child.pid || info?.pid); } catch { /* ignore */ }
    out.killed = true;
    await sleep(400);
  }
  out.aliveAfter = Boolean(info?.pid && pidAlive(info.pid));
  return out;
}

async function loadWin32() {
  let koffi;
  try { koffi = (await import('koffi')).default; } catch { return null; }
  try {
    const user32 = koffi.load('user32.dll');
    const kernel32 = koffi.load('kernel32.dll');
    const SetProcessDPIAware = user32.func('bool __stdcall SetProcessDPIAware()');
    try { SetProcessDPIAware(); } catch { /* ignore */ }
    const GetForegroundWindow = user32.func('uintptr_t __stdcall GetForegroundWindow()');
    const GetWindowThreadProcessId = user32.func('uint32_t __stdcall GetWindowThreadProcessId(uintptr_t h, _Out_ uint32_t* pid)');
    const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(uintptr_t h)');
    const SetWindowPos = user32.func('bool __stdcall SetWindowPos(uintptr_t h, intptr_t after, int x, int y, int cx, int cy, uint flags)');
    const SetForegroundWindow = user32.func('bool __stdcall SetForegroundWindow(uintptr_t h)');
    const PostMessageW = user32.func('bool __stdcall PostMessageW(uintptr_t h, uint msg, uintptr_t w, intptr_t l)');
    const GetWindowRect = user32.func('bool __stdcall GetWindowRect(uintptr_t h, _Out_ int32_t* rect)');
    const GetAncestor = user32.func('uintptr_t __stdcall GetAncestor(uintptr_t h, uint flags)');
    const AttachThreadInput = user32.func('bool __stdcall AttachThreadInput(uint32_t attach, uint32_t attachTo, bool on)');
    const BringWindowToTop = user32.func('bool __stdcall BringWindowToTop(uintptr_t h)');
    const SwitchToThisWindow = user32.func('void __stdcall SwitchToThisWindow(uintptr_t h, bool altTab)');
    const GetCurrentThreadId = kernel32.func('uint32_t __stdcall GetCurrentThreadId()');
    const POINT = koffi.struct('WbfmEdgePoint', { x: 'int32', y: 'int32' });
    const WindowFromPoint = user32.func('uintptr_t __stdcall WindowFromPoint(WbfmEdgePoint pt)');
    const num = (value) => Number(value ?? 0);
    const hwnd = (value) => Number(value ?? 0);
    return {
      HWND_TOPMOST: -1,
      HWND_NOTOPMOST: -2,
      HWND_TOP: 0,
      SWP_NOSIZE: 0x0001,
      SWP_NOMOVE: 0x0002,
      SWP_NOZORDER: 0x0004,
      SWP_NOACTIVATE: 0x0010,
      SWP_SHOWWINDOW: 0x0040,
      WM_CLOSE: 0x0010,
      fg: () => hwnd(GetForegroundWindow()),
      isVisible: (h) => Boolean(IsWindowVisible(h)),
      setPos: (h, after, x, y, cx, cy, flags) => Boolean(SetWindowPos(h, after, x, y, cx, cy, flags)),
      setForeground: (h) => Boolean(SetForegroundWindow(h)),
      bringToTop: (h) => Boolean(BringWindowToTop(h)),
      switchToWindow: (h) => { try { SwitchToThisWindow(h, true); } catch { /* ignore */ } },
      postClose: (h) => Boolean(PostMessageW(h, 0x0010, 0, 0)),
      windowRect: (h) => {
        const buf = Buffer.alloc(16);
        if (!GetWindowRect(h, buf)) return null;
        const left = buf.readInt32LE(0); const top = buf.readInt32LE(4);
        const right = buf.readInt32LE(8); const bottom = buf.readInt32LE(12);
        return { x: left, y: top, width: right - left, height: bottom - top };
      },
      rootAt: (x, y) => {
        const win = hwnd(WindowFromPoint({ x: Math.round(x), y: Math.round(y) }));
        if (!win) return 0;
        return hwnd(GetAncestor(win, 2)) || win;
      },
      threadIdOf: (h) => {
        const buf = Buffer.alloc(4);
        return num(GetWindowThreadProcessId(h, buf));
      },
      currentThreadId: () => num(GetCurrentThreadId()),
      attachThreadInput: (a, b, on) => Boolean(AttachThreadInput(a, b, on)),
    };
  } catch {
    return null;
  }
}

function makeFgHelper(win32) {
  return {
    activateOwn: async (hwnd) => {
      if (!win32 || !hwnd) return { ok: false, method: 'win32-unavailable', fgDigest: null };
      const before = win32.fg();
      if (before === hwnd) return { ok: true, method: 'already-foreground', fgDigest: digestHandle(before), changedFromOther: false };
      try { win32.setForeground(hwnd); } catch { /* ignore */ }
      await sleep(260);
      if (win32.fg() === hwnd) return { ok: true, method: 'SetForegroundWindow', fgDigest: digestHandle(win32.fg()), changedFromOther: before !== hwnd };
      try { win32.bringToTop(hwnd); win32.setForeground(hwnd); await sleep(260); } catch { /* ignore */ }
      if (win32.fg() === hwnd) return { ok: true, method: 'BringWindowToTop+SetForegroundWindow', fgDigest: digestHandle(win32.fg()), changedFromOther: before !== hwnd };
      try {
        const fgHwnd = win32.fg();
        const fgThread = fgHwnd ? win32.threadIdOf(fgHwnd) : 0;
        const curThread = win32.currentThreadId();
        const attached = Boolean(fgThread && fgThread !== curThread && win32.attachThreadInput(curThread, fgThread, true));
        try {
          win32.bringToTop(hwnd);
          win32.setForeground(hwnd);
          win32.switchToWindow(hwnd);
          await sleep(400);
        } finally {
          if (attached) { try { win32.attachThreadInput(curThread, fgThread, false); } catch { /* ignore */ } }
        }
      } catch { /* ignore */ }
      const ok = win32.fg() === hwnd;
      return { ok, method: 'AttachThreadInput+BringWindowToTop+SwitchToThisWindow', fgDigest: digestHandle(win32.fg()), changedFromOther: before !== hwnd };
    },
  };
}

const PROVIDER_PROBE_SOURCE = `import path from 'node:path';
import { pathToFileURL } from 'node:url';
const input = JSON.parse(process.argv[2]);
const { createComputerChannelClient } = await import(pathToFileURL(path.join(input.repoRoot, 'packages/core/src/computer/channel-client.ts')).href);
const { WindowUiaObservationProvider } = await import(pathToFileURL(path.join(input.repoRoot, 'packages/core/src/computer/observation-provider.ts')).href);
const client = createComputerChannelClient({ infoPath: input.infoPath, timeoutMs: 25000 });
const provider = new WindowUiaObservationProvider({ channel: client, ttlMs: 10000 });
const results = [];
for (const item of input.calls) {
  try {
    const result = await provider.observe(item.query, item.options ?? undefined);
    results.push({ id: item.id, ok: true, result, registrySize: provider.registry.size });
  } catch (error) {
    results.push({ id: item.id, ok: false, error: String(error?.message ?? error).slice(0, 200), registrySize: provider.registry.size });
  }
}
process.stdout.write(JSON.stringify(results));
`;

function sanitizeProviderResult(item) {
  if (!item) return null;
  if (!item.ok) return { id: item.id, ok: false, error: item.error ?? 'unknown', registrySize: item.registrySize ?? null };
  const r = item.result;
  if (r.status === 'unique') {
    const t = r.target;
    return {
      id: item.id, ok: true, status: r.status, registrySize: item.registrySize ?? null,
      target: {
        targetIdDigest: digestText(t.targetId),
        observationGeneration: t.observationGeneration,
        kind: t.kind, verificationState: t.verificationState,
        actionable: t.actionable, confidence: t.confidence,
        targetRect: t.targetRect, approachAnchor: t.approachAnchor,
        providerIdentity: {
          provider: t.providerIdentity?.provider ?? null,
          windowHandleDigest: digestHandle(t.providerIdentity?.windowHandle),
          processIdDigest: digestPid(t.providerIdentity?.processId),
          uiaPathDigest: digestText(t.providerIdentity?.uiaPath),
        },
        observedAt: t.observedAt, expiresAt: t.expiresAt,
      },
      audit: r.audit,
    };
  }
  return {
    id: item.id, ok: true, status: r.status, reason: r.reason ?? null,
    registrySize: item.registrySize ?? null,
    candidateCount: Array.isArray(r.candidates) ? r.candidates.length : 0,
    candidates: (r.candidates ?? []).slice(0, 6).map((c) => ({
      detail: c.detail ?? null, foreground: c.foreground ?? null,
      confidence: c.confidence ?? null, rect: c.rect ?? null,
    })),
    audit: r.audit,
  };
}

async function runProviderCalls(rawDir, discovery, calls) {
  const probeFile = path.join(rawDir, 'provider-probe.mts');
  await writeFile(probeFile, PROVIDER_PROBE_SOURCE, 'utf8');
  const payload = JSON.stringify({ repoRoot: REPO_ROOT, infoPath: discovery.file, calls });
  return await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [TSX_CLI, probeFile, payload], {
      cwd: REPO_ROOT, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { killTree(child.pid); } catch { /* ignore */ }
      reject(new Error('provider probe timeout'));
    }, 45_000);
    child.stdout.on('data', (chunk) => { stdout += String(chunk); });
    child.stderr.on('data', (chunk) => { if (stderr.length < 2000) stderr += String(chunk); });
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`provider probe exit=${code} stderr=${sanitizeError(stderr)}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout.trim()).map(sanitizeProviderResult));
      } catch (error) {
        reject(new Error(`provider probe 输出无法解析：${sanitizeError(error)}`));
      }
    });
  });
}

function summarizeElement(el) {
  if (!el) return null;
  return {
    name: el.name ?? null,
    controlType: el.controlType ?? null,
    automationIdDigest: digestText(el.automationId),
    runtimeIdDigest: digestText(el.runtimeId),
    processIdDigest: digestPid(el.processId),
    windowHandleDigest: digestHandle(el.windowHandle),
    rect: el.rect ?? null,
    spatialRect: el.spatialRect ?? null,
    interactable: el.interactable === true,
    isOffscreen: el.isOffscreen ?? null,
    virtualized: el.virtualized ?? null,
    occlusion: el.occlusion ?? null,
  };
}

function parseArgs(argv) {
  return parseCliArgs(argv, { out: DEFAULT_OUT, rawDir: DEFAULT_RAW_DIR });
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const rawDir = path.resolve(options.rawDir);
  const dataRoot = path.join(rawDir, 'data');
  const userDataDir = path.join(rawDir, 'user-data');
  const outPath = path.resolve(options.out);
  mkdirSync(rawDir, { recursive: true });
  const ports = [DEV_PORT, DEBUG_PORT];
  const startedAt = new Date().toISOString();
  const checks = [];
  const routeLog = [];
  const notes = [];
  const findings = [];
  const observations = {};
  const fixtureStates = [];
  let resourceState = null;
  let discovery = null;
  let win32 = null;
  let displays = [];
  let geometryVersion = null;
  let fixtureMain = null;
  let mainInfo = null;
  let fixtureBlocker = null;
  let blockerInfo = null;
  let fixtureCustom = null;
  let customInfo = null;
  let fixtureVirtual = null;
  let virtualInfo = null;
  const fgHelper = { activateOwn: async () => ({ ok: false, method: 'win32-unavailable', fgDigest: null }) };
  const record = (id, status, details, error = null) => {
    const entry = { id, status, details: details ?? null, ...(error ? { error } : {}) };
    checks.push(entry);
    console.log(`[v79-t2-edge] ${id}: ${status}${error ? ` err=${error}` : ''}`);
    return entry;
  };
  const step = async (id, fn) => {
    try {
      const out = await fn();
      if (out && typeof out === 'object' && out.status) return record(id, out.status, out.details ?? null, out.error ?? null);
      return record(id, out === false ? 'FAIL' : 'PASS', out && out.details ? out.details : null);
    } catch (error) {
      return record(id, 'FAIL', null, sanitizeError(error));
    }
  };

  try {
    await requirePortsFree(ports);
    prepareIsolatedData(dataRoot);
    const tempElectronDir = path.join(rawDir, 'electron-dist');
    const tempElectronExe = path.join(tempElectronDir, 'electron.exe');
    if (existsSync(tempElectronDir)) rmSync(tempElectronDir, { recursive: true, force: true });
    mkdirSync(tempElectronDir, { recursive: true });
    cpSync(path.dirname(ELECTRON_EXE), tempElectronDir, { recursive: true });
    const next = await startNextDev({ port: DEV_PORT, dataRoot, rawDir, label: 'v79-t2-edge' });
    resourceState = { next };
    const devUrl = `http://127.0.0.1:${DEV_PORT}`;
    const electron = await launchElectronDirect({
      dataRoot, userDataDir, rawDir, devUrl, debugPort: DEBUG_PORT, electronExe: tempElectronExe,
    });
    resourceState.electron = electron;
    discovery = await waitForDiscovery(dataRoot, 90_000);
    const callChannel = async (route, body = {}) => {
      routeLog.push({ at: new Date().toISOString(), route, forbidden: FORBIDDEN_ROUTES.has(route), allowed: READ_ONLY_ROUTES.has(route) });
      try {
        return await channelPost(discovery, route, body);
      } catch (error) {
        return { status: 0, json: null, error: sanitizeError(error) };
      }
    };
    const displaysRes = await callChannel('/displays/list', {});
    const geometry = displaysRes.json ?? {};
    displays = Array.isArray(geometry.displays) ? geometry.displays : [];
    const primary = displays.find((d) => d.isPrimary) ?? displays[0] ?? null;
    if (!primary) throw new Error('缺少显示器几何信息');
    const displayIds = new Set(displays.map((d) => d.displayId));
    geometryVersion = geometry.geometryVersion;
    win32 = await loadWin32();
    Object.assign(fgHelper, makeFgHelper(win32));
    const baseX = Math.round(primary.boundsPhysical.x + primary.boundsPhysical.width * 0.16);
    const baseY = Math.round(primary.boundsPhysical.y + primary.boundsPhysical.height * 0.14);
    const ctxBase = { displayIds, geometryVersion };

    const uiaCall = async (handle, maxNodes = 200) => {
      const res = await callChannel('/uia/list', { windowHandle: String(handle), maxNodes });
      const json = res.json ?? {};
      const rawElements = Array.isArray(json.elements) ? json.elements : (json.elements ? [json.elements] : []);
      return {
        httpStatus: res.status,
        ok: res.status === 200 && json.ok !== false,
        error: res.status === 200 ? null : String(json.error ?? res.error ?? '').slice(0, 120),
        payload: json.ok === false ? { errorCode: json.errorCode ?? null } : json,
        totalNodes: typeof json.totalNodes === 'number' ? json.totalNodes : null,
        customDrawn: json.customDrawn === true,
        offscreenNodes: typeof json.offscreenNodes === 'number' ? json.offscreenNodes : null,
        virtualizedNodes: typeof json.virtualizedNodes === 'number' ? json.virtualizedNodes : null,
        elements: rawElements,
        summaries: rawElements.map(summarizeElement),
      };
    };
    const elementSpatialValid = (el) => Boolean(el?.spatialRect && el.spatialRect.space === 'physicalGlobal' &&
      displayIds.has(el.spatialRect.displayId) && el.spatialRect.geometryVersion === geometryVersion &&
      rectValid(el.spatialRect) && rectValid(el.rect));

    // 启动主 fixture
    const mainReady = path.join(rawDir, 'fixture-main.ready');
    fixtureMain = launchFixture({ mode: 'main', title: MAIN_TITLE, x: baseX, y: baseY, readyFile: mainReady, rawDir, label: 'fixture-main' });
    mainInfo = await waitFixtureReady(fixtureMain);
    const mainWin = await waitListed(callChannel, mainInfo.handle);
    if (!mainWin) throw new Error('fixture 主窗口未出现在 /windows/list');
    if (win32) {
      win32.setPos(mainInfo.hwnd, win32.HWND_TOP, baseX, baseY, 0, 0, win32.SWP_NOSIZE | win32.SWP_NOZORDER | win32.SWP_NOACTIVATE);
      await sleep(320);
    }
    let baselineUia = null;
    let baselineButton = null;

    await step('fixture-main-visible-baseline', async () => {
      const activation = await fgHelper.activateOwn(mainInfo.hwnd);
      await sleep(260);
      baselineUia = await uiaCall(mainInfo.handle);
      baselineButton = baselineUia.elements.find((e) => e.name === 'Primary Action' && e.controlType === 'Button') ?? null;
      const windowRes = await callChannel('/windows/list', {});
      const win = windowRes.json?.windows?.find?.((w) => String(w.handle) === String(mainInfo.handle)) ?? null;
      const provider = (await runProviderCalls(rawDir, discovery, [{
        id: 'main-visible-primary',
        query: { kind: 'uia-element', targetId: 'edge-main-visible', windowHandle: mainInfo.handle, name: 'Primary Action', controlType: 'Button' },
      }]))[0];
      observations.baseline = {
        activation, windowListIsForeground: win?.isForeground ?? null,
        uia: { httpStatus: baselineUia.httpStatus, totalNodes: baselineUia.totalNodes, elementCount: baselineUia.elements.length,
          customDrawn: baselineUia.customDrawn, offscreenNodes: baselineUia.offscreenNodes, virtualizedNodes: baselineUia.virtualizedNodes,
          primaryButton: summarizeElement(baselineButton) },
        provider,
      };
      const buttonOk = Boolean(baselineButton && baselineButton.occlusion === 'visible' &&
        elementSpatialValid(baselineButton) && baselineUia.customDrawn === false);
      const foreground = win?.isForeground === true;
      // 可见元素：前台且 occlusion=visible 才 verified/0.8；宿主前台锁导致无法置前时允许 unverified/0.5（如实记录）。
      const providerOk = Boolean(provider?.status === 'unique' && provider.target?.actionable === false &&
        (foreground
          ? provider.target?.verificationState === 'verified' && provider.target?.confidence === 0.8
          : provider.target?.verificationState === 'unverified' && provider.target?.confidence === 0.5));
      const pass = baselineUia.ok && buttonOk && providerOk;
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          activation,
          windowListIsForeground: win?.isForeground ?? null,
          buttonOk,
          providerOk,
          foregroundVerifiedExpected: foreground,
          primaryOcclusion: baselineButton?.occlusion ?? null,
          providerVerification: provider?.target?.verificationState ?? null,
          providerConfidence: provider?.target?.confidence ?? null,
          uia: observations.baseline.uia,
          provider,
        },
      };
    });

    // 启动自有 blocker 用于元素级遮挡（不激活/不操作用户应用）
    const blockerReady = path.join(rawDir, 'fixture-blocker.ready');
    fixtureBlocker = launchFixture({ mode: 'blocker', title: BLOCKER_TITLE, x: baseX - 80, y: baseY - 60, readyFile: blockerReady, rawDir, label: 'fixture-blocker' });
    blockerInfo = await waitFixtureReady(fixtureBlocker);
    await waitListed(callChannel, blockerInfo.handle);
    await sleep(300);

    await step('element-occlusion-full-covered', async () => {
      if (!win32 || !baselineButton) return { status: 'UNCOVERED', details: { reason: '缺少 Win32 或基线按钮矩形' } };
      const mainRect = win32.windowRect(mainInfo.hwnd) ?? mainWin.rect ?? null;
      if (!mainRect) return { status: 'UNCOVERED', details: { reason: '无法读取主窗 rect' } };
      const px = Math.round(mainRect.x - 40); const py = Math.round(mainRect.y - 40);
      const pw = Math.round(mainRect.width + 80); const ph = Math.round(mainRect.height + 80);
      win32.setPos(blockerInfo.hwnd, win32.HWND_TOPMOST, px, py, pw, ph, win32.SWP_SHOWWINDOW | win32.SWP_NOACTIVATE);
      await sleep(320);
      const activation = await fgHelper.activateOwn(mainInfo.hwnd);
      await sleep(220);
      win32.setPos(blockerInfo.hwnd, win32.HWND_TOPMOST, px, py, pw, ph,
        win32.SWP_NOMOVE | win32.SWP_NOSIZE | win32.SWP_NOACTIVATE);
      await sleep(300);
      const btnRect = baselineButton.rect;
      const center = { x: btnRect.x + btnRect.width / 2, y: btnRect.y + btnRect.height / 2 };
      const coveredRoot = win32.rootAt(center.x, center.y);
      const coveredByBlocker = coveredRoot === blockerInfo.hwnd;
      const windowRes = await callChannel('/windows/list', {});
      const win = windowRes.json?.windows?.find?.((w) => String(w.handle) === String(mainInfo.handle)) ?? null;
      const uia = await uiaCall(mainInfo.handle);
      const button = uia.elements.find((e) => e.name === 'Primary Action' && e.controlType === 'Button') ?? null;
      const provider = (await runProviderCalls(rawDir, discovery, [{
        id: 'main-occluded-primary',
        query: { kind: 'uia-element', targetId: 'edge-main-occluded', windowHandle: mainInfo.handle, name: 'Primary Action', controlType: 'Button' },
      }]))[0];
      const occlusion = button?.occlusion ?? null;
      const occlusionOk = occlusion === 'occluded' || occlusion === 'partial';
      const providerOk = Boolean(provider?.status === 'unique' && provider.target?.actionable === false &&
        provider.target?.verificationState === 'unverified' && provider.target?.confidence === 0.5 &&
        provider.target?.approachAnchor === null);
      const pass = uia.ok && coveredByBlocker && Boolean(button && elementSpatialValid(button)) && occlusionOk && providerOk;
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          blockerPlacement: { x: px, y: py, width: pw, height: ph },
          activation, windowListIsForeground: win?.isForeground ?? null,
          coveredByBlocker, primaryPoint: center, coveredRootDigest: digestHandle(coveredRoot),
          rawElementOcclusion: occlusion,
          provider,
          checks: { coveredByBlocker, occlusionOk, providerOk, windowListIsForeground: win?.isForeground ?? null },
        },
      };
    });

    await step('element-occlusion-partial-covered', async () => {
      if (!win32 || !baselineButton) return { status: 'UNCOVERED', details: { reason: '缺少 Win32 或基线按钮矩形' } };
      const b = baselineButton.rect;
      // 仅遮挡按钮右侧约 30%：中心与左侧角点仍命中主窗，右侧角点命中 blocker。
      const px = Math.round(b.x + b.width * 0.7);
      const py = Math.round(b.y - 6);
      const pw = Math.max(80, Math.round(b.width * 0.6));
      const ph = Math.round(b.height + 12);
      win32.setPos(blockerInfo.hwnd, win32.HWND_TOPMOST, px, py, pw, ph, win32.SWP_SHOWWINDOW | win32.SWP_NOACTIVATE);
      await sleep(320);
      const activation = await fgHelper.activateOwn(mainInfo.hwnd);
      await sleep(200);
      win32.setPos(blockerInfo.hwnd, win32.HWND_TOPMOST, px, py, pw, ph,
        win32.SWP_NOMOVE | win32.SWP_NOSIZE | win32.SWP_NOACTIVATE);
      await sleep(260);
      const uia = await uiaCall(mainInfo.handle);
      const button = uia.elements.find((e) => e.name === 'Primary Action' && e.controlType === 'Button') ?? null;
      const provider = (await runProviderCalls(rawDir, discovery, [{
        id: 'main-partial-occluded-primary',
        query: { kind: 'uia-element', targetId: 'edge-main-partial', windowHandle: mainInfo.handle, name: 'Primary Action', controlType: 'Button' },
      }]))[0];
      const occlusion = button?.occlusion ?? null;
      const occlusionOk = occlusion === 'partial' || occlusion === 'occluded';
      const leftPoint = { x: b.x + 2, y: b.y + 2 };
      const rightPoint = { x: b.x + b.width - 3, y: b.y + 2 };
      const centerPoint = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      const partialGeometry = {
        leftHitsMain: win32.rootAt(leftPoint.x, leftPoint.y) === mainInfo.hwnd,
        rightHitsBlocker: win32.rootAt(rightPoint.x, rightPoint.y) === blockerInfo.hwnd,
        centerHitsMain: win32.rootAt(centerPoint.x, centerPoint.y) === mainInfo.hwnd,
      };
      const providerOk = Boolean(provider?.status === 'unique' && provider.target?.actionable === false &&
        provider.target?.verificationState === 'unverified' && provider.target?.confidence === 0.5);
      const pass = uia.ok && Boolean(button) && occlusionOk && providerOk &&
        partialGeometry.leftHitsMain && partialGeometry.rightHitsBlocker;
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          blockerPlacement: { x: px, y: py, width: pw, height: ph },
          activation, rawElementOcclusion: occlusion, partialGeometry,
          provider, checks: { occlusionOk, providerOk, partialGeometryOk: partialGeometry.leftHitsMain && partialGeometry.rightHitsBlocker },
        },
      };
    });

    // 关闭 blocker，恢复主窗非 topmost
    fixtureStates.push(await closeFixture(fixtureBlocker, blockerInfo, win32));
    fixtureBlocker = null; blockerInfo = null;
    if (win32) {
      win32.setPos(mainInfo.hwnd, win32.HWND_NOTOPMOST, 0, 0, 0, 0, win32.SWP_NOMOVE | win32.SWP_NOSIZE | win32.SWP_NOACTIVATE);
      await sleep(200);
    }

    // 自绘 UI：WPF Canvas/DrawingVisual 暴露 0 个 UIA 语义子节点
    await step('custom-drawn-fixture-unavailable', async () => {
      const ready = path.join(rawDir, 'fixture-custom.ready');
      fixtureCustom = launchFixture({ mode: 'custom', title: CUSTOM_TITLE, x: baseX + 20, y: baseY + 280, readyFile: ready, rawDir, label: 'fixture-custom' });
      customInfo = await waitFixtureReady(fixtureCustom);
      const listed = await waitListed(callChannel, customInfo.handle);
      await sleep(450);
      const uia = await uiaCall(customInfo.handle);
      const provider = (await runProviderCalls(rawDir, discovery, [{
        id: 'custom-drawn-query',
        query: { kind: 'uia-element', targetId: 'edge-custom-drawn', windowHandle: customInfo.handle, name: 'Custom Drawn Surface' },
      }]))[0];
      observations.custom = {
        listed: Boolean(listed), totalNodes: uia.totalNodes, elementCount: uia.elements.length,
        customDrawn: uia.customDrawn, provider,
        raw: { ok: uia.ok, httpStatus: uia.httpStatus, summaries: uia.summaries },
      };
      const pass = uia.ok && uia.customDrawn === true && uia.totalNodes === 0 && uia.elements.length === 0 &&
        provider?.status === 'unavailable' && provider?.reason === 'custom-drawn' && provider?.registrySize === 0;
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          listed: Boolean(listed), totalNodes: uia.totalNodes, elementCount: uia.elements.length,
          customDrawn: uia.customDrawn, offscreenNodes: uia.offscreenNodes, virtualizedNodes: uia.virtualizedNodes,
          provider,
          checks: { customDrawn: uia.customDrawn, emptyTree: uia.totalNodes === 0 && uia.elements.length === 0,
            providerReason: provider?.reason === 'custom-drawn' },
        },
      };
    });

    // 虚拟化：ListBox VirtualizingStackPanel 仅实现可见 000..010，List 支持 ItemContainerPattern
    await step('virtualized-fixture-visible-and-unrealized', async () => {
      const ready = path.join(rawDir, 'fixture-virtual.ready');
      fixtureVirtual = launchFixture({ mode: 'virtualized', title: VIRTUAL_TITLE, x: baseX + 320, y: baseY + 280, readyFile: ready, rawDir, label: 'fixture-virtual' });
      virtualInfo = await waitFixtureReady(fixtureVirtual);
      const listed = await waitListed(callChannel, virtualInfo.handle);
      await sleep(700);
      const uia = await uiaCall(virtualInfo.handle);
      const listEl = uia.elements.find((e) => e.controlType === 'List' && e.virtualized === true) ?? null;
      const realizedNames = new Set(uia.elements.map((e) => e.name));
      const realizedZero = realizedNames.has('Fixture Virtual Item 000');
      const realizedOne = realizedNames.has('Fixture Virtual Item 001');
      const unrealized150Absent = !realizedNames.has('Fixture Virtual Item 150');
      const provider = await runProviderCalls(rawDir, discovery, [
        { id: 'virt-visible-000', query: { kind: 'uia-element', targetId: 'edge-virt-visible', windowHandle: virtualInfo.handle, name: 'Fixture Virtual Item 000', controlType: 'ListItem' } },
        { id: 'virt-unrealized-150', query: { kind: 'uia-element', targetId: 'edge-virt-unrealized', windowHandle: virtualInfo.handle, name: 'Fixture Virtual Item 150', controlType: 'ListItem' } },
        { id: 'virt-offscreen-010', query: { kind: 'uia-element', targetId: 'edge-virt-offscreen', windowHandle: virtualInfo.handle, name: 'Fixture Virtual Item 010', controlType: 'ListItem' } },
        { id: 'virt-ambiguous-name', query: { kind: 'uia-element', targetId: 'edge-virt-ambiguous', windowHandle: virtualInfo.handle, name: 'Fixture Virtual Item 000' } },
      ]);
      const visible = provider.find((r) => r.id === 'virt-visible-000') ?? null;
      const unrealized = provider.find((r) => r.id === 'virt-unrealized-150') ?? null;
      const offscreen = provider.find((r) => r.id === 'virt-offscreen-010') ?? null;
      const ambiguous = provider.find((r) => r.id === 'virt-ambiguous-name') ?? null;
      observations.virtualized = {
        listed: Boolean(listed), totalNodes: uia.totalNodes, elementCount: uia.elements.length,
        customDrawn: uia.customDrawn, offscreenNodes: uia.offscreenNodes, virtualizedNodes: uia.virtualizedNodes,
        listElement: summarizeElement(listEl),
        realizedSample: uia.summaries.filter((e) => String(e.name || '').startsWith('Fixture Virtual Item')).slice(0, 6),
        provider,
      };
      const visibleOk = Boolean(visible?.status === 'unique' && visible.target?.actionable === false &&
        visible.target?.targetRect && ['verified', 'unverified'].includes(visible.target?.verificationState) &&
        ((visible.target?.verificationState === 'verified' && visible.target?.confidence === 0.8) ||
          (visible.target?.verificationState === 'unverified' && visible.target?.confidence === 0.5)));
      const unrealizedOk = Boolean(unrealized?.status === 'unavailable' && unrealized?.reason === 'virtualized' &&
        unrealized?.registrySize === visible?.registrySize && unrealized?.candidateCount === 0);
      const offscreenOk = Boolean(offscreen?.status === 'unavailable' &&
        (offscreen?.reason === 'virtualized' || offscreen?.reason === 'offscreen') &&
        offscreen?.registrySize === visible?.registrySize && offscreen?.candidateCount === 0);
      const ambiguousOk = Boolean(ambiguous?.status === 'needs_confirmation' && ambiguous?.reason === 'ambiguous-name' &&
        ambiguous?.candidateCount >= 2);
      const pass = uia.ok && Boolean(listEl) && (uia.virtualizedNodes ?? 0) >= 1 && (uia.offscreenNodes ?? 0) >= 1 &&
        realizedZero && realizedOne && unrealized150Absent && visibleOk && unrealizedOk && offscreenOk && ambiguousOk;
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          listed: Boolean(listed), totalNodes: uia.totalNodes, elementCount: uia.elements.length,
          customDrawn: uia.customDrawn, offscreenNodes: uia.offscreenNodes, virtualizedNodes: uia.virtualizedNodes,
          listElementVirtualized: listEl?.virtualized ?? null,
          realizedZero, realizedOne, unrealized150Absent,
          provider,
          checks: { visibleOk, unrealizedOk, offscreenOk, ambiguousOk },
        },
      };
    });

    // 真实高完整性/权限不足窗口需要 UAC 提升；遵守边界不触发 UAC
    await step('permission-denied-real-elevated', async () => ({
      status: 'UNCOVERED',
      details: {
        reason: '真实权限不足场景需创建高完整性/管理员窗口（UAC 提升），遵守边界未触发 UAC、未操作用户应用；/uia/list 权限拒绝结构化错误（uia_permission_denied → HTTP 403 → permission-denied）由桌面桥/通道客户端/core provider 单元测试覆盖。',
        unitCoverage: [
          'apps/desktop/src/main/computer/uia-windows.test.ts：permission_denied → UiaBridgeError(uia_permission_denied,403)',
          'packages/core/src/computer/channel-client.test.ts：HTTP 403 {"error":"uia_permission_denied"} → ChannelUnavailableError(code/status)',
          'packages/core/src/computer/observation-provider-uia-edge.test.ts：provider 返回 unavailable/permission-denied 且零目标/零注册',
        ],
      },
    }));

    await step('uia-error-channel-no-fabricated-rect', async () => {
      const res = await callChannel('/uia/list', { windowHandle: '1', maxNodes: 10 });
      const body = res.json ?? {};
      const errorCode = typeof body.error === 'string' ? body.error : null;
      const noElements = !Array.isArray(body.elements) || body.elements.length === 0;
      const mapped = errorCode === 'uia_window_not_available' || errorCode === 'uia_unavailable';
      const pass = (res.status === 404 || res.status === 503 || res.status === 200) &&
        (res.status === 200 ? noElements : mapped && noElements);
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          httpStatus: res.status,
          errorCode,
          errorJsonErrorCode: body.errorCode ?? null,
          hasElements: Array.isArray(body.elements) && body.elements.length > 0,
          note: '对无效 HWND 调用真实 /uia/list：产品脚本结构化错误经控制通道映射 HTTP，不返回伪造元素/矩形；权限分支另由单元测试覆盖。',
        },
      };
    });

    await step('readonly-route-and-win32-boundary', async () => {
      const forbidden = routeLog.filter((r) => r.forbidden);
      const unknown = routeLog.filter((r) => !r.allowed && !r.forbidden);
      const counts = {};
      for (const r of routeLog) counts[r.route] = (counts[r.route] ?? 0) + 1;
      const pass = forbidden.length === 0 && unknown.length === 0;
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          totalCalls: routeLog.length,
          counts,
          forbiddenCalls: forbidden.map((r) => r.route),
          unknownCalls: unknown.map((r) => r.route),
          harnessOwnActions: [
            'Win32 SetWindowPos/WindowFromPoint/GetAncestor 仅用于自有 fixture/blocker 位置与只读命中测试',
            'Win32 SetForegroundWindow/BringWindowToTop/AttachThreadInput/SwitchToThisWindow 仅激活自有 fixture（失败时如实记录，不操作用户应用）',
            '未调用 /windows/focus、/input/*、/app/launch、/browser/*、/screen/snapshot 或 /pet/*',
          ],
        },
      };
    });
  } catch (error) {
    record('edge-matrix-run', 'FAIL', null, sanitizeError(error));
  } finally {
    const cleanupFixtureResults = [];
    if (fixtureBlocker) cleanupFixtureResults.push(await closeFixture(fixtureBlocker, blockerInfo, null));
    if (fixtureMain) cleanupFixtureResults.push(await closeFixture(fixtureMain, mainInfo, null));
    if (fixtureCustom) cleanupFixtureResults.push(await closeFixture(fixtureCustom, customInfo, null));
    if (fixtureVirtual) cleanupFixtureResults.push(await closeFixture(fixtureVirtual, virtualInfo, null));
    fixtureStates.push(...cleanupFixtureResults);
    const cleanup = resourceState ? await cleanupRuntime({
      electron: resourceState.electron,
      next: resourceState.next,
      fixtureServer: null,
      ports,
      electronPid: resourceState.electron?.pid ?? null,
    }) : { steps: {}, portStates: Object.fromEntries(ports.map((p) => [String(p), 'unknown'])), electronProcessAlive: null, allPortsFree: false };
    const fixtureProcessAlive = fixtureStates.some((f) => f.aliveAfter === true);
    cleanup.steps.fixtureClose = fixtureStates.map((f) => `${f.mode}:${f.aliveAfter ? 'alive' : 'closed'}`).join(',');
    cleanup.fixtureCleanup = fixtureStates;
    cleanup.fixtureProcessAlive = fixtureProcessAlive;
    const failures = checks.filter((c) => c.status === 'FAIL');
    const uncovered = checks.filter((c) => c.status === 'UNCOVERED');
    const cleanupOk = cleanup.allPortsFree === true && cleanup.electronProcessAlive === false && fixtureProcessAlive === false;
    const evidence = {
      schema: '7.9-task2-uia-edge-evidence-v1',
      task: 'v7.9 Task 2 remaining edge cases (custom-drawn / virtualized / permission / element occlusion)',
      capturedAt: new Date().toISOString(),
      startedAt,
      script: 'scripts/avatar/v79-task2-uia-edge-matrix.mjs',
      fixtureScript: 'scripts/avatar/v79-task2-uia-fixture.ps1',
      runCommand: 'node scripts/avatar/v79-task2-uia-edge-matrix.mjs',
      passed: failures.length === 0,
      status: failures.length > 0 ? 'failed' : (uncovered.length ? 'passed-with-uncovered' : 'passed'),
      summary: { total: checks.length, passed: checks.filter((c) => c.status === 'PASS').length, failed: failures.length, uncovered: uncovered.length, blocked: 0 },
      environment: {
        os: os.platform(), osRelease: os.release(), node: process.version,
        fixtureKind: 'powershell-wpf-standard-controls + custom-canvas + virtualized-listbox',
        fixtureScript: 'scripts/avatar/v79-task2-uia-fixture.ps1',
        mainFixturePidDigest: digestPid(mainInfo?.pid),
        blockerFixturePidDigest: digestPid(blockerInfo?.pid),
        customFixturePidDigest: digestPid(customInfo?.pid),
        virtualFixturePidDigest: digestPid(virtualInfo?.pid),
        win32ProbeAvailable: Boolean(win32?.fg),
        displayCount: displays.length,
        geometryVersion,
        repoHeadAtStart: '63f583944',
        rawDirLabel: 'D:/caches/temp/wbfm-v79-task2-edge',
        dataRootLabel: 'D:/caches/temp/wbfm-v79-task2-edge/data',
      },
      ports: { nextDev: DEV_PORT, electronDebug: DEBUG_PORT },
      matrix: checks,
      failures,
      uncovered,
      blockers: [],
      findings,
      observations,
      cleanup,
      notes: [
        '只调用只读控制通道路由：/displays/list、/windows/list、/uia/list；未调用 /windows/focus、/input/*、/app/launch、/browser/*、/screen/snapshot 或 /pet/*。',
        '自绘 UI fixture 为 WPF Canvas + Shapes（无 UIA 语义子节点，ControlView/RawView descendants=0）；产品 /uia/list 返回 totalNodes=0/customDrawn=true，core provider 返回 unavailable/custom-drawn（不生成目标/矩形）。',
        '虚拟化 fixture 为 WPF ListBox + VirtualizingStackPanel（200 项，仅实现可见 000..010）；产品 /uia/list 对 List 检测 ItemContainerPattern/VirtualizedItemPattern 并标记 virtualized/virtualizedNodes，离屏节点计入 offscreenNodes 且不输出伪造矩形；未实现项 150 与隐藏项 010 返回 unavailable/virtualized，可见项 000 返回 unique/actionable=false，同名 ListItem/Text 仍需确认。',
        '元素级遮挡由产品 /uia/list 对每个可见元素矩形采样 5 点（中心 + 四角内缩 2px）调用只读 WindowFromPoint/GetAncestor 对比根 HWND 得出 visible/partial/occluded/unknown；全遮挡(blocker 覆盖整窗)与部分遮挡(仅覆盖按钮右侧约 30%)分别实测，provider 均降 unverified/confidence=0.5/actionable=false，rect 仅供显示。',
        '权限不足真实高完整性窗口需 UAC 提升，遵守边界未触发 UAC，矩阵记 UNCOVERED；桌面 PowerShell 权限拒绝→UiaBridgeError(uia_permission_denied/403)→通道客户端结构化 code→core provider unavailable/permission-denied 的映射由单元测试覆盖。',
        'core provider 复核通过 tsx 加载产品 WindowUiaObservationProvider 并连接同一隔离控制通道；证据仅保留摘要/摘要哈希，不含原始 HWND/PID/token/本地用户路径。',
      ],
    };
    // 脱敏扫描（写入前）
    const rawJson = JSON.stringify(evidence);
    const tokenAbsent = !discovery?.token || !rawJson.includes(discovery.token);
    const rawHandleAbsent = [mainInfo, blockerInfo, customInfo, virtualInfo].every((info) =>
      !info?.handle || !new RegExp(`(?<!\\d)${String(info.handle)}(?!\\d)`).test(rawJson));
    const rawPidAbsent = [mainInfo, blockerInfo, customInfo, virtualInfo].every((info) =>
      !info?.pid || !new RegExp(`(?<!\\d)${String(info.pid)}(?!\\d)`).test(rawJson));
    const localUserPathAbsent = !(/[A-Za-z]:\\\\Users\\\\/i.test(rawJson) || /[A-Za-z]:\\Users\\/i.test(rawJson));
    const redactionPass = tokenAbsent && rawHandleAbsent && rawPidAbsent && localUserPathAbsent;
    record('evidence-cleanup-and-redaction', cleanupOk && redactionPass ? 'PASS' : 'FAIL', {
      allPortsFree: cleanup.allPortsFree,
      portStates: cleanup.portStates,
      electronProcessAlive: cleanup.electronProcessAlive,
      fixtureProcessAlive,
      fixtureCleanup: fixtureStates,
      cleanupSteps: cleanup.steps,
      redaction: { tokenAbsent, rawHandleAbsent, rawPidAbsent, localUserPathAbsent, redactionPass },
    });
    evidence.matrix = checks;
    const finalFailures = checks.filter((c) => c.status === 'FAIL');
    const finalUncovered = checks.filter((c) => c.status === 'UNCOVERED');
    evidence.failures = finalFailures;
    evidence.uncovered = finalUncovered;
    evidence.passed = finalFailures.length === 0;
    evidence.status = finalFailures.length > 0 ? 'failed' : (finalUncovered.length ? 'passed-with-uncovered' : 'passed');
    evidence.summary = {
      total: checks.length,
      passed: checks.filter((c) => c.status === 'PASS').length,
      failed: finalFailures.length,
      uncovered: finalUncovered.length,
      blocked: 0,
    };
    await mkdir(path.dirname(outPath), { recursive: true });
    await writeFile(outPath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
    console.log(`[v79-t2-edge] summary: ${JSON.stringify(evidence.summary)}`);
    if (finalFailures.length > 0) process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[v79-t2-edge] fatal: ${sanitizeError(error)}`);
    process.exitCode = 1;
  });
}
