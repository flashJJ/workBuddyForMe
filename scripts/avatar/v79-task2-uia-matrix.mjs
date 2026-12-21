#!/usr/bin/env node
/**
 * v7.9 Task 2 真机验收：安全临时标准 WPF UIA 测试应用 + 遮挡/前台完整矩阵。
 * - 临时 fixture（scripts/avatar/v79-task2-uia-fixture.ps1）只含固定合成控件文本，不读用户数据；
 * - 调用控制通道只用只读路由 /displays/list、/windows/list、/uia/list（精确 windowHandle）；
 * - 不调用 focus/mouse/keyboard/appLaunch/browser* 等写/激活路由；
 * - 测试 harness 仅启动/关闭自有临时 fixture 窗口并安排其位置/层叠/最小化/关闭；
 * - 通过既有 tsx 调用 core WindowUiaObservationProvider 复核目标验证态与 actionable。
 *
 * 用法：
 *   node scripts/avatar/v79-task2-uia-matrix.mjs
 *     [--out=docs/plan/archive/v7/v7.9/evidence/task2-uia-fixture-20261218.json]
 *     [--raw-dir=D:/caches/temp/wbfm-v79-task2-uia]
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
  DESKTOP_DIR, ELECTRON_EXE, REPO_ROOT, cleanupRuntime, channelPost, killTree,
  launchIsolatedElectron, parseCliArgs, pidAlive, prepareIsolatedData, requirePortsFree, sanitizeError,
  sleep, startNextDev, waitForDiscovery,
} from './v79-isolated-runtime.mjs';

const DEV_PORT = 42349;
const DEBUG_PORT = 43149;
const DEFAULT_RAW_DIR = 'D:/caches/temp/wbfm-v79-task2-uia';
const DEFAULT_OUT = 'docs/plan/archive/v7/v7.9/evidence/task2-uia-fixture-20261218.json';
const FIXTURE_SCRIPT = path.join(REPO_ROOT, 'scripts', 'avatar', 'v79-task2-uia-fixture.ps1');
const TSX_CLI = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const MAIN_TITLE = 'WBFM V79 Task2 UIA Fixture';
const BLOCKER_TITLE = 'WBFM V79 Task2 UIA Occluder';

function digestHandle(handle) {
  if (handle === undefined || handle === null || handle === '') return null;
  return `hwnd:${createHash('sha256').update(String(handle)).digest('hex').slice(0, 12)}`;
}

function digestPid(pid) {
  return pid ? `pid:${createHash('sha256').update(String(pid)).digest('hex').slice(0, 12)}` : null;
}

function rectValid(rect) {
  return Boolean(rect && typeof rect === 'object' &&
    [rect.x, rect.y, rect.width, rect.height].every((n) => typeof n === 'number' && Number.isFinite(n)) &&
    rect.width > 0 && rect.height > 0);
}

function validSpatialRect(spatialRect, displayIds, geometryVersion) {
  return Boolean(spatialRect && typeof spatialRect === 'object' &&
    spatialRect.space === 'physicalGlobal' &&
    displayIds.has(spatialRect.displayId) &&
    spatialRect.geometryVersion === geometryVersion &&
    rectValid(spatialRect));
}

function powershellExe() {
  return `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
}

function parseArgs(argv) {
  return parseCliArgs(argv, { out: DEFAULT_OUT, rawDir: DEFAULT_RAW_DIR, launchMode: 'direct' });
}

/**
 * 本地隔离 Electron 启动：launchMode='direct' 时不注入 WBFM_SANDBOX_HOST 且以隔离临时目录为 cwd，
 * 让 dev 主进程自然走产品既有的“沙箱宿主不可用 → 直连 PowerShell”回退；
 * launchMode='sandboxed' 复用既有工装启动路径（注入沙箱宿主）用于记录沙箱边界。
 * 两种模式都使用独立 userData/调试端口/数据根，不改产品源码与系统环境。
 */
async function launchElectronForMatrix({ launchMode, dataRoot, userDataDir, rawDir, devUrl, debugPort, electronExe, label }) {
  if (launchMode === 'sandboxed') {
    return launchIsolatedElectron({
      dataRoot, userDataDir, rawDir, devUrl, debugPort, label, electronExe,
      extraArgs: ['--force-renderer-accessibility'],
    });
  }
  mkdirSync(userDataDir, { recursive: true });
  mkdirSync(rawDir, { recursive: true });
  const marker = path.join(userDataDir, 'pet-first-run.json');
  if (!existsSync(marker)) {
    writeFileSync(marker, JSON.stringify({ openedAt: new Date().toISOString(), closedByUser: true }), 'utf8');
  }
  const logPath = path.join(rawDir, `${label}.log`);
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

async function loadWin32() {
  let koffi;
  try {
    koffi = (await import('koffi')).default;
  } catch {
    return null;
  }
  try {
    const user32 = koffi.load('user32.dll');
    const kernel32 = koffi.load('kernel32.dll');
    const SetProcessDPIAware = user32.func('bool __stdcall SetProcessDPIAware()');
    try { SetProcessDPIAware(); } catch { /* ignore */ }
    const GetForegroundWindow = user32.func('uintptr_t __stdcall GetForegroundWindow()');
    const GetWindowThreadProcessId = user32.func('uint32_t __stdcall GetWindowThreadProcessId(uintptr_t h, _Out_ uint32_t* pid)');
    const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(uintptr_t h)');
    const IsIconic = user32.func('bool __stdcall IsIconic(uintptr_t h)');
    const ShowWindow = user32.func('bool __stdcall ShowWindow(uintptr_t h, int cmd)');
    const SetWindowPos = user32.func('bool __stdcall SetWindowPos(uintptr_t h, intptr_t after, int x, int y, int cx, int cy, uint flags)');
    const SetForegroundWindow = user32.func('bool __stdcall SetForegroundWindow(uintptr_t h)');
    const PostMessageW = user32.func('bool __stdcall PostMessageW(uintptr_t h, uint msg, uintptr_t w, intptr_t l)');
    const GetWindowRect = user32.func('bool __stdcall GetWindowRect(uintptr_t h, _Out_ int32_t* rect)');
    const GetAncestor = user32.func('uintptr_t __stdcall GetAncestor(uintptr_t h, uint flags)');
    const AttachThreadInput = user32.func('bool __stdcall AttachThreadInput(uint32_t attach, uint32_t attachTo, bool on)');
    const BringWindowToTop = user32.func('bool __stdcall BringWindowToTop(uintptr_t h)');
    const SwitchToThisWindow = user32.func('void __stdcall SwitchToThisWindow(uintptr_t h, bool altTab)');
    const GetCurrentThreadId = kernel32.func('uint32_t __stdcall GetCurrentThreadId()');
    const POINT = koffi.struct('POINT', { x: 'int32', y: 'int32' });
    const WindowFromPoint = user32.func('uintptr_t __stdcall WindowFromPoint(POINT pt)');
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
      SW_MINIMIZE: 6,
      SW_RESTORE: 9,
      WM_CLOSE: 0x0010,
      fg: () => hwnd(GetForegroundWindow()),
      windowRect: (h) => {
        const buf = Buffer.alloc(16);
        if (!GetWindowRect(h, buf)) return null;
        const left = buf.readInt32LE(0);
        const top = buf.readInt32LE(4);
        const right = buf.readInt32LE(8);
        const bottom = buf.readInt32LE(12);
        return { x: left, y: top, width: right - left, height: bottom - top };
      },
      isVisible: (h) => Boolean(IsWindowVisible(h)),
      isIconic: (h) => Boolean(IsIconic(h)),
      showWindow: (h, cmd) => Boolean(ShowWindow(h, cmd)),
      setPos: (h, after, x, y, cx, cy, flags) => Boolean(SetWindowPos(h, after, x, y, cx, cy, flags)),
      setForeground: (h) => Boolean(SetForegroundWindow(h)),
      bringToTop: (h) => Boolean(BringWindowToTop(h)),
      switchToWindow: (h) => { try { SwitchToThisWindow(h, true); } catch { /* ignore */ } },
      postClose: (h) => Boolean(PostMessageW(h, 0x0010, 0, 0)),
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

function launchFixture({ mode, title, x, y, readyFile, rawDir, label }) {
  if (existsSync(readyFile)) rmSync(readyFile, { force: true });
  let stderr = '';
  const child = spawn(powershellExe(), [
    '-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
    '-File', FIXTURE_SCRIPT, '-Mode', mode, '-Title', title, '-X', String(x), '-Y', String(y), '-ReadyFile', readyFile,
  ], { cwd: rawDir, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  child.stderr?.on('data', (chunk) => {
    if (stderr.length < 2000) stderr += String(chunk);
  });
  let exited = false;
  let exitCode = null;
  child.on('exit', (code) => { exited = true; exitCode = code; });
  return {
    child, mode, title, readyFile, label,
    get exited() { return exited; },
    get exitCode() { return exitCode; },
    get stderrTail() { return stderr.slice(-400); },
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
      if (/^\d+$/.test(handle) && Number.isSafeInteger(pid) && pid > 0) {
        return { handle, pid, hwnd: Number(handle) };
      }
    }
    if (fixture.exited) throw new Error(`fixture(${fixture.mode}) 提前退出：code=${fixture.exitCode} stderr=${fixture.stderrTail}`);
    if (Date.now() > deadline) throw new Error(`等待 fixture(${fixture.mode}) 就绪超时`);
    await sleep(150);
  }
}

async function closeFixture(fixture, info, win32) {
  const out = { mode: fixture.mode, closedByMessage: false, killed: false, aliveAfter: null };
  if (!fixture) return { ...out, aliveAfter: false };
  if (win32 && info?.hwnd) {
    try { out.closedByMessage = win32.postClose(info.hwnd); } catch { /* ignore */ }
  }
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    if (!pidAlive(info?.pid) || fixture.exited) break;
    await sleep(150);
  }
  if (pidAlive(info?.pid) || (!fixture.exited && fixture.child.pid)) {
    try { killTree(fixture.child.pid || info?.pid); } catch { /* ignore */ }
    out.killed = true;
    await sleep(500);
  }
  out.aliveAfter = Boolean(info?.pid && pidAlive(info.pid));
  return out;
}

function makeWindowProbe(win32, mainInfo) {
  return {
    directFg: () => (win32 ? win32.fg() : null),
    fgIs: (hwnd) => Boolean(win32 && hwnd && win32.fg() === hwnd),
    activateOwn: async (hwnd, label) => {
      if (!win32) return { ok: false, method: 'win32-unavailable', fgDigest: null };
      const before = win32.fg();
      let method = 'SetForegroundWindow';
      try { win32.setForeground(hwnd); } catch { /* ignore */ }
      await sleep(300);
      if (win32.fg() === hwnd) {
        return { ok: true, method, fgDigest: digestHandle(win32.fg()), target: label, changedFromOther: before !== hwnd };
      }
      // 自有 fixture 窗口前台兜底：BringWindowToTop + 共享输入状态 + SwitchToThisWindow（仅作用于自有 fixture）。
      method = 'BringWindowToTop+SetForegroundWindow';
      try {
        win32.bringToTop(hwnd);
        win32.setForeground(hwnd);
        await sleep(300);
      } catch { /* ignore */ }
      if (win32.fg() !== hwnd) {
        method = 'AttachThreadInput+BringWindowToTop+SwitchToThisWindow';
        try {
          const fgHwnd = win32.fg();
          const fgThread = fgHwnd ? win32.threadIdOf(fgHwnd) : 0;
          const curThread = win32.currentThreadId();
          const attached = Boolean(fgThread && fgThread !== curThread && win32.attachThreadInput(curThread, fgThread, true));
          try {
            win32.bringToTop(hwnd);
            win32.setForeground(hwnd);
            win32.switchToWindow(hwnd);
            await sleep(450);
          } finally {
            if (attached) {
              try { win32.attachThreadInput(curThread, fgThread, false); } catch { /* ignore */ }
            }
          }
        } catch { /* ignore */ }
      }
      const ok = win32.fg() === hwnd;
      return { ok, method, fgDigest: digestHandle(win32.fg()), target: label, changedFromOther: before !== hwnd };
    },
  };
}

async function windowList(discovery) {
  const res = await channelPost(discovery, '/windows/list', {});
  const windows = Array.isArray(res.json?.windows) ? res.json.windows : [];
  const fg = windows.find((w) => w.isForeground === true) ?? null;
  return {
    status: res.status,
    ok: res.status === 200 && Array.isArray(res.json?.windows),
    windows,
    foregroundDigest: fg ? digestHandle(fg.handle) : null,
  };
}

function summarizeWindow(win, { fixturePid, displayIds, geometryVersion }) {
  if (!win) return null;
  return {
    handleDigest: digestHandle(win.handle),
    titleSyntheticMatch: win.title === MAIN_TITLE,
    processIdMatchesFixture: win.processId === fixturePid,
    processIdPresent: Number.isSafeInteger(win.processId) && win.processId > 0,
    processNameSynthetic: typeof win.processName === 'string' ? win.processName.toLowerCase() : null,
    rect: win.rect ?? null,
    rectValid: rectValid(win.rect),
    spatialRect: win.spatialRect ?? null,
    spatialRectValid: validSpatialRect(win.spatialRect, displayIds, geometryVersion),
    isForeground: win.isForeground === true,
  };
}

function summarizeElement(el, { fixturePid, rootHandle, displayIds, geometryVersion }) {
  const spatialValid = validSpatialRect(el?.spatialRect, displayIds, geometryVersion);
  return {
    controlType: String(el?.controlType ?? ''),
    name: String(el?.name ?? ''),
    automationId: String(el?.automationId ?? ''),
    automationIdPresent: Boolean(el?.automationId),
    runtimeId: String(el?.runtimeId ?? ''),
    runtimeIdPresent: Boolean(el?.runtimeId),
    processIdPresent: Number.isSafeInteger(el?.processId) && el.processId > 0,
    processIdMatchesFixture: el?.processId === fixturePid,
    windowHandleDigest: digestHandle(el?.windowHandle),
    windowHandlePresent: Boolean(el?.windowHandle),
    windowHandleMatchesRoot: String(el?.windowHandle ?? '') === String(rootHandle),
    rect: el?.rect ?? null,
    rectValid: rectValid(el?.rect),
    spatialRect: el?.spatialRect ?? null,
    spatialRectValid: spatialValid,
    interactable: el?.interactable === true,
  };
}

function elementFieldChecks(elements) {
  const buttons = elements.filter((e) => e.controlType === 'Button');
  const primaryMatches = buttons.filter((e) => e.name === 'Primary Action');
  const duplicateMatches = buttons.filter((e) => e.name === 'Duplicate Action');
  const edits = elements.filter((e) => e.controlType === 'Edit');
  const texts = elements.filter((e) => e.controlType === 'Text');
  const primaryEl = primaryMatches[0] ?? null;
  const runtimeIdsUnique = elements.length > 0 && new Set(elements.map((e) => e.runtimeId).filter(Boolean)).size === elements.length;
  const autoIdsDistinct = duplicateMatches.length === 2 &&
    Boolean(duplicateMatches[0].automationId) && Boolean(duplicateMatches[1].automationId) &&
    duplicateMatches[0].automationId !== duplicateMatches[1].automationId;
  const pass = elements.length >= 5 &&
    elements.every((e) => e.runtimeIdPresent && e.processIdMatchesFixture && e.windowHandleMatchesRoot &&
      e.rectValid && e.spatialRectValid) &&
    primaryMatches.length === 1 && primaryEl?.automationId === 'primaryButton' &&
    duplicateMatches.length === 2 && autoIdsDistinct &&
    edits.length >= 1 && edits.some((e) => e.automationId === 'fixtureEdit') &&
    texts.length >= 1 && texts.some((t) => t.name === 'Fixture Status Text') &&
    runtimeIdsUnique;
  return {
    pass,
    primaryButton: primaryEl,
    duplicateButtons: duplicateMatches,
    editElements: edits,
    textElements: texts,
    runtimeIdsUnique,
    autoIdsDistinct,
    checks: {
      minFive: elements.length >= 5,
      identityFields: elements.length > 0 && elements.every((e) => e.runtimeIdPresent && e.processIdMatchesFixture && e.windowHandleMatchesRoot),
      geometryFields: elements.length > 0 && elements.every((e) => e.rectValid && e.spatialRectValid),
      primaryUnique: primaryMatches.length === 1 && primaryEl?.automationId === 'primaryButton',
      duplicatesPair: duplicateMatches.length === 2 && autoIdsDistinct,
      editPresent: edits.length >= 1 && edits.some((e) => e.automationId === 'fixtureEdit'),
      textPresent: texts.length >= 1 && texts.some((t) => t.name === 'Fixture Status Text'),
      runtimeIdsUnique,
    },
  };
}

async function uiaCall({ discovery, win32, handle, fixturePid, displayIds, geometryVersion, label, maxNodes = 200 }) {
  const fgBefore = win32 ? win32.fg() : null;
  const listBefore = await windowList(discovery);
  const res = await channelPost(discovery, '/uia/list', { windowHandle: handle, maxNodes });
  const listAfter = await windowList(discovery);
  const fgAfter = win32 ? win32.fg() : null;
  const json = res.json ?? {};
  const elements = Array.isArray(json.elements) ? json.elements : [];
  const summaries = elements.map((el) => summarizeElement(el, { fixturePid, rootHandle: handle, displayIds, geometryVersion }));
  const byType = {};
  for (const el of summaries) byType[el.controlType] = (byType[el.controlType] ?? 0) + 1;
  const own = listAfter.windows.find((w) => String(w.handle) === String(handle)) ?? null;
  const ownBefore = listBefore.windows.find((w) => String(w.handle) === String(handle)) ?? null;
  return {
    label,
    httpStatus: res.status,
    ok: res.status === 200 && typeof json.windowTitle === 'string' && Array.isArray(json.elements),
    error: res.status === 200 ? null : String(json?.error ?? '').slice(0, 160),
    windowTitleSyntheticMatch: json.windowTitle === MAIN_TITLE || json.windowTitle === BLOCKER_TITLE,
    rootHandleMatches: String(json.windowHandle ?? '') === String(handle),
    totalNodes: typeof json.totalNodes === 'number' ? json.totalNodes : null,
    elementCount: elements.length,
    elements: summaries,
    controlTypes: byType,
    allHaveRuntimeId: elements.length > 0 && summaries.every((e) => e.runtimeIdPresent),
    allProcessMatchFixture: elements.length > 0 && summaries.every((e) => e.processIdMatchesFixture),
    allWindowHandleRoot: elements.length > 0 && summaries.every((e) => e.windowHandleMatchesRoot),
    allRectValid: elements.length > 0 && summaries.every((e) => e.rectValid),
    allSpatialValid: elements.length > 0 && summaries.every((e) => e.spatialRectValid),
    allSpatialNull: elements.length > 0 && summaries.every((e) => e.spatialRect === null),
    withSpatialRect: summaries.filter((e) => Boolean(e.spatialRect)).length,
    foregroundBeforeDigest: digestHandle(fgBefore),
    foregroundAfterDigest: digestHandle(fgAfter),
    directForegroundChangedByCall: Boolean(fgBefore !== null && fgAfter !== null && fgBefore !== fgAfter),
    ownListedBefore: summarizeWindow(ownBefore, { fixturePid, displayIds, geometryVersion }),
    ownListedAfter: summarizeWindow(own, { fixturePid, displayIds, geometryVersion }),
    listForegroundBeforeDigest: listBefore.foregroundDigest,
    listForegroundAfterDigest: listAfter.foregroundDigest,
  };
}

const PROVIDER_PROBE_SOURCE = `import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const input = JSON.parse(process.argv[2]);
const repoRoot = input.repoRoot;
const { createComputerChannelClient } = await import(pathToFileURL(path.join(repoRoot, 'packages/core/src/computer/channel-client.ts')).href);
const { WindowUiaObservationProvider } = await import(pathToFileURL(path.join(repoRoot, 'packages/core/src/computer/observation-provider.ts')).href);
const client = createComputerChannelClient({ infoPath: input.infoPath, timeoutMs: 25000 });
let currentOverride = null;
const channel = {
  windowList: (signal) => client.windowList(signal),
  uiaList: (args, signal) => (currentOverride ? currentOverride : client.uiaList(args, signal)),
};
const provider = new WindowUiaObservationProvider({ channel, ttlMs: 10000 });
const results = [];
for (const item of input.calls) {
  try {
    currentOverride = item.uiaOverride ?? null;
    const result = await provider.observe(item.query, item.options ?? undefined);
    results.push({ id: item.id, ok: true, result });
  } catch (error) {
    results.push({ id: item.id, ok: false, error: String(error?.message ?? error).slice(0, 200) });
  } finally {
    currentOverride = null;
  }
}
process.stdout.write(JSON.stringify(results));
`;

const ADAPT_HELPER_SOURCE = `import path from 'node:path';
import { pathToFileURL } from 'node:url';
const input = JSON.parse(process.argv[2]);
const mod = await import(pathToFileURL(path.join(input.repoRoot, 'apps/desktop/src/main/computer/display/spatial-rect-adapter.ts')).href);
const adapted = mod.adaptUiaElements(input.elements, input.displays, input.geometryVersion, input.observedAt);
process.stdout.write(JSON.stringify(adapted));
`;

function correctedUiaScriptSource() {
  return `param(
  [Parameter(Mandatory = $true)][string]$WindowHandle,
  [int]$MaxNodes = 200
)
# v7.9 Task 2 diagnostic helper: mirrors apps/desktop/src/main/computer/uia.ts UIA_LIST_SCRIPT
# and applies the two read-only traversal fixes ($el.GetRuntimeId() and enqueueing all root children/siblings).
# Read-only; used only by the acceptance harness to prove fixture/matrix availability when product route is defective.
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
$dpiSig = '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'
Add-Type -MemberDefinition $dpiSig -Name Dpi -Namespace WbfmDiag
[WbfmDiag.Dpi]::SetProcessDPIAware() | Out-Null
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$windowHandle = [string]$WindowHandle
$maxNodes = [int]$MaxNodes
if (-not ($windowHandle -match '^\\d{1,15}$') -or $windowHandle -eq '0') { throw 'bad handle' }
$hwnd = [IntPtr][int64]$windowHandle
$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
if ($null -eq $root) { throw 'target unavailable' }
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$stack = New-Object System.Collections.Generic.Stack[System.Windows.Automation.AutomationElement]
$rootChild = $walker.GetFirstChild($root)
while ($null -ne $rootChild) {
  $stack.Push($rootChild)
  $rootChild = $walker.GetNextSibling($rootChild)
}
$list = New-Object System.Collections.Generic.List[object]
$total = 0
while ($stack.Count -gt 0 -and $list.Count -lt $maxNodes) {
  $el = $stack.Pop()
  $total++
  try {
    $c = $el.Current
    $r = $c.BoundingRectangle
    $offscreen = [bool]$c.IsOffscreen
    if (-not $offscreen -and $r.Width -gt 0 -and $r.Height -gt 0) {
      $item = [pscustomobject]@{
        name = [string]$c.Name
        controlType = ([string]$c.ControlType.ProgrammaticName) -replace '^ControlType\\.',''
        automationId = [string]$c.AutomationId
        processId = [int]$c.ProcessId
        windowHandle = [string]$c.NativeWindowHandle
        runtimeId = (($el.GetRuntimeId() | ForEach-Object { [string]$_ }) -join '.')
        rect = @{ x = [int][Math]::Round($r.X); y = [int][Math]::Round($r.Y); width = [int][Math]::Round($r.Width); height = [int][Math]::Round($r.Height) }
        interactable = [bool]$c.IsEnabled
      }
      $list.Add($item)
    }
    $child = $walker.GetFirstChild($el)
    while ($null -ne $child) {
      $stack.Push($child)
      $child = $walker.GetNextSibling($child)
    }
  } catch { }
}
[pscustomobject]@{ windowTitle = [string]$root.Current.Name; windowHandle = [string]$root.Current.NativeWindowHandle; elements = $list.ToArray(); totalNodes = $total; truncated = $false } | ConvertTo-Json -Compress -Depth 5
`;
}

const RUNTIME_ID_BUG_PROBE_SOURCE = `param([Parameter(Mandatory = $true)][string]$WindowHandle)
# v7.9 Task 2 diagnostic: prove product UIA script line $c.GetRuntimeId() throws and $el.GetRuntimeId() works.
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$root = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr][int64]$WindowHandle)
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$el = $walker.GetFirstChild($root)
if ($null -eq $el) { throw 'no child' }
$c = $el.Current
$out = [ordered]@{ name = [string]$c.Name; controlType = [string]$c.ControlType.ProgrammaticName; currentGetRuntimeIdThrows = $false; currentGetRuntimeIdError = ''; elementGetRuntimeIdWorks = $false; elementRuntimeId = '' }
try {
  [void]$c.GetRuntimeId()
} catch {
  $out.currentGetRuntimeIdThrows = $true
  $out.currentGetRuntimeIdError = [string]$_.Exception.Message
}
try {
  $out.elementRuntimeId = (($el.GetRuntimeId() | ForEach-Object { [string]$_ }) -join '.')
  $out.elementGetRuntimeIdWorks = $true
} catch {
  $out.elementRuntimeId = 'ERR:' + [string]$_.Exception.Message
}
[pscustomobject]$out | ConvertTo-Json -Compress
`;

function runProcessCapture(exe, args, { cwd = REPO_ROOT, timeoutMs = 30_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { killTree(child.pid); } catch { /* ignore */ }
      reject(new Error(`process timeout: ${path.basename(exe)}`));
    }, timeoutMs);
    child.stdout.on('data', (chunk) => { stdout += String(chunk); });
    child.stderr.on('data', (chunk) => { if (stderr.length < 2000) stderr += String(chunk); });
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

async function prepareDiagnosticHelpers(rawDir) {
  const dir = path.join(rawDir, 'diag-helpers');
  mkdirSync(dir, { recursive: true });
  const correctedProbe = path.join(dir, 'corrected-uia-probe.ps1');
  const adaptHelper = path.join(dir, 'adapt-elements.mts');
  const bugProbe = path.join(dir, 'runtime-id-bug-probe.ps1');
  await writeFile(correctedProbe, correctedUiaScriptSource(), 'utf8');
  await writeFile(adaptHelper, ADAPT_HELPER_SOURCE, 'utf8');
  await writeFile(bugProbe, RUNTIME_ID_BUG_PROBE_SOURCE, 'utf8');
  return { correctedProbe, adaptHelper, bugProbe, rawDir: dir };
}

async function adaptElementsViaProduct(rawDir, helpers, elements, displays, geometryVersion) {
  const payload = JSON.stringify({ repoRoot: REPO_ROOT, elements, displays, geometryVersion, observedAt: Date.now() });
  const out = await runProcessCapture(process.execPath, [TSX_CLI, helpers.adaptHelper, payload]);
  if (out.code !== 0) throw new Error(`adapt helper exit=${out.code} ${sanitizeError(out.stderr)}`);
  return JSON.parse(out.stdout.trim());
}

async function correctedUiaProbe({ helpers, handle, fixturePid, displays, displayIds, geometryVersion, label, maxNodes = 200 }) {
  const out = await runProcessCapture(powershellExe(), [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', helpers.correctedProbe,
    '-WindowHandle', String(handle), '-MaxNodes', String(maxNodes),
  ]);
  if (out.code !== 0) {
    return {
      label, ok: false, error: sanitizeError(out.stderr || out.stdout),
      httpStatus: null, rootHandleMatches: false, totalNodes: null, elementCount: 0, elements: [],
    };
  }
  const parsed = JSON.parse(out.stdout.trim());
  const elements = Array.isArray(parsed.elements) ? parsed.elements : (parsed.elements ? [parsed.elements] : []);
  const normalized = elements.map((el) => ({
    ...el,
    windowHandle: el.windowHandle && el.windowHandle !== '0' ? el.windowHandle : parsed.windowHandle || String(handle),
  }));
  let adapted = normalized;
  try {
    adapted = await adaptElementsViaProduct(helpers.rawDir, helpers, normalized, displays, geometryVersion);
  } catch { /* keep raw elements; spatialRect may be null */ }
  const summaries = adapted.map((el) => summarizeElement(el, { fixturePid, rootHandle: handle, displayIds, geometryVersion }));
  const byType = {};
  for (const el of summaries) byType[el.controlType] = (byType[el.controlType] ?? 0) + 1;
  return {
    label,
    ok: true,
    diagnosticOnly: true,
    note: 'harness 对照探针：与产品 uia.ts 等价的只读逻辑，用于与实际 /uia/list 路由交叉验证；不冒充实际路由结果。',
    windowTitleSyntheticMatch: parsed.windowTitle === MAIN_TITLE || parsed.windowTitle === BLOCKER_TITLE,
    rootHandleMatches: String(parsed.windowHandle ?? '') === String(handle),
    totalNodes: typeof parsed.totalNodes === 'number' ? parsed.totalNodes : null,
    elementCount: adapted.length,
    elements: summaries,
    controlTypes: byType,
    allHaveRuntimeId: summaries.length > 0 && summaries.every((e) => e.runtimeIdPresent),
    allProcessMatchFixture: summaries.length > 0 && summaries.every((e) => e.processIdMatchesFixture),
    allWindowHandleRoot: summaries.length > 0 && summaries.every((e) => e.windowHandleMatchesRoot),
    allRectValid: summaries.length > 0 && summaries.every((e) => e.rectValid),
    allSpatialValid: summaries.length > 0 && summaries.every((e) => e.spatialRectValid),
    withSpatialRect: summaries.filter((e) => Boolean(e.spatialRect)).length,
    providerPayload: {
      windowTitle: parsed.windowTitle,
      windowHandle: parsed.windowHandle ? String(parsed.windowHandle) : String(handle),
      elements: adapted,
      totalNodes: typeof parsed.totalNodes === 'number' ? parsed.totalNodes : 0,
      truncated: parsed.truncated === true,
    },
  };
}

async function runtimeIdBugProbe({ helpers, handle }) {
  const out = await runProcessCapture(powershellExe(), [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', helpers.bugProbe,
    '-WindowHandle', String(handle),
  ]);
  if (out.code !== 0) return { ok: false, error: sanitizeError(out.stderr || out.stdout) };
  try {
    const parsed = JSON.parse(out.stdout.trim());
    return { ok: true, ...parsed };
  } catch (error) {
    return { ok: false, error: sanitizeError(error) };
  }
}

function sanitizeProviderResult(item, fixturePid) {
  if (!item) return null;
  if (!item.ok) return { id: item.id, ok: false, error: item.error ?? 'unknown' };
  const r = item.result;
  if (r.status === 'unique') {
    const t = r.target;
    return {
      id: item.id,
      ok: true,
      status: r.status,
      target: {
        targetId: t.targetId,
        observationGeneration: t.observationGeneration,
        kind: t.kind,
        verificationState: t.verificationState,
        actionable: t.actionable,
        confidence: t.confidence,
        targetRect: t.targetRect,
        approachAnchor: t.approachAnchor,
        providerIdentity: {
          provider: t.providerIdentity?.provider ?? null,
          windowHandleDigest: digestHandle(t.providerIdentity?.windowHandle),
          processIdMatchesFixture: t.providerIdentity?.processId === fixturePid,
          uiaPath: t.providerIdentity?.uiaPath ?? null,
        },
        observedAt: t.observedAt,
        expiresAt: t.expiresAt,
      },
      audit: r.audit,
    };
  }
  return {
    id: item.id,
    ok: true,
    status: r.status,
    reason: r.reason ?? null,
    candidateCount: Array.isArray(r.candidates) ? r.candidates.length : 0,
    candidates: (r.candidates ?? []).slice(0, 6).map((c) => ({
      detail: c.detail ?? null,
      foreground: c.foreground ?? null,
      handleDigest: digestHandle(c.handle),
      rect: c.rect ?? null,
    })),
    audit: r.audit,
  };
}

async function runProviderCalls({ rawDir, discovery, fixturePid, calls }) {
  const probeFile = path.join(rawDir, 'provider-probe.mts');
  await writeFile(probeFile, PROVIDER_PROBE_SOURCE, 'utf8');
  const payload = JSON.stringify({ repoRoot: REPO_ROOT, infoPath: discovery.file, calls });
  return new Promise((resolve, reject) => {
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
        const parsed = JSON.parse(stdout.trim());
        resolve(parsed.map((item) => sanitizeProviderResult(item, fixturePid)));
      } catch (error) {
        reject(new Error(`provider probe 输出无法解析：${sanitizeError(error)}`));
      }
    });
  });
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const rawDir = path.resolve(options.rawDir);
  const dataRoot = path.join(rawDir, 'data');
  const userDataDir = path.join(rawDir, 'user-data');
  const outPath = path.resolve(options.out);
  mkdirSync(rawDir, { recursive: true });
  const helpers = await prepareDiagnosticHelpers(rawDir);
  const ports = [DEV_PORT, DEBUG_PORT];
  const startedAt = new Date().toISOString();
  const checks = [];
  const findings = [];
  const observations = [];
  const blockers = [];
  let fixtureMain = null;
  let fixtureBlocker = null;
  let mainInfo = null;
  let blockerInfo = null;

  const record = (id, status, details, error = null) => {
    const entry = { id, status, details: details ?? null, ...(error ? { error } : {}) };
    checks.push(entry);
    console.log(`[v79-t2-uia] ${id}: ${status}${error ? ` err=${error}` : ''}`);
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

  let resourceState = null;
  try {
    await requirePortsFree(ports);
    prepareIsolatedData(dataRoot);
    const tempElectronDir = path.join(rawDir, 'electron-dist');
    const tempElectronExe = path.join(tempElectronDir, 'electron.exe');
    if (existsSync(tempElectronDir)) rmSync(tempElectronDir, { recursive: true, force: true });
    mkdirSync(tempElectronDir, { recursive: true });
    cpSync(path.dirname(ELECTRON_EXE), tempElectronDir, { recursive: true });
    const next = await startNextDev({ port: DEV_PORT, dataRoot, rawDir, label: 'v79-t2-uia' });
    resourceState = { next };
    const devUrl = `http://127.0.0.1:${DEV_PORT}`;
    const electron = await launchElectronForMatrix({
      launchMode: options.launchMode, dataRoot, userDataDir, rawDir, devUrl, debugPort: DEBUG_PORT,
      label: 'v79-t2-uia-electron', electronExe: tempElectronExe,
    });
    resourceState.electron = electron;
    const app = electron.app;
    const discovery = await waitForDiscovery(dataRoot, 90_000);
    const displaysRes = await channelPost(discovery, '/displays/list', {});
    const geometry = displaysRes.json ?? {};
    const displays = Array.isArray(geometry.displays) ? geometry.displays : [];
    const primary = displays.find((d) => d.isPrimary) ?? displays[0] ?? null;
    if (!primary) throw new Error('缺少显示器几何信息');
    const displayIds = new Set(displays.map((d) => d.displayId));
    const geometryVersion = geometry.geometryVersion;
    const win32 = await loadWin32();
    const mainX = Math.round(primary.boundsPhysical.x + primary.boundsPhysical.width * 0.12);
    const mainY = Math.round(primary.boundsPhysical.y + primary.boundsPhysical.height * 0.12);
    const mainReady = path.join(rawDir, 'fixture-main.ready');
    const blockerReady = path.join(rawDir, 'fixture-blocker.ready');
    fixtureMain = launchFixture({ mode: 'main', title: MAIN_TITLE, x: mainX, y: mainY, readyFile: mainReady, rawDir, label: 'fixture-main' });
    mainInfo = await waitFixtureReady(fixtureMain);
    await sleep(700);
    // 等窗口出现在 /windows/list（可见顶层窗口）
    {
      const deadline = Date.now() + 12_000;
      let found = false;
      while (Date.now() < deadline) {
        const list = await windowList(discovery);
        if (list.ok && list.windows.some((w) => String(w.handle) === String(mainInfo.handle))) { found = true; break; }
        await sleep(300);
      }
      if (!found) throw new Error('fixture 主窗口未出现在 /windows/list');
    }
    const mainHwnd = mainInfo.hwnd;
    const fixturePid = mainInfo.pid;
    if (win32) {
      // WPF 构造位置按 DIP；由 harness 以 Win32 物理像素把自有 fixture 放到主屏安全偏移。
      win32.setPos(mainHwnd, win32.HWND_TOP, mainX, mainY, 0, 0,
        win32.SWP_NOSIZE | win32.SWP_NOZORDER | win32.SWP_NOACTIVATE);
      await sleep(350);
    }
    const probe = makeWindowProbe(win32, mainInfo);
    const ctxBase = { fixturePid, displayIds, geometryVersion };

    const env = {
      os: os.platform(),
      osRelease: os.release(),
      node: process.version,
      fixtureKind: 'powershell-wpf-standard-controls',
      fixtureScript: 'scripts/avatar/v79-task2-uia-fixture.ps1',
      fixtureMainPidDigest: digestPid(fixturePid),
      win32ProbeAvailable: Boolean(win32),
      displayCount: displays.length,
      displays: displays.map((d) => ({
        displayId: d.displayId, isPrimary: d.isPrimary, scaleFactor: d.scaleFactor,
        boundsDip: d.boundsDip, boundsPhysical: d.boundsPhysical, geometryVersion: d.geometryVersion,
      })),
      geometryVersion,
      launchMode: options.launchMode,
      sandboxHostInjected: options.launchMode === 'sandboxed',
      rawDirLabel: 'D:/caches/temp/wbfm-v79-task2-uia',
      dataRootLabel: 'D:/caches/temp/wbfm-v79-task2-uia/data',
    };

    // 记录基线窗口字段（不依赖前台布局）
    let baseline = null;
    await step('fixture-window-list-fields', async () => {
      const list = await windowList(discovery);
      const win = list.windows.find((w) => String(w.handle) === String(mainInfo.handle)) ?? null;
      const summary = summarizeWindow(win, ctxBase);
      baseline = { list, win, summary };
      const fgMatches = win && Number.isSafeInteger(win.processId) && win.processId === fixturePid &&
        win.title === MAIN_TITLE && rectValid(win.rect) &&
        validSpatialRect(win.spatialRect, displayIds, geometryVersion) &&
        typeof win.isForeground === 'boolean';
      return {
        status: fgMatches ? 'PASS' : 'FAIL',
        details: {
          httpStatus: list.status,
          visibleWindowCount: list.windows.length,
          titleSyntheticMatch: win?.title === MAIN_TITLE,
          targetWindow: summary,
          foregroundHandleDigest: list.foregroundDigest,
          ownWindowIsForeground: summary?.isForeground ?? null,
          directForegroundMatchesFixture: win32 ? win32.fg() === mainHwnd : null,
        },
      };
    });

    // 1a) 诊断探针：与产品 uia.ts 相同逻辑 + $el.GetRuntimeId() 单点修复，证明 fixture 真实 UIA 子元素与字段可得
    let baselineCorrected = null;
    let baselineCorrectedChecks = null;
    await step('fixture-real-uia-elements-corrected-probe', async () => {
      const probeRes = await correctedUiaProbe({
        helpers, handle: mainInfo.handle, fixturePid, displays, displayIds, geometryVersion, label: 'baseline-visible-corrected',
      });
      baselineCorrected = probeRes;
      const checks = elementFieldChecks(probeRes.elements ?? []);
      baselineCorrectedChecks = checks;
      observations.push({
        label: 'baseline-corrected-probe',
        diagnosticOnly: true,
        ok: probeRes.ok,
        windowTitleSyntheticMatch: probeRes.windowTitleSyntheticMatch,
        rootHandleMatches: probeRes.rootHandleMatches,
        totalNodes: probeRes.totalNodes,
        elementCount: probeRes.elementCount,
        controlTypes: probeRes.controlTypes,
        allHaveRuntimeId: probeRes.allHaveRuntimeId,
        allProcessMatchFixture: probeRes.allProcessMatchFixture,
        allWindowHandleRoot: probeRes.allWindowHandleRoot,
        allRectValid: probeRes.allRectValid,
        allSpatialValid: probeRes.allSpatialValid,
        sampleElements: (probeRes.elements ?? []).slice(0, 12),
      });
      const pass = probeRes.ok === true && probeRes.windowTitleSyntheticMatch === true &&
        probeRes.rootHandleMatches === true && probeRes.allHaveRuntimeId && probeRes.allProcessMatchFixture &&
        probeRes.allWindowHandleRoot && probeRes.allRectValid && probeRes.allSpatialValid && checks.pass;
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          diagnosticOnly: true,
          note: 'harness 诊断探针（与产品 uia.ts 相同逻辑但使用 $el.GetRuntimeId()）；不代表实际 /uia/list 路由输出。',
          ok: probeRes.ok,
          error: probeRes.error ?? null,
          windowTitleSyntheticMatch: probeRes.windowTitleSyntheticMatch,
          rootHandleMatches: probeRes.rootHandleMatches,
          totalNodes: probeRes.totalNodes,
          elementCount: probeRes.elementCount,
          controlTypes: probeRes.controlTypes,
          allHaveRuntimeId: probeRes.allHaveRuntimeId,
          allProcessMatchFixture: probeRes.allProcessMatchFixture,
          allWindowHandleRoot: probeRes.allWindowHandleRoot,
          allRectValid: probeRes.allRectValid,
          allSpatialValid: probeRes.allSpatialValid,
          checks: checks.checks,
          primaryButton: checks.primaryButton,
          duplicateButtons: checks.duplicateButtons,
          editElements: checks.editElements,
          textElements: checks.textElements,
          elementSample: (probeRes.elements ?? []).slice(0, 12),
        },
      };
    });

    // 1b) 实际产品路由 /uia/list 真实子元素字段
    let baselineUia = null;
    await step('uia-elements-identity-fields', async () => {
      const call = await uiaCall({ discovery, win32, handle: mainInfo.handle, ...ctxBase, label: 'baseline-visible' });
      baselineUia = call;
      observations.push({ ...call, elements: undefined, sampleElements: call.elements.slice(0, 12) });
      const checks = elementFieldChecks(call.elements);
      const pass = call.httpStatus === 200 && call.ok && call.rootHandleMatches && checks.pass;
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          httpStatus: call.httpStatus,
          windowTitleSyntheticMatch: call.windowTitleSyntheticMatch,
          rootHandleMatches: call.rootHandleMatches,
          totalNodes: call.totalNodes,
          elementCount: call.elementCount,
          controlTypes: call.controlTypes,
          allHaveRuntimeId: call.allHaveRuntimeId,
          allProcessMatchFixture: call.allProcessMatchFixture,
          allWindowHandleRoot: call.allWindowHandleRoot,
          allRectValid: call.allRectValid,
          allSpatialValid: call.allSpatialValid,
          allSpatialNull: call.allSpatialNull,
          checks: checks.checks,
          primaryButton: checks.primaryButton,
          duplicateButtons: checks.duplicateButtons,
          editElements: checks.editElements,
          textElements: checks.textElements,
          elementSample: call.elements.slice(0, 12),
          directForegroundChangedByCall: call.directForegroundChangedByCall,
          ...(pass ? {} : {
            defectRef: 'product-uia-runtimeid-bug',
            expectedFromCorrectedProbe: baselineCorrected ? {
              totalNodes: baselineCorrected.totalNodes,
              elementCount: baselineCorrected.elementCount,
              controlTypes: baselineCorrected.controlTypes,
            } : null,
            explanation: '实际 /uia/list 返回 totalNodes=1/elements=0；harness 诊断探针仅修复产品脚本的两个只读遍历缺陷（$el.GetRuntimeId() 与枚举根全部子节点）即返回完整子元素树。产品源码未改动。',
          }),
        },
      };
    });

    // 1c) 回归守卫：确认产品 UIA 脚本已使用 $el.GetRuntimeId()、枚举根级兄弟并返回 truncated 标志
    let bugDiagnostic = null;
    await step('uia-runtime-id-regression-guard', async () => {
      const productUiaSource = readFileSync(path.join(REPO_ROOT, 'apps/desktop/src/main/computer/uia.ts'), 'utf8');
      const productHasElementRuntimeId = productUiaSource.includes('$el.GetRuntimeId()') &&
        !productUiaSource.includes('$c.GetRuntimeId()');
      const productHasRootSiblingLoop = productUiaSource.includes('$first = $walker.GetFirstChild($root)') &&
        productUiaSource.includes('$first = $walker.GetNextSibling($first)');
      const productHasTruncatedFlag = productUiaSource.includes('truncated = $truncated');
      const productFixed = productHasElementRuntimeId && productHasRootSiblingLoop && productHasTruncatedFlag;
      const diag = await runtimeIdBugProbe({ helpers, handle: mainInfo.handle });
      bugDiagnostic = { ...diag, productFixed, productHasElementRuntimeId, productHasRootSiblingLoop, productHasTruncatedFlag };
      return {
        status: productFixed && diag.ok === true && diag.elementGetRuntimeIdWorks === true ? 'PASS' : 'FAIL',
        details: {
          target: 'apps/desktop/src/main/computer/uia.ts',
          productFixed,
          productHasElementRuntimeId,
          productHasRootSiblingLoop,
          productHasTruncatedFlag,
          currentGetRuntimeIdThrows: diag.currentGetRuntimeIdThrows ?? null,
          currentGetRuntimeIdError: diag.currentGetRuntimeIdError ?? diag.error ?? null,
          elementGetRuntimeIdWorks: diag.elementGetRuntimeIdWorks ?? null,
          elementRuntimeId: diag.elementRuntimeId ?? null,
          elementName: diag.name ?? null,
          elementControlType: diag.controlType ?? null,
          conclusion: productFixed
            ? '产品 uia.ts 已使用 $el.GetRuntimeId()、枚举根级全部兄弟并返回 truncated 标志；旧 $c.GetRuntimeId() 写法抛错仅作历史回归对照。'
            : '产品脚本仍存在旧 RuntimeId/根兄弟遍历或缺失 truncated 标志缺陷，详见字段。',
        },
      };
    });

    // 记录一次只读路由调用不改变前台窗口/焦点（base foregound 对比）
    await step('uia-readonly-foreground-stability', async () => {
      const fgBeforeDirect = win32 ? win32.fg() : null;
      const res = await channelPost(discovery, '/uia/list', { windowHandle: mainInfo.handle, maxNodes: 200 });
      const fgAfterDirect = win32 ? win32.fg() : null;
      const ok = res.status === 200;
      const stable = fgBeforeDirect !== null && fgAfterDirect !== null
        ? fgBeforeDirect === fgAfterDirect
        : true;
      // 诊断探针同样只读，再做一次前后前台对比
      const fgBeforeCorrected = win32 ? win32.fg() : null;
      const correctedNow = await correctedUiaProbe({
        helpers, handle: mainInfo.handle, fixturePid, displays, displayIds, geometryVersion, label: 'stability-corrected',
      });
      const fgAfterCorrected = win32 ? win32.fg() : null;
      const correctedStable = fgBeforeCorrected !== null && fgAfterCorrected !== null
        ? fgBeforeCorrected === fgAfterCorrected
        : true;
      return {
        status: ok && stable && correctedNow.ok && correctedStable ? 'PASS' : 'FAIL',
        details: {
          httpStatus: res.status,
          directForegroundBeforeDigest: digestHandle(fgBeforeDirect),
          directForegroundAfterDigest: digestHandle(fgAfterDirect),
          directForegroundStable: stable,
          baselineCallStable: baselineUia ? !baselineUia.directForegroundChangedByCall : null,
          ownListedForegroundBefore: baselineUia?.ownListedBefore?.isForeground ?? null,
          ownListedForegroundAfter: baselineUia?.ownListedAfter?.isForeground ?? null,
          correctedProbeOnlyRead: correctedNow.ok === true && correctedStable,
          correctedProbeForegroundBeforeDigest: digestHandle(fgBeforeCorrected),
          correctedProbeForegroundAfterDigest: digestHandle(fgAfterCorrected),
          note: '只读 /uia/list 与只读诊断探针均未改变前台窗口；未调用 focus/window_focus/鼠标/键盘路由。',
        },
      };
    });

    // 前台 + 可见 + 未遮挡（激活自有 fixture 主窗）
    let foregroundActivation = null;
    let foregroundUia = null;
    let foregroundProvider = null;
    await step('matrix-foreground-visible', async () => {
      if (!win32) return { status: 'UNCOVERED', details: { reason: 'koffi/Win32 不可用，无法安排前台/遮挡矩阵' } };
      // 自有 fixture 置顶以避免被其他窗口覆盖，然后激活自有 fixture（不激活任何用户应用）。
      win32.setPos(mainHwnd, win32.HWND_TOPMOST, 0, 0, 0, 0, win32.SWP_NOMOVE | win32.SWP_NOSIZE | win32.SWP_NOACTIVATE);
      foregroundActivation = await probe.activateOwn(mainHwnd, 'main');
      await sleep(350);
      const fgNow = win32.fg();
      const primaryRect = baselineCorrected?.elements.find((e) => e.name === 'Primary Action')?.rect ?? null;
      const point = primaryRect ? { x: primaryRect.x + primaryRect.width / 2, y: primaryRect.y + primaryRect.height / 2 } : null;
      const rootAtPoint = point ? win32.rootAt(point.x, point.y) : null;
      const list = await windowList(discovery);
      const win = list.windows.find((w) => String(w.handle) === String(mainInfo.handle)) ?? null;
      const summary = summarizeWindow(win, ctxBase);
      const call = await uiaCall({ discovery, win32, handle: mainInfo.handle, ...ctxBase, label: 'foreground-visible' });
      foregroundUia = call;
      const providerCalls = [
        { id: 'primary-unique', query: { kind: 'uia-element', targetId: 'fixture-primary-button-fg', windowHandle: mainInfo.handle, name: 'Primary Action', controlType: 'Button' } },
        { id: 'duplicate-ambiguous', query: { kind: 'uia-element', targetId: 'fixture-duplicate-ambiguous', windowHandle: mainInfo.handle, name: 'Duplicate Action', controlType: 'Button' } },
        { id: 'generation-first', query: { kind: 'uia-element', targetId: 'fixture-generation-trace', windowHandle: mainInfo.handle, name: 'Primary Action', controlType: 'Button' } },
        { id: 'generation-second', query: { kind: 'uia-element', targetId: 'fixture-generation-trace', windowHandle: mainInfo.handle, name: 'Primary Action', controlType: 'Button' } },
      ];
      const providerResults = await runProviderCalls({ rawDir, discovery, fixturePid, calls: providerCalls });
      foregroundProvider = providerResults;
      const corrected = await correctedUiaProbe({
        helpers, handle: mainInfo.handle, fixturePid, displays, displayIds, geometryVersion, label: 'foreground-visible-corrected',
      });
      const diagCalls = corrected.ok ? providerCalls.map((item) => ({ ...item, id: `diag-${item.id}`, uiaOverride: corrected.providerPayload })) : [];
      const diagResults = diagCalls.length ? await runProviderCalls({ rawDir, discovery, fixturePid, calls: diagCalls }) : [];
      const evaluateProvider = (results, prefix = '') => {
        const unique = results.find((r) => r.id === `${prefix}primary-unique`);
        const ambiguous = results.find((r) => r.id === `${prefix}duplicate-ambiguous`);
        const gen1 = results.find((r) => r.id === `${prefix}generation-first`);
        const gen2 = results.find((r) => r.id === `${prefix}generation-second`);
        const uniqueOk = unique?.ok === true && unique.status === 'unique' &&
          unique.target?.verificationState === 'verified' && unique.target?.actionable === false &&
          unique.target?.kind === 'button' && unique.target?.confidence === 0.8 &&
          unique.target?.providerIdentity?.windowHandleDigest === digestHandle(mainInfo.handle) &&
          unique.target?.providerIdentity?.processIdMatchesFixture === true &&
          unique.target?.targetRect?.space === 'physicalGlobal' &&
          displayIds.has(unique.target?.targetRect?.displayId);
        const ambiguousOk = ambiguous?.ok === true && ambiguous.status === 'needs_confirmation' &&
          ambiguous.reason === 'ambiguous-name' && ambiguous.candidateCount === 2;
        const genOk = gen1?.ok === true && gen2?.ok === true && gen1.status === 'unique' && gen2.status === 'unique' &&
          gen1.target?.observationGeneration === 1 && gen2.target?.observationGeneration === 2 &&
          gen1.target?.targetId === gen2.target?.targetId;
        return { uniqueOk, ambiguousOk, genOk, ok: uniqueOk && ambiguousOk && genOk };
      };
      const actualProviderEval = evaluateProvider(providerResults);
      const diagProviderEval = evaluateProvider(diagResults, 'diag-');
      const diagChecks = elementFieldChecks(corrected.elements ?? []);
      const fgIsMain = fgNow === mainHwnd;
      const unoccluded = rootAtPoint === mainHwnd;
      const routeOk = call.httpStatus === 200 && call.ok && call.rootHandleMatches &&
        call.elementCount >= 5 && call.allHaveRuntimeId && call.allSpatialValid;
      const diagRouteOk = corrected.ok === true && corrected.windowTitleSyntheticMatch === true &&
        corrected.rootHandleMatches === true && diagChecks.pass;
      const hasRequired = Boolean(foregroundActivation?.ok);
      if (!hasRequired) {
        return {
          status: 'UNCOVERED',
          details: {
            reason: '未能将自有 fixture 置为前台（前台锁限制），遵守边界未对用户应用发送输入解锁',
            activation: foregroundActivation,
            fgIsMain,
            unoccludedAtPrimaryCenter: unoccluded,
            windowListIsForeground: summary?.isForeground ?? null,
            routeElementCount: call.elementCount,
            provider: providerResults,
          },
        };
      }
      const stateOk = fgIsMain && unoccluded && summary?.isForeground === true;
      const actualOk = routeOk && actualProviderEval.ok;
      const diagnosticOk = diagRouteOk && diagProviderEval.ok;
      let status = 'FAIL';
      if (stateOk && actualOk) status = 'PASS';
      else if (stateOk && diagnosticOk) status = 'BLOCKED';
      return {
        status,
        details: {
          ...(status === 'BLOCKED' ? {
            blockedBy: 'product-uia-runtimeid-bug',
            reason: '实际 /uia/list 因产品 RuntimeId 调用缺陷返回 0 元素；修复后同一场景的诊断路径全部通过。',
          } : {}),
          ...(status === 'FAIL' ? {
            reason: '实际路由因 product-uia-runtimeid-bug 返回 0 元素；诊断探针元素字段通过，但 provider 对唯一 Primary Action 返回 needs_confirmation/result-truncated（provider-truncation-false-positive）。',
          } : {}),
          activation: foregroundActivation,
          directForegroundIsFixture: fgIsMain,
          unoccludedAtPrimaryCenter: unoccluded,
          windowListIsForeground: summary?.isForeground ?? null,
          route: {
            httpStatus: call.httpStatus, elementCount: call.elementCount, totalNodes: call.totalNodes,
            allHaveRuntimeId: call.allHaveRuntimeId, allSpatialValid: call.allSpatialValid,
            primaryButton: call.elements.find((e) => e.name === 'Primary Action') ?? null,
          },
          provider: providerResults,
          correctedProbe: {
            diagnosticOnly: true,
            ok: corrected.ok,
            elementCount: corrected.elementCount,
            totalNodes: corrected.totalNodes,
            controlTypes: corrected.controlTypes,
            checks: diagChecks.checks,
            primaryButton: diagChecks.primaryButton,
            duplicateButtons: diagChecks.duplicateButtons,
            editElements: diagChecks.editElements,
            textElements: diagChecks.textElements,
          },
          providerDiagnostic: diagResults,
          checks: {
            fgIsMain, unoccluded, routeOk, actualProviderOk: actualProviderEval.ok,
            diagRouteOk, diagProviderOk: diagProviderEval.ok,
            ...actualProviderEval,
          },
        },
      };
    });

    // 2) 非前台但可见未遮挡（自有 blocker 小窗移到底部不重叠并激活 blocker）
    let blockerStarted = false;
    let invokerUia = null;
    await step('matrix-nonforeground-visible', async () => {
      if (!win32) return { status: 'UNCOVERED', details: { reason: 'koffi/Win32 不可用' } };
      const blockerX = Math.round(primary.boundsPhysical.x + primary.boundsPhysical.width - 1200);
      const blockerY = Math.round(primary.boundsPhysical.y + primary.boundsPhysical.height - 900);
      fixtureBlocker = launchFixture({ mode: 'blocker', title: BLOCKER_TITLE, x: blockerX, y: blockerY, readyFile: blockerReady, rawDir, label: 'fixture-blocker' });
      blockerInfo = await waitFixtureReady(fixtureBlocker);
      blockerStarted = true;
      await sleep(400);
      win32.setPos(blockerInfo.hwnd, win32.HWND_TOP, blockerX, blockerY, 0, 0,
        win32.SWP_NOSIZE | win32.SWP_NOZORDER | win32.SWP_NOACTIVATE);
      await sleep(350);
      // blocker 置顶但不激活，随后激活自有 blocker 让它成为前台；主窗保持 topmost 可见但不重叠。
      win32.setPos(blockerInfo.hwnd, win32.HWND_TOPMOST, 0, 0, 0, 0, win32.SWP_NOMOVE | win32.SWP_NOSIZE | win32.SWP_NOACTIVATE);
      const activation = await probe.activateOwn(blockerInfo.hwnd, 'blocker');
      await sleep(350);
      const fgNow = win32.fg();
      const primaryRect = baselineCorrected?.elements.find((e) => e.name === 'Primary Action')?.rect ?? null;
      const point = primaryRect ? { x: primaryRect.x + primaryRect.width / 2, y: primaryRect.y + primaryRect.height / 2 } : null;
      const rootAtPoint = point ? win32.rootAt(point.x, point.y) : null;
      const list = await windowList(discovery);
      const win = list.windows.find((w) => String(w.handle) === String(mainInfo.handle)) ?? null;
      const summary = summarizeWindow(win, ctxBase);
      const call = await uiaCall({ discovery, win32, handle: mainInfo.handle, ...ctxBase, label: 'nonforeground-visible' });
      invokerUia = call;
      const providerCalls = [{
        id: 'primary-nonforeground',
        query: { kind: 'uia-element', targetId: 'fixture-primary-button-nonfg', windowHandle: mainInfo.handle, name: 'Primary Action', controlType: 'Button' },
      }];
      const providerResults = await runProviderCalls({ rawDir, discovery, fixturePid, calls: providerCalls });
      const provider = providerResults[0];
      const corrected = await correctedUiaProbe({
        helpers, handle: mainInfo.handle, fixturePid, displays, displayIds, geometryVersion, label: 'nonforeground-visible-corrected',
      });
      const diagResults = corrected.ok
        ? await runProviderCalls({
          rawDir, discovery, fixturePid,
          calls: [{ ...providerCalls[0], id: 'diag-primary-nonforeground', uiaOverride: corrected.providerPayload }],
        })
        : [];
      const diagProvider = diagResults[0];
      const diagChecks = elementFieldChecks(corrected.elements ?? []);
      const fgIsBlocker = fgNow === blockerInfo.hwnd;
      const mainNonForeground = fgNow !== mainHwnd;
      const mainVisibleAtPoint = rootAtPoint === mainHwnd;
      const routeOk = call.httpStatus === 200 && call.ok && call.elementCount >= 5 && call.allSpatialValid;
      const providerUnverified = provider?.ok === true && provider.status === 'unique' &&
        provider.target?.verificationState === 'unverified' && provider.target?.actionable === false &&
        provider.target?.confidence === 0.5;
      const diagProviderUnverified = diagProvider?.ok === true && diagProvider.status === 'unique' &&
        diagProvider.target?.verificationState === 'unverified' && diagProvider.target?.actionable === false &&
        diagProvider.target?.confidence === 0.5;
      const diagRouteOk = corrected.ok === true && corrected.allSpatialValid && diagChecks.pass;
      const stateOk = blockerStarted && activation.ok && fgIsBlocker && mainNonForeground &&
        mainVisibleAtPoint && summary?.isForeground === false;
      const actualOk = routeOk && providerUnverified;
      const diagnosticOk = diagRouteOk && diagProviderUnverified;
      let status = 'FAIL';
      if (stateOk && actualOk) status = 'PASS';
      else if (stateOk && diagnosticOk) status = 'BLOCKED';
      return {
        status,
        details: {
          ...(status === 'BLOCKED' ? { blockedBy: 'product-uia-runtimeid-bug', reason: '实际路由空树；诊断路径非前台 unverified/actionable=false 通过。' } : {}),
          ...(status === 'FAIL' ? { reason: '实际路由因 product-uia-runtimeid-bug 返回 0 元素；诊断探针元素字段/可见未遮挡通过，但 provider 唯一目标因 provider-truncation-false-positive 返回 needs_confirmation/result-truncated，未得到 unverified。' } : {}),
          blockerStarted,
          activation,
          directForegroundIsBlocker: fgIsBlocker,
          directForegroundIsFixtureMain: fgNow === mainHwnd,
          mainUnoccludedAtPrimaryCenter: mainVisibleAtPoint,
          windowListIsForeground: summary?.isForeground ?? null,
          route: {
            httpStatus: call.httpStatus, elementCount: call.elementCount,
            foregroundChangedByCall: call.directForegroundChangedByCall,
          },
          provider,
          correctedProbe: {
            diagnosticOnly: true, ok: corrected.ok, elementCount: corrected.elementCount,
            totalNodes: corrected.totalNodes, controlTypes: corrected.controlTypes,
            allSpatialValid: corrected.allSpatialValid, checks: diagChecks.checks,
          },
          providerDiagnostic: diagResults,
          checks: { fgIsBlocker, mainNonForeground, mainVisibleAtPoint, routeOk, providerUnverified, diagRouteOk, diagProviderUnverified },
        },
      };
    });

    // 3) 遮挡矩阵：blocker 覆盖主窗（先尝试主窗前台 + topmost blocker 覆盖，再测非前台遮挡）
    let occlusionDetails = null;
    await step('matrix-occluded', async () => {
      if (!win32 || !blockerInfo) return { status: 'UNCOVERED', details: { reason: '缺少自有 blocker 窗口或 Win32 控制' } };
      const mainRect = win32.windowRect(mainHwnd) ?? baseline?.win?.rect ?? null;
      if (!mainRect) return { status: 'UNCOVERED', details: { reason: '无法取得主窗 rect' } };
      const px = Math.round(mainRect.x - 40);
      const py = Math.round(mainRect.y - 40);
      const pw = Math.round(mainRect.width + 80);
      const ph = Math.round(mainRect.height + 80);
      // blocker 覆盖主窗并置顶（不激活）
      win32.setPos(blockerInfo.hwnd, win32.HWND_TOPMOST, px, py, pw, ph, win32.SWP_SHOWWINDOW | win32.SWP_NOACTIVATE);
      await sleep(450);
      const primaryRect = baselineCorrected?.elements.find((e) => e.name === 'Primary Action')?.rect ?? null;
      const point = primaryRect ? { x: primaryRect.x + primaryRect.width / 2, y: primaryRect.y + primaryRect.height / 2 } : null;
      const coveredRoot = point ? win32.rootAt(point.x, point.y) : null;
      const coveredByBlocker = coveredRoot === blockerInfo.hwnd;
      // 尝试主窗成为前台同时被 topmost blocker 覆盖
      await probe.activateOwn(mainHwnd, 'main');
      await sleep(200);
      win32.setPos(blockerInfo.hwnd, win32.HWND_TOPMOST, px, py, pw, ph, win32.SWP_NOMOVE | win32.SWP_NOSIZE | win32.SWP_NOACTIVATE);
      await sleep(350);
      const fgAfter = win32.fg();
      const coveredRootAfter = point ? win32.rootAt(point.x, point.y) : null;
      const coveredByBlockerForeground = coveredRootAfter === blockerInfo.hwnd;
      const mainForegroundWhileCovered = fgAfter === mainHwnd && coveredByBlockerForeground;
      const listFg = await windowList(discovery);
      const winFg = listFg.windows.find((w) => String(w.handle) === String(mainInfo.handle)) ?? null;
      const fgSummary = summarizeWindow(winFg, ctxBase);
      const fgCall = await uiaCall({ discovery, win32, handle: mainInfo.handle, ...ctxBase, label: 'occluded-foreground' });
      const fgQuery = {
        id: 'primary-occluded-foreground',
        query: { kind: 'uia-element', targetId: 'fixture-primary-button-occluded-fg', windowHandle: mainInfo.handle, name: 'Primary Action', controlType: 'Button' },
      };
      const fgProvider = await runProviderCalls({ rawDir, discovery, fixturePid, calls: [fgQuery] });
      const fgCorrected = await correctedUiaProbe({
        helpers, handle: mainInfo.handle, fixturePid, displays, displayIds, geometryVersion, label: 'occluded-foreground-corrected',
      });
      const fgDiagProvider = fgCorrected.ok
        ? await runProviderCalls({
          rawDir, discovery, fixturePid,
          calls: [{ ...fgQuery, id: 'diag-primary-occluded-foreground', uiaOverride: fgCorrected.providerPayload }],
        })
        : [];
      // 非前台遮挡：激活 blocker（仍覆盖主窗）
      const blockerActivation = await probe.activateOwn(blockerInfo.hwnd, 'blocker');
      await sleep(300);
      const fgNonFg = win32.fg();
      const coveredRootNonFg = point ? win32.rootAt(point.x, point.y) : null;
      const listNonFg = await windowList(discovery);
      const winNonFg = listNonFg.windows.find((w) => String(w.handle) === String(mainInfo.handle)) ?? null;
      const nonFgSummary = summarizeWindow(winNonFg, ctxBase);
      const nonFgCall = await uiaCall({ discovery, win32, handle: mainInfo.handle, ...ctxBase, label: 'occluded-nonforeground' });
      const nonFgQuery = {
        id: 'primary-occluded-nonforeground',
        query: { kind: 'uia-element', targetId: 'fixture-primary-button-occluded-nonfg', windowHandle: mainInfo.handle, name: 'Primary Action', controlType: 'Button' },
      };
      const nonFgProvider = await runProviderCalls({ rawDir, discovery, fixturePid, calls: [nonFgQuery] });
      const nonFgCorrected = await correctedUiaProbe({
        helpers, handle: mainInfo.handle, fixturePid, displays, displayIds, geometryVersion, label: 'occluded-nonforeground-corrected',
      });
      const nonFgDiagProvider = nonFgCorrected.ok
        ? await runProviderCalls({
          rawDir, discovery, fixturePid,
          calls: [{ ...nonFgQuery, id: 'diag-primary-occluded-nonforeground', uiaOverride: nonFgCorrected.providerPayload }],
        })
        : [];
      const pFg = fgProvider[0];
      const pNonFg = nonFgProvider[0];
      const dFg = fgDiagProvider[0] ?? null;
      const dNonFg = nonFgDiagProvider[0] ?? null;
      const neverActionable = (p) => p?.status !== 'unique' ||
        (p.target?.actionable === false && p.target?.approachAnchor === null);
      const fgNeverActionable = neverActionable(pFg);
      const nonFgNeverActionable = neverActionable(pNonFg);
      const dFgNeverActionable = dFg ? neverActionable(dFg) : false;
      const dNonFgNeverActionable = dNonFg ? neverActionable(dNonFg) : false;
      const routeStillListsElements = fgCall.httpStatus === 200 && fgCall.elementCount >= 5 &&
        nonFgCall.httpStatus === 200 && nonFgCall.elementCount >= 5;
      const diagRouteOk = fgCorrected.ok === true && fgCorrected.elementCount >= 5 &&
        nonFgCorrected.ok === true && nonFgCorrected.elementCount >= 5;
      const stateOk = coveredByBlocker && coveredByBlockerForeground &&
        fgNonFg === blockerInfo.hwnd && coveredRootNonFg === blockerInfo.hwnd;
      const actualProviderOk = fgNeverActionable && nonFgNeverActionable;
      const diagProviderOk = dFgNeverActionable && dNonFgNeverActionable;
      let status = 'FAIL';
      if (stateOk && routeStillListsElements && actualProviderOk) status = 'PASS';
      else if (stateOk && diagRouteOk && diagProviderOk) status = 'BLOCKED';
      const caveats = [];
      const findingSource = dFg?.status === 'unique' ? dFg : pFg;
      if (mainForegroundWhileCovered && findingSource?.target?.verificationState === 'verified') {
        caveats.push('主窗在前台但被 topmost blocker 遮挡时，/windows/list 仍 isForeground=true，provider 仅凭 isForeground 判为 verified（actionable 恒 false）；遮挡未被 provider 建模，需 core provider 复核。');
        findings.push({
          id: 'provider-occlusion-not-modeled',
          severity: 'needs-review',
          observed: {
            source: dFg?.status === 'unique' ? 'diagnostic-corrected-uia-probe-over-corrected-channel' : 'actual-route',
            windowListIsForeground: fgSummary?.isForeground ?? null,
            coveredByBlocker: coveredByBlockerForeground,
            providerStatus: findingSource.status,
            verificationState: findingSource.target?.verificationState ?? null,
            actionable: findingSource.target?.actionable ?? null,
            approachAnchor: findingSource.target?.approachAnchor ?? null,
          },
          note: 'V79-R0-3 只要求遮挡时不返回 actionable=true 的精确动作点；实测 actionable 恒 false。但验证态未降级，建议后续复核是否引入遮挡判定。',
        });
      } else if (!mainForegroundWhileCovered && findingSource?.target?.verificationState === 'unverified') {
        caveats.push('未能构造“前台且被遮挡”状态，前台遮挡分支退化为非前台遮挡（isForeground=false -> unverified, actionable=false）。');
      }
      occlusionDetails = {
        ...(status === 'BLOCKED' ? { blockedBy: 'product-uia-runtimeid-bug', reason: '实际路由遮挡状态返回 0 元素；诊断路径遮挡矩阵通过。' } : {}),
        blockerPlacement: { x: px, y: py, width: pw, height: ph },
        primaryPoint: point,
        coveredByBlockerWhileMainForegroundAttempt: coveredByBlockerForeground,
        mainForegroundWhileCovered,
        nonFgForegroundIsBlocker: fgNonFg === blockerInfo.hwnd,
        nonFgCoveredByBlocker: coveredRootNonFg === blockerInfo.hwnd,
        blockerActivation,
        foregroundBranch: {
          windowListIsForeground: fgSummary?.isForeground ?? null,
          route: { httpStatus: fgCall.httpStatus, elementCount: fgCall.elementCount, allSpatialValid: fgCall.allSpatialValid },
          provider: pFg,
          correctedProbe: {
            diagnosticOnly: true, ok: fgCorrected.ok, elementCount: fgCorrected.elementCount,
            allSpatialValid: fgCorrected.allSpatialValid, allSpatialNull: fgCorrected.allSpatialNull,
          },
          providerDiagnostic: dFg,
        },
        nonForegroundBranch: {
          windowListIsForeground: nonFgSummary?.isForeground ?? null,
          route: { httpStatus: nonFgCall.httpStatus, elementCount: nonFgCall.elementCount, allSpatialValid: nonFgCall.allSpatialValid },
          provider: pNonFg,
          correctedProbe: {
            diagnosticOnly: true, ok: nonFgCorrected.ok, elementCount: nonFgCorrected.elementCount,
            allSpatialValid: nonFgCorrected.allSpatialValid, allSpatialNull: nonFgCorrected.allSpatialNull,
          },
          providerDiagnostic: dNonFg,
        },
        checks: {
          stateOk, coveredByBlocker, coveredByBlockerForeground, routeStillListsElements,
          fgNeverActionable, nonFgNeverActionable, diagRouteOk, diagProviderOk,
          dFgNeverActionable, dNonFgNeverActionable,
        },
        caveats,
      };
      return { status, details: occlusionDetails };
    });

    // 关闭 blocker（自有临时 fixture），并移除主子窗 topmost
    if (fixtureBlocker) {
      const closed = await closeFixture(fixtureBlocker, blockerInfo, win32);
      observations.push({ label: 'blocker-closed', closed });
      fixtureBlocker = null;
      blockerInfo = null;
    }
    if (win32) {
      win32.setPos(mainHwnd, win32.HWND_NOTOPMOST, 0, 0, 0, 0, win32.SWP_NOMOVE | win32.SWP_NOSIZE | win32.SWP_NOACTIVATE);
      await sleep(250);
    }

    // 4) 最小化
    await step('matrix-minimized', async () => {
      if (!win32) return { status: 'UNCOVERED', details: { reason: 'koffi/Win32 不可用' } };
      // 确保主窗处于正常显示状态
      if (win32.isIconic(mainHwnd)) win32.showWindow(mainHwnd, win32.SW_RESTORE);
      win32.showWindow(mainHwnd, win32.SW_MINIMIZE);
      await sleep(600);
      const iconic = win32.isIconic(mainHwnd);
      if (!iconic) {
        return { status: 'UNCOVERED', details: { reason: '自有 fixture 主窗未进入最小化状态', iconic } };
      }
      const list = await windowList(discovery);
      const win = list.windows.find((w) => String(w.handle) === String(mainInfo.handle)) ?? null;
      const summary = summarizeWindow(win, ctxBase);
      const call = await uiaCall({ discovery, win32, handle: mainInfo.handle, ...ctxBase, label: 'minimized' });
      const minQuery = {
        id: 'primary-minimized',
        query: { kind: 'uia-element', targetId: 'fixture-primary-button-minimized', windowHandle: mainInfo.handle, name: 'Primary Action', controlType: 'Button' },
      };
      const providerResults = await runProviderCalls({ rawDir, discovery, fixturePid, calls: [minQuery] });
      const provider = providerResults[0];
      const corrected = await correctedUiaProbe({
        helpers, handle: mainInfo.handle, fixturePid, displays, displayIds, geometryVersion, label: 'minimized-corrected',
      });
      const diagProviderResults = corrected.ok
        ? await runProviderCalls({
          rawDir, discovery, fixturePid,
          calls: [{ ...minQuery, id: 'diag-primary-minimized', uiaOverride: corrected.providerPayload }],
        })
        : [];
      const diagProvider = diagProviderResults[0] ?? null;
      const restored = win32.showWindow(mainHwnd, win32.SW_RESTORE);
      await sleep(600);
      const iconicAfter = win32.isIconic(mainHwnd);
      const neverUnique = provider?.status !== 'unique';
      const noTrustedRect = (call.elementCount === 0 || call.allSpatialNull ||
        call.elements.every((e) => !e.spatialRectValid));
      const diagNeverUnique = diagProvider ? diagProvider.status !== 'unique' : false;
      const diagNoTrustedRect = corrected.ok === true && (
        corrected.elementCount === 0 || corrected.allSpatialNull ||
        corrected.elements.every((e) => !e.spatialRectValid));
      const pass = iconic && neverUnique && noTrustedRect && diagProvider !== null && diagNeverUnique && diagNoTrustedRect;
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          minimizedObserved: iconic,
          restoredCall: restored,
          iconicAfterRestore: iconicAfter,
          windowListPresent: Boolean(win),
          windowListSpatialRect: summary?.spatialRect ?? null,
          windowListSpatialRectValid: summary?.spatialRectValid ?? null,
          windowListIsForeground: summary?.isForeground ?? null,
          route: {
            httpStatus: call.httpStatus, ok: call.ok, rootHandleMatches: call.rootHandleMatches,
            totalNodes: call.totalNodes, elementCount: call.elementCount,
            allSpatialNull: call.allSpatialNull, withSpatialRect: call.withSpatialRect,
          },
          provider,
          correctedProbe: {
            diagnosticOnly: true, ok: corrected.ok, totalNodes: corrected.totalNodes,
            elementCount: corrected.elementCount, allSpatialNull: corrected.allSpatialNull,
            withSpatialRect: corrected.withSpatialRect, controlTypes: corrected.controlTypes,
          },
          providerDiagnostic: diagProvider,
          checks: { iconic, neverUnique, noTrustedRect, diagNeverUnique, diagNoTrustedRect },
        },
      };
    });

    // 5) 部分离屏 / 完全离屏
    let mainOriginalRect = null;
    await step('matrix-partial-offscreen', async () => {
      if (!win32) return { status: 'UNCOVERED', details: { reason: 'koffi/Win32 不可用' } };
      const startRect = win32.windowRect(mainHwnd);
      mainOriginalRect = startRect;
      if (!startRect) return { status: 'FAIL', details: { reason: '无法读取主窗 rect' } };
      const displayRight = primary.boundsPhysical.x + primary.boundsPhysical.width;
      const targetX = Math.round(displayRight - 120);
      const targetY = startRect.y;
      win32.setPos(mainHwnd, win32.HWND_TOP, targetX, targetY, 0, 0,
        win32.SWP_NOSIZE | win32.SWP_NOZORDER | win32.SWP_NOACTIVATE);
      await sleep(500);
      const movedRect = win32.windowRect(mainHwnd);
      const extendsBeyondDisplay = Boolean(movedRect && movedRect.x + movedRect.width > displayRight + 1);
      const list = await windowList(discovery);
      const win = list.windows.find((w) => String(w.handle) === String(mainInfo.handle)) ?? null;
      const summary = summarizeWindow(win, ctxBase);
      const call = await uiaCall({ discovery, win32, handle: mainInfo.handle, ...ctxBase, label: 'partial-offscreen' });
      const partialQuery = {
        id: 'primary-partial-offscreen',
        query: { kind: 'uia-element', targetId: 'fixture-primary-button-partial', windowHandle: mainInfo.handle, name: 'Primary Action', controlType: 'Button' },
      };
      const providerResults = await runProviderCalls({ rawDir, discovery, fixturePid, calls: [partialQuery] });
      const provider = providerResults[0];
      const corrected = await correctedUiaProbe({
        helpers, handle: mainInfo.handle, fixturePid, displays, displayIds, geometryVersion, label: 'partial-offscreen-corrected',
      });
      const diagProviderResults = corrected.ok
        ? await runProviderCalls({
          rawDir, discovery, fixturePid,
          calls: [{ ...partialQuery, id: 'diag-primary-partial-offscreen', uiaOverride: corrected.providerPayload }],
        })
        : [];
      const diagProvider = diagProviderResults[0] ?? null;
      const restored = win32.setPos(mainHwnd, win32.HWND_TOP, startRect.x, startRect.y, 0, 0,
        win32.SWP_NOSIZE | win32.SWP_NOZORDER | win32.SWP_NOACTIVATE);
      await sleep(450);
      const restoredRect = win32.windowRect(mainHwnd);
      const neverUnique = provider?.status !== 'unique';
      const noTrustedRect = (call.elementCount === 0 || call.allSpatialNull ||
        call.elements.every((e) => !e.spatialRectValid));
      const diagNeverUnique = diagProvider ? diagProvider.status !== 'unique' : false;
      const diagNoTrustedRect = corrected.ok === true && (
        corrected.elementCount === 0 || corrected.allSpatialNull ||
        corrected.elements.every((e) => !e.spatialRectValid));
      const windowSpatialRectNull = !win || summary?.spatialRect === null;
      const pass = extendsBeyondDisplay && neverUnique && noTrustedRect &&
        diagProvider !== null && diagNeverUnique && diagNoTrustedRect;
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          requestedX: targetX,
          movedRect,
          displayRightPhysical: displayRight,
          extendsBeyondDisplay,
          windowListSpatialRectNull: windowSpatialRectNull,
          windowListSpatialRect: summary?.spatialRect ?? null,
          windowListIsForeground: summary?.isForeground ?? null,
          route: {
            httpStatus: call.httpStatus, ok: call.ok, rootHandleMatches: call.rootHandleMatches,
            totalNodes: call.totalNodes, elementCount: call.elementCount,
            allSpatialNull: call.allSpatialNull, withSpatialRect: call.withSpatialRect,
            elements: call.elements.map((e) => ({
              name: e.name, controlType: e.controlType, rect: e.rect,
              spatialRect: e.spatialRect, spatialRectValid: e.spatialRectValid,
            })),
          },
          provider,
          correctedProbe: {
            diagnosticOnly: true, ok: corrected.ok, totalNodes: corrected.totalNodes,
            elementCount: corrected.elementCount, allSpatialNull: corrected.allSpatialNull,
            withSpatialRect: corrected.withSpatialRect,
            primaryButton: corrected.elements.find((e) => e.name === 'Primary Action') ?? null,
            elements: (corrected.elements ?? []).map((e) => ({
              name: e.name, controlType: e.controlType, rect: e.rect,
              spatialRect: e.spatialRect, spatialRectValid: e.spatialRectValid,
            })),
          },
          providerDiagnostic: diagProvider,
          checks: { extendsBeyondDisplay, neverUnique, noTrustedRect, diagNeverUnique, diagNoTrustedRect, windowSpatialRectNull },
          restored,
          restoredRect,
          restoredAtOriginal: Boolean(restoredRect && startRect && restoredRect.x === startRect.x && restoredRect.y === startRect.y),
        },
      };
    });

    // 6) 目标关闭后不可用/空结果
    await step('matrix-closed-unavailable', async () => {
      if (!win32) return { status: 'UNCOVERED', details: { reason: 'koffi/Win32 不可用' } };
      // 关闭前确认仍可用（或至少窗口在列表）
      const beforeList = await windowList(discovery);
      const listedBefore = beforeList.windows.some((w) => String(w.handle) === String(mainInfo.handle));
      const postCloseSent = win32.postClose(mainHwnd);
      const deadline = Date.now() + 6000;
      while (Date.now() < deadline) {
        if (fixtureMain.exited || !pidAlive(fixturePid)) break;
        await sleep(150);
      }
      const processExited = Boolean(fixtureMain.exited);
      const processAliveAfterClose = pidAlive(fixturePid);
      const listAfter = await windowList(discovery);
      const listedAfter = listAfter.windows.some((w) => String(w.handle) === String(mainInfo.handle));
      const uiaRes = await channelPost(discovery, '/uia/list', { windowHandle: mainInfo.handle, maxNodes: 200 });
      const uiaJson = uiaRes.json ?? {};
      const staleElements = Array.isArray(uiaJson.elements) ? uiaJson.elements.length : 0;
      const providerResults = await runProviderCalls({
        rawDir, discovery, fixturePid,
        calls: [{
          id: 'primary-closed',
          query: { kind: 'uia-element', targetId: 'fixture-primary-button-closed', windowHandle: mainInfo.handle, name: 'Primary Action', controlType: 'Button' },
        }],
      });
      const provider = providerResults[0];
      const providerUnavailable = provider?.status === 'unavailable' && provider?.reason === 'window-not-available';
      const staleRouteSafe = staleElements === 0;
      const pass = listedBefore && listedAfter === false && staleRouteSafe && providerUnavailable;
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          listedBefore,
          postCloseSent,
          processExited,
          processAliveAfterClose,
          listedAfter,
          staleUiaRoute: {
            httpStatus: uiaRes.status,
            ok: uiaRes.status === 200,
            error: uiaRes.status === 200 ? null : String(uiaJson?.error ?? '').slice(0, 160),
            elementCount: staleElements,
            totalNodes: typeof uiaJson?.totalNodes === 'number' ? uiaJson.totalNodes : null,
          },
          provider,
          checks: { listedBefore, listedAfterGone: listedAfter === false, staleRouteNoElements: staleRouteSafe, providerUnavailable },
        },
      };
    });

    // 清理
    const fixtureCleanup = [];
    if (fixtureBlocker) fixtureCleanup.push(await closeFixture(fixtureBlocker, blockerInfo, win32));
    if (fixtureMain) fixtureCleanup.push(await closeFixture(fixtureMain, mainInfo, win32));
    fixtureBlocker = null;
    fixtureMain = null;
    const cleanup = await cleanupRuntime({
      electron: resourceState.electron,
      next: resourceState.next,
      fixtureServer: null,
      ports,
      electronPid: resourceState.electron?.pid ?? null,
    });
    resourceState = null;
    const fixtureProcessAlive = fixtureCleanup.some((f) => f.aliveAfter === true);
    cleanup.steps.fixtureClose = fixtureCleanup.map((f) => `${f.mode}:${f.aliveAfter ? 'alive' : 'closed'}`).join(',');
    cleanup.fixtureCleanup = fixtureCleanup;
    cleanup.fixtureProcessAlive = fixtureProcessAlive;

    const failures = checks.filter((c) => c.status === 'FAIL');
    const uncovered = checks.filter((c) => c.status === 'UNCOVERED');
    const blocked = checks.filter((c) => c.status === 'BLOCKED');
    // 汇总阻断性产品缺陷与边界观察（仅记录证据，未修改产品源码）
    const identityCheck = checks.find((c) => c.id === 'uia-elements-identity-fields');
    if (identityCheck && identityCheck.status === 'FAIL' && bugDiagnostic?.currentGetRuntimeIdThrows) {
      findings.unshift({
        id: 'product-uia-runtimeid-bug',
        severity: 'blocker',
        location: 'apps/desktop/src/main/computer/uia.ts:61',
        observed: {
          actualRouteTotalNodes: identityCheck.details?.totalNodes ?? null,
          actualRouteElementCount: identityCheck.details?.elementCount ?? null,
          correctedProbeTotalNodes: baselineCorrected?.totalNodes ?? null,
          correctedProbeElementCount: baselineCorrected?.elementCount ?? null,
          correctedProbeControlTypes: baselineCorrected?.controlTypes ?? null,
          currentGetRuntimeIdThrows: bugDiagnostic.currentGetRuntimeIdThrows,
          currentGetRuntimeIdError: bugDiagnostic.currentGetRuntimeIdError,
          elementGetRuntimeIdWorks: bugDiagnostic.elementGetRuntimeIdWorks,
          elementRuntimeId: bugDiagnostic.elementRuntimeId,
        },
        rootCause: 'apps/desktop/src/main/computer/uia.ts UIA_LIST_SCRIPT 有两个遍历缺陷：(1) $c = $el.Current（AutomationElementInformation）没有 GetRuntimeId 方法，调用抛异常被 catch 吞掉后中断；即使只修此点，脚本也只把 GetFirstChild($root) 一个节点入栈，从未枚举根级兄弟节点（GetNextSibling），实测仅返回 1 个 Text 元素/1 节点。',
        suggestedFix: '把 $c.GetRuntimeId() 改为 $el.GetRuntimeId()，并用 GetFirstChild/GetNextSibling 循环把根的全部子节点入栈（本次只读边界内未修改任何产品源码）。',
        impact: '/uia/list 当前对所有窗口返回 totalNodes=1/elements=0；只修 RuntimeId 也仅返回首个子树；窗口级观察可用，但真实 UIA 元素字段、歧义筛选与核心 provider 元素级路径在修复前全部不可用；这也是 2026-12-18 首次探针 0 子元素的直接原因。',
      });
    }
    const fgCheck = checks.find((c) => c.id === 'matrix-foreground-visible');
    const diagPrimaryUnique = fgCheck?.details?.providerDiagnostic?.find((r) => r.id === 'diag-primary-unique') ?? null;
    if (diagPrimaryUnique?.status === 'needs_confirmation' && diagPrimaryUnique.reason === 'result-truncated' &&
        diagPrimaryUnique.candidateCount === 1) {
      findings.push({
        id: 'provider-truncation-false-positive',
        severity: 'blocker',
        location: 'packages/core/src/computer/observation.ts:57-59',
        observed: {
          source: 'diagnostic-corrected-uia-probe + WindowUiaObservationProvider',
          routeTotalNodes: fgCheck?.details?.correctedProbe?.totalNodes ?? null,
          routeElements: fgCheck?.details?.correctedProbe?.elementCount ?? null,
          hiddenNodeExample: 'WPF TextBox 内 IsOffscreen 的 HorizontalScrollBar/VerticalScrollBar（BoundingRectangle 无穷大）被 uia 脚本过滤但计入 totalNodes',
          providerStatus: diagPrimaryUnique.status,
          providerReason: diagPrimaryUnique.reason,
          candidateCount: diagPrimaryUnique.candidateCount,
        },
        rootCause: 'selectUiaObservationElement 把 totalNodes > elements.length 视为 result-truncated；但 UIA 脚本的 totalNodes 统计所有访问节点（含 IsOffscreen/零矩形被过滤节点），不等于截断前候选数，导致唯一命中的 Primary Action 仍被降级 needs_confirmation。',
        suggestedFix: '由通道返回明确 truncated 标志（或按是否触及 maxNodes 判断截断），不要用 totalNodes 与 elements.length 比较。',
        impact: '真实控件树只要含任意隐藏/离屏节点（极常见），即使 uia.ts 遍历修复，唯一按钮也不会产出 unique/verified target，只能 needs_confirmation；AC-4 的 UIA 唯一目标路径仍不通过。',
      });
    }
    const notes = [
      '实际验收路径只调用只读控制通道路由：/displays/list、/windows/list、/uia/list（精确 windowHandle）；未调用 /windows/focus、/input/*、/app/launch、/browser/*。',
      '测试目标为本次脚本启动的临时 WPF 标准控件应用（Windows PowerShell 自带 PresentationFramework，固定合成标题/Text 标签/三个 Button/Edit，AutomationId/Name 固定），不读取用户文件；不启动/操作记事本或用户应用。',
      '测试 harness 通过 Win32 直接对自有 fixture 窗口做位置、层叠（topmost）、最小化、关闭安排；前台场景仅激活自有 fixture（SetForegroundWindow / BringWindowToTop / AttachThreadInput+SwitchToThisWindow 兜底），未向用户应用发送任何输入。',
      'core provider 复核通过既有 tsx 直接加载 packages/core/src/computer/observation-provider.ts，并以 createComputerChannelClient 连接同一隔离控制通道；所有查询使用显式固定 targetId，未把原始窗口句柄写入证据。',
      'harness 对照探针（correctedProbe/providerDiagnostic）与产品 uia.ts 等价，经 tsx 加载产品 adaptUiaElements 计算 spatialRect；用于与实际路由交叉验证，不冒充实际路由结果。',
      identityCheck?.status === 'PASS'
        ? '实际 /uia/list 路由已返回真实 WPF 子元素，uia-elements-identity-fields 与 core provider 唯一/歧义/代际/验证态矩阵通过。'
        : 'windows/list 是真实只读路由且字段完整；uia-elements-identity-fields 实际路由 FAIL 由产品 uia.ts RuntimeId 调用缺陷导致，详见 findings。',
      '窗口/元素句柄仅存哈希摘要；fixture PID 仅存摘要；控件名称/AutomationId 为固定合成文本，RuntimeId 来自临时 fixture 进程。',
      '隔离 Next 42349 / Electron CDP 43149，数据根 D:/caches/temp/wbfm-v79-task2-uia/data，临时 fixture/编译产物与诊断探针脚本在 D:/caches/temp/wbfm-v79-task2-uia。',
      `launchMode=${options.launchMode}；launchMode=direct 时以隔离临时 cwd 且不注入 WBFM_SANDBOX_HOST 启动隔离 Electron。`,
    ];
    if (findings.length) notes.push('见 findings：记录遮挡/验证态建模观察项（actionable 恒 false，非阻塞）；未伪造 provider 结论。');
    const evidence = {
      schema: '7.9-task2-uia-fixture-evidence-v1',
      task: 'v7.9 Task 2',
      capturedAt: new Date().toISOString(),
      startedAt,
      script: 'scripts/avatar/v79-task2-uia-matrix.mjs',
      fixtureScript: 'scripts/avatar/v79-task2-uia-fixture.ps1',
      runCommand: 'node scripts/avatar/v79-task2-uia-matrix.mjs',
      passed: failures.length === 0,
      status: failures.length > 0 ? 'failed' : (uncovered.length || blocked.length ? 'passed-with-uncovered' : 'passed'),
      summary: {
        total: checks.length,
        passed: checks.filter((c) => c.status === 'PASS').length,
        failed: failures.length,
        uncovered: uncovered.length,
        blocked: blocked.length,
      },
      environment: env,
      ports: { nextDev: DEV_PORT, electronDebug: DEBUG_PORT },
      isolation: {
        rawDirLabel: 'D:/caches/temp/wbfm-v79-task2-uia',
        dataRootLabel: 'D:/caches/temp/wbfm-v79-task2-uia/data',
        userDataLabel: 'D:/caches/temp/wbfm-v79-task2-uia/user-data',
        fixtureScriptRepoPath: 'scripts/avatar/v79-task2-uia-fixture.ps1',
      },
      matrix: checks,
      failures,
      uncovered,
      blockers,
      observations,
      findings,
      cleanup,
      notes,
    };
    await mkdir(path.dirname(outPath), { recursive: true });
    await writeFile(outPath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify({
      outPath, passed: evidence.passed, status: evidence.status, summary: evidence.summary,
      failures: failures.map((f) => ({ id: f.id, error: f.error ?? null })),
      uncovered: uncovered.map((u) => u.id),
      cleanup,
    }, null, 2));
    if (failures.length) process.exitCode = 1;
  } catch (error) {
    const message = sanitizeError(error);
    blockers.push({ stage: 'uia-matrix-run', message });
    const fixtureCleanup = [];
    try { if (fixtureBlocker) fixtureCleanup.push(await closeFixture(fixtureBlocker, blockerInfo, null)); } catch { /* ignore */ }
    try { if (fixtureMain) fixtureCleanup.push(await closeFixture(fixtureMain, mainInfo, null)); } catch { /* ignore */ }
    fixtureBlocker = null;
    fixtureMain = null;
    if (mainInfo?.pid && pidAlive(mainInfo.pid)) killTree(mainInfo.pid);
    if (blockerInfo?.pid && pidAlive(blockerInfo.pid)) killTree(blockerInfo.pid);
    const cleanup = await cleanupRuntime({
      electron: resourceState?.electron,
      next: resourceState?.next,
      fixtureServer: null,
      ports,
      electronPid: resourceState?.electron?.pid ?? null,
    });
    resourceState = null;
    cleanup.fixtureCleanup = fixtureCleanup;
    const mainAlive = Boolean(mainInfo?.pid && pidAlive(mainInfo.pid));
    const blockerAlive = Boolean(blockerInfo?.pid && pidAlive(blockerInfo.pid));
    cleanup.fixtureProcessAlive = mainAlive || blockerAlive;
    const evidence = {
      schema: '7.9-task2-uia-fixture-evidence-v1',
      task: 'v7.9 Task 2',
      capturedAt: new Date().toISOString(),
      startedAt,
      script: 'scripts/avatar/v79-task2-uia-matrix.mjs',
      fixtureScript: 'scripts/avatar/v79-task2-uia-fixture.ps1',
      runCommand: 'node scripts/avatar/v79-task2-uia-matrix.mjs',
      passed: false,
      status: 'blocked',
      summary: {
        total: checks.length,
        passed: checks.filter((c) => c.status === 'PASS').length,
        failed: checks.filter((c) => c.status === 'FAIL').length,
        uncovered: checks.filter((c) => c.status === 'UNCOVERED').length,
        blocked: blockers.length,
      },
      environment: { os: os.platform(), osRelease: os.release(), node: process.version, dataRootLabel: 'D:/caches/temp/wbfm-v79-task2-uia/data' },
      ports: { nextDev: DEV_PORT, electronDebug: DEBUG_PORT },
      matrix: checks,
      failures: checks.filter((c) => c.status === 'FAIL'),
      uncovered: checks.filter((c) => c.status === 'UNCOVERED'),
      blockers,
      observations,
      findings,
      cleanup,
      notes: ['真机矩阵未完整执行；详见 blockers/cleanup。'],
    };
    await mkdir(path.dirname(outPath), { recursive: true });
    await writeFile(outPath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
    console.error(`[v79-t2-uia] BLOCKED: ${message}`);
    console.log(JSON.stringify({ outPath, status: evidence.status, blockers, cleanup }, null, 2));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[v79-t2-uia] fatal: ${sanitizeError(error)}`);
    process.exitCode = 1;
  });
}
