/**
 * v7.9 Task 6 T6-4 AC-7 视觉证据采集（最新 HEAD 截图 + 帧序列走查录屏）。
 *
 * 目的：针对 AC-7 预评 3/3 的“目标可理解性/指向一致性”缺口，在当前 HEAD 的真实隔离 Electron +
 * 真实只读 WPF fixture + 真实全屏 overlay + 真实 pet 窗口上采集视觉证据包（交用户主观评分用）。
 *
 * 采集与脱敏边界：
 * - 不使用桌面整屏截图（避免采集用户桌面/其他应用）；仅捕获本工装自有窗口：
 *   1) 自有 WPF fixture：置顶后按窗口物理矩形 CopyFromScreen 裁剪（区域仅覆盖自有 fixture）；
 *   2) 隔离 Electron pet 窗口：page.screenshot({omitBackground:true, scale:'device'})；
 *   3) 隔离 Electron 全屏 overlay 窗口：overlay page 截图（透明 PNG），按显示几何叠放；
 *   4) PowerShell System.Drawing 把自有窗口按真实屏幕物理坐标合成到中性背景画布（2560×1600），
 *      不包含任何用户桌面内容；可选用 ffmpeg 把帧序列编码为 MP4 走查录屏（非实时桌面录屏）。
 * - 隔离运行：独立 Next dev 42359 / Electron CDP 43159 / 数据根 D:/caches/temp/wbfm-v79-task6-ac7-visual；
 *   不改 hosts/依赖/ACL/系统环境；不操作用户应用。
 * - 只读边界：桌面控制通道只调用 /displays/list、/windows/list、/uia/list；桌宠命令仅 /pet/status、/pet/command 白名单；
 *   渲染层按钮点击仅 CDP Input.dispatchMouseEvent 注入 pet 窗口自身页面坐标，不向目标应用发送输入。
 * - Next dev-only 浮层 nextjs-portal 在隔离 pet 页由工装置 display:none（不修改产品代码；生产构建不存在该浮层）。
 * - 本脚本/证据包不是用户 AC-7 最终评分或录屏；AC-7 仍待用户按 ac7-review-packet.md 填写四维评分与用户录屏。
 *
 * 用法（运行前先 pnpm --filter @wbfm/shared build 与 pnpm --filter @wbfm/desktop build）：
 *   node scripts/avatar/v79-task6-ac7-visual-capture.mjs
 *     [--out=docs/plan/archive/v7/v7.9/evidence/ac7-visual-capture-20261220.json]
 *     [--raw-dir=D:/caches/temp/wbfm-v79-task6-ac7-visual]
 */
/* global globalThis, document, location, window, getComputedStyle, requestAnimationFrame */
import { createHash, randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { _electron as electronLauncher } from 'playwright';
import {
  DESKTOP_DIR, ELECTRON_EXE, REPO_ROOT, cleanupRuntime, channelPost, killTree, parseCliArgs,
  pidAlive, prepareIsolatedData, requirePortsFree, round, sanitizeError, sleep, startNextDev,
  waitForDiscovery,
} from './v79-isolated-runtime.mjs';
import { task7MainPatch } from './locomotion/v78-task7-probes.mjs';

const DEV_PORT = 42359;
const DEBUG_PORT = 43159;
const DEFAULT_RAW_DIR = 'D:/caches/temp/wbfm-v79-task6-ac7-visual';
const DEFAULT_OUT = 'docs/plan/archive/v7/v7.9/evidence/ac7-visual-capture-20261220.json';
const FRAMES_DIRNAME = 'ac7-visual-20261220';
const FIXTURE_SCRIPT = path.join(REPO_ROOT, 'scripts', 'avatar', 'v79-task2-uia-fixture.ps1');
const MODEL_ID = 'vrm:builtin:feibi';
const READ_ONLY_CHANNEL_ROUTES = new Set(['/displays/list', '/windows/list', '/uia/list']);
const PET_ROUTES = new Set(['/pet/status', '/pet/command']);
const FORBIDDEN_ROUTES = new Set([
  '/windows/focus', '/input/mouse-move', '/input/mouse-click', '/input/mouse-scroll',
  '/input/keyboard-type', '/input/keyboard-press', '/app/launch',
  '/browser/open', '/browser/read', '/browser/snapshot', '/browser/click', '/browser/type', '/browser/close',
  '/screen/snapshot',
]);

const CAPTURE_CROP_PS1 = `Add-Type -AssemblyName System.Drawing
$in = Get-Content -Raw -Encoding UTF8 $args[0] | ConvertFrom-Json
$bmp = New-Object System.Drawing.Bitmap ([int]$in.width), ([int]$in.height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen([int]$in.x, [int]$in.y, 0, 0, (New-Object System.Drawing.Size ([int]$in.width), ([int]$in.height)))
$g.Dispose()
$bmp.Save([string]$in.out, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
`;

const COMPOSE_FRAME_PS1 = `Add-Type -AssemblyName System.Drawing
$job = Get-Content -Raw -Encoding UTF8 $args[0] | ConvertFrom-Json
$bmp = New-Object System.Drawing.Bitmap ([int]$job.width), ([int]$job.height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$bg = [System.Drawing.ColorTranslator]::FromHtml([string]$job.bg)
$g.Clear($bg)
$gridPen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(14,148,163,184)), 1
for ($x = 0; $x -lt $job.width; $x += 160) { $g.DrawLine($gridPen, $x, 0, $x, $job.height) }
for ($y = 0; $y -lt $job.height; $y += 160) { $g.DrawLine($gridPen, 0, $y, $job.width, $y) }
$bar = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(238,10,15,30))
$g.FillRectangle($bar, 0, 0, [int]$job.width, 100)
$titleFont = New-Object System.Drawing.Font('Microsoft YaHei', 30, [System.Drawing.FontStyle]::Bold)
$subFont = New-Object System.Drawing.Font('Microsoft YaHei', 19, [System.Drawing.FontStyle]::Regular)
$white = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(248,250,252))
$muted = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(186,200,218))
$g.DrawString([string]$job.title, $titleFont, $white, 24, 10)
$g.DrawString([string]$job.subtitle, $subFont, $muted, 24, 56)
foreach ($im in $job.images) {
  $img = [System.Drawing.Image]::FromFile([string]$im.path)
  $g.DrawImage($img, [int]$im.x, [int]$im.y, [int]$im.w, [int]$im.h)
  $img.Dispose()
}
$bmp.Save([string]$job.out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
`;

function currentHeadShort() {
  try {
    const out = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true });
    return out.status === 0 ? String(out.stdout).trim() : null;
  } catch { return null; }
}
function digestHandle(handle) {
  if (handle === undefined || handle === null || handle === '') return null;
  return `hwnd:${createHash('sha256').update(String(handle)).digest('hex').slice(0, 12)}`;
}
function rectValid(rect) {
  return Boolean(rect && typeof rect === 'object' &&
    [rect.x, rect.y, rect.width, rect.height].every((n) => typeof n === 'number' && Number.isFinite(n)) &&
    rect.width > 0 && rect.height > 0);
}
function roundRect(rect, digits = 3) {
  if (!rect) return null;
  return {
    x: round(rect.x, digits), y: round(rect.y, digits),
    width: round(rect.width, digits), height: round(rect.height, digits),
  };
}
function powershellExe() {
  return `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
}
function runPsFile(scriptPath, args, timeoutMs = 30_000) {
  return spawnSync(powershellExe(), [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, ...args,
  ], { encoding: 'utf8', timeout: timeoutMs, windowsHide: true });
}
function launchFixture({ mode, title, x, y, readyFile, rawDir, label }) {
  if (existsSync(readyFile)) rmSync(readyFile, { force: true });
  const clickLog = `${readyFile}.clicks`;
  if (existsSync(clickLog)) rmSync(clickLog, { force: true });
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
      if (/^\d+$/.test(handle) && Number.isSafeInteger(pid) && pid > 0) return { handle, pid, hwnd: Number(handle) };
    }
    if (fixture.exited) throw new Error(`fixture(${fixture.mode}) 提前退出：code=${fixture.exitCode} stderr=${fixture.stderrTail}`);
    if (Date.now() > deadline) throw new Error(`等待 fixture(${fixture.mode}) 就绪超时`);
    await sleep(150);
  }
}
async function closeFixture(fixture, info, win32) {
  const out = { mode: fixture?.mode ?? null, closedByMessage: false, killed: false, aliveAfter: null };
  if (!fixture) return { ...out, aliveAfter: false };
  if (win32 && info?.hwnd) {
    try { out.closedByMessage = win32.postClose(info.hwnd); } catch { /* ignore */ }
  }
  const deadline = Date.now() + 6000;
  while (Date.now() < deadline) {
    if (!pidAlive(info?.pid) || fixture.exited) break;
    await sleep(150);
  }
  if (pidAlive(info?.pid) || (!fixture.exited && fixture.child?.pid)) {
    try { killTree(fixture.child.pid || info?.pid); } catch { /* ignore */ }
    out.killed = true;
    await sleep(500);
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
    const SetWindowPos = user32.func('bool __stdcall SetWindowPos(uintptr_t h, intptr_t after, int x, int y, int cx, int cy, uint flags)');
    const SetForegroundWindow = user32.func('bool __stdcall SetForegroundWindow(uintptr_t h)');
    const PostMessageW = user32.func('bool __stdcall PostMessageW(uintptr_t h, uint msg, uintptr_t w, intptr_t l)');
    const GetWindowRect = user32.func('bool __stdcall GetWindowRect(uintptr_t h, _Out_ int32_t* rect)');
    const BringWindowToTop = user32.func('bool __stdcall BringWindowToTop(uintptr_t h)');
    const AttachThreadInput = user32.func('bool __stdcall AttachThreadInput(uint32_t attach, uint32_t attachTo, bool on)');
    const SwitchToThisWindow = user32.func('void __stdcall SwitchToThisWindow(uintptr_t h, bool altTab)');
    const GetCurrentThreadId = kernel32.func('uint32_t __stdcall GetCurrentThreadId()');
    const num = (value) => Number(value ?? 0);
    return {
      HWND_TOPMOST: -1,
      HWND_NOTOPMOST: -2,
      HWND_TOP: 0,
      SWP_NOSIZE: 0x0001,
      SWP_NOMOVE: 0x0002,
      SWP_NOZORDER: 0x0004,
      SWP_NOACTIVATE: 0x0010,
      fg: () => num(GetForegroundWindow()),
      windowRect: (h) => {
        const buf = Buffer.alloc(16);
        if (!GetWindowRect(h, buf)) return null;
        const left = buf.readInt32LE(0);
        const top = buf.readInt32LE(4);
        const right = buf.readInt32LE(8);
        const bottom = buf.readInt32LE(12);
        return { x: left, y: top, width: right - left, height: bottom - top };
      },
      setPos: (h, after, x, y, cx, cy, flags) => Boolean(SetWindowPos(h, after, x, y, cx, cy, flags)),
      setForeground: (h) => Boolean(SetForegroundWindow(h)),
      bringToTop: (h) => Boolean(BringWindowToTop(h)),
      switchToWindow: (h) => { try { SwitchToThisWindow(h, true); } catch { /* ignore */ } },
      postClose: (h) => Boolean(PostMessageW(h, 0x0010, 0, 0)),
      threadIdOf: (h) => {
        const buf = Buffer.alloc(4);
        return num(GetWindowThreadProcessId(h, buf));
      },
      currentThreadId: () => num(GetCurrentThreadId()),
      attachThreadInput: (a, b, on) => Boolean(AttachThreadInput(a, b, on)),
    };
  } catch { return null; }
}
function makeForegroundHelper(win32) {
  return {
    activateOwn: async (hwnd) => {
      if (!win32 || !hwnd) return { ok: false, method: 'win32-unavailable', fgDigest: null };
      const before = win32.fg();
      if (before === hwnd) return { ok: true, method: 'already-foreground', fgDigest: digestHandle(before) };
      try { win32.setForeground(hwnd); } catch { /* ignore */ }
      await sleep(220);
      if (win32.fg() === hwnd) return { ok: true, method: 'SetForegroundWindow', fgDigest: digestHandle(win32.fg()) };
      try { win32.bringToTop(hwnd); win32.setForeground(hwnd); await sleep(220); } catch { /* ignore */ }
      if (win32.fg() === hwnd) return { ok: true, method: 'BringWindowToTop+SetForegroundWindow', fgDigest: digestHandle(win32.fg()) };
      try {
        const fgHwnd = win32.fg();
        const fgThread = fgHwnd ? win32.threadIdOf(fgHwnd) : 0;
        const curThread = win32.currentThreadId();
        const attached = Boolean(fgThread && fgThread !== curThread && win32.attachThreadInput(curThread, fgThread, true));
        try {
          win32.bringToTop(hwnd);
          win32.setForeground(hwnd);
          win32.switchToWindow(hwnd);
          await sleep(340);
        } finally {
          if (attached) { try { win32.attachThreadInput(curThread, fgThread, false); } catch { /* ignore */ } }
        }
      } catch { /* ignore */ }
      return { ok: win32.fg() === hwnd, method: 'AttachThreadInput+BringWindowToTop+SwitchToThisWindow', fgDigest: digestHandle(win32.fg()) };
    },
  };
}
async function launchElectronTask7({ dataRoot, userDataDir, rawDir, devUrl, debugPort, electronExe, label }) {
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
    WBFM_T7: '1',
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
function summarizeEvent(ev) {
  if (!ev) return null;
  const s = ev.snapshot ?? {};
  return {
    generation: ev.generation ?? null, origin: ev.origin ?? null,
    phase: s.phase ?? null, epoch: s.epoch ?? null, sessionId: s.sessionId ?? null,
    stopReason: s.stopReason ?? null,
    target: s.target ? {
      targetId: s.target.targetId ?? null, kind: s.target.kind ?? null,
      verificationState: s.target.verificationState ?? null, confidence: s.target.confidence ?? null,
      targetRect: s.target.targetRect ?? null,
    } : null,
  };
}
function parseArgs(argv) {
  return parseCliArgs(argv, { out: DEFAULT_OUT, rawDir: DEFAULT_RAW_DIR });
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const rawDir = path.resolve(options.rawDir);
  const metadataPath = path.resolve(options.out);
  const framesDir = path.join(path.dirname(metadataPath), FRAMES_DIRNAME);
  const dataRoot = path.join(rawDir, 'data');
  const userDataDir = path.join(rawDir, 'user-data');
  mkdirSync(rawDir, { recursive: true });
  mkdirSync(framesDir, { recursive: true });
  const ports = [DEV_PORT, DEBUG_PORT];
  const startedAt = new Date().toISOString();
  const checks = [];
  const frames = [];
  const routeLog = [];
  const findings = [];
  const notes = [];
  const rawSensitive = [];
  const consoleSamples = [];
  const captureStates = {};
  const interruptions = [];

  let fixture = null;
  let fixtureInfo = null;
  let fixtureReady = null;
  let fixtureRect = null;
  let fixtureBaselinePng = null;
  let discovery = null;
  let petToken = null;
  let win32 = null;
  let fgHelper = null;
  let petPage = null;
  let cdpSession = null;
  let app = null;
  let resourceState = null;
  let displays = [];
  let primaryDisplay = null;
  let geometry = null;
  let cleanupEvidence = null;
  let electronEnv = null;
  let videoResult = null;
  const fixtureCleanups = [];

  const record = (id, status, details, error = null) => {
    const entry = { id, status, details: details ?? null, ...(error ? { error } : {}) };
    checks.push(entry);
    console.log(`[v79-t6-t4] ${id}: ${status}${error ? ` err=${error}` : ''}`);
    return entry;
  };
  const step = async (id, fn, retryOnFail = 0) => {
    let lastError = null;
    const framesBase = frames.length;
    for (let attempt = 1; attempt <= retryOnFail + 1; attempt += 1) {
      try {
        const out = await fn();
        const status = out && typeof out === 'object' && out.status
          ? out.status
          : (out === false ? 'FAIL' : 'PASS');
        if (status === 'FAIL' && attempt <= retryOnFail) {
          interruptions.push({ id, attempt, reason: 'check-failed-retry' });
          frames.length = framesBase;
          try { await clearApproach(); } catch { /* ignore */ }
          try { await closeCurrentFixture(); } catch { /* ignore */ }
          await sleep(450);
          continue;
        }
        if (status === 'FAIL') frames.length = framesBase;
        return record(id, status, out && typeof out === 'object' ? (out.details ?? null) : null,
          out && typeof out === 'object' ? (out.error ?? null) : null);
      } catch (error) {
        lastError = sanitizeError(error);
        frames.length = framesBase;
        if (attempt <= retryOnFail) {
          interruptions.push({ id, attempt, reason: lastError });
          try { await clearApproach(); } catch { /* ignore */ }
          try { await closeCurrentFixture(); } catch { /* ignore */ }
          await sleep(450);
          continue;
        }
      }
    }
    findings.push({ id: `${id}-error`, severity: 'high', message: lastError ?? 'failed' });
    return record(id, 'FAIL', null, lastError ?? 'failed');
  };
  const visualStep = (id, fn) => step(id, fn, 2);

  const callChannel = async (route, body = {}) => {
    const kind = FORBIDDEN_ROUTES.has(route) ? 'forbidden' : (READ_ONLY_CHANNEL_ROUTES.has(route) ? 'readonly' : 'other');
    routeLog.push({ at: new Date().toISOString(), route, kind });
    return channelPost(discovery, route, body);
  };
  const callPet = async (route, body = {}, timeoutMs = 20_000) => {
    const kind = route === '/pet/status' ? 'pet-readonly' : 'pet-command';
    routeLog.push({
      at: new Date().toISOString(), route, kind,
      action: typeof body?.action === 'string' ? body.action : null,
    });
    try {
      const res = await fetch(`${discovery.url}${route}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${petToken}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      let json = null;
      try { json = await res.json(); } catch { /* non-json */ }
      return { status: res.status, json };
    } catch (error) {
      return { status: 0, json: null, error: sanitizeError(error) };
    }
  };
  const mainEvent = () => app.evaluate(() => {
    const pm = globalThis.__wbfmPetManager;
    if (!pm) return null;
    try { return pm.getApproachEvent?.() ?? null; } catch { return null; }
  });
  const petBoundsNow = () => app.evaluate(() => {
    const pm = globalThis.__wbfmPetManager;
    if (!pm) return null;
    try { return pm.getBounds?.() ?? null; } catch { return null; }
  });
  const petSpatialContext = () => app.evaluate(() => {
    const pm = globalThis.__wbfmPetManager;
    if (!pm) return null;
    try { return pm.getSpatialContext?.() ?? null; } catch { return null; }
  });
  const setupPetBounds = (rect) => app.evaluate(({ BrowserWindow }, targetRect) => {
    const win = BrowserWindow.getAllWindows().find((w) => {
      try { return w.webContents.getURL().includes('/pet'); } catch { return false; }
    });
    if (!win) return false;
    return globalThis.__wbfmT7?.setupBounds?.(win, targetRect) ?? false;
  }, rect);
  const petRawHandle = () => app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => {
      try { return w.webContents.getURL().includes('/pet'); } catch { return false; }
    });
    if (!win) return null;
    try {
      const buf = win.getNativeWindowHandle();
      return buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0);
    } catch { return null; }
  });
  const inspectOverlayWindow = () => app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => {
      try {
        const title = w.getTitle();
        const url = w.webContents.getURL();
        return title === 'Target Highlight' || (url.startsWith('data:text/html') && url.includes('Target%20Highlight'));
      } catch { return false; }
    });
    if (!win) return { exists: false, visible: false };
    let urlDataScheme = false;
    try { urlDataScheme = win.webContents.getURL().startsWith('data:text/html;charset=utf-8,'); } catch { /* ignore */ }
    return {
      exists: true, visible: win.isVisible(), bounds: win.getBounds(),
      urlDataScheme, backgroundColor: win.getBackgroundColor?.() ?? null,
    };
  });
  const hideDevPortalAndHooks = async () => petPage.evaluate(() => {
    for (const p of document.querySelectorAll('nextjs-portal')) {
      try {
        p.style.setProperty('pointer-events', 'none', 'important');
        p.style.setProperty('display', 'none', 'important');
      } catch { /* ignore */ }
    }
    window.__t64HideDevPortal = () => {
      for (const p of document.querySelectorAll('nextjs-portal')) {
        try {
          p.style.setProperty('pointer-events', 'none', 'important');
          p.style.setProperty('display', 'none', 'important');
        } catch { /* ignore */ }
      }
    };
    window.__t64ClickLog = [];
    if (!window.__t64Hooks) {
      window.__t64Hooks = true;
      for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click']) {
        window.addEventListener(type, (event) => {
          try {
            const t = event.target;
            const el = t && typeof t.closest === 'function' ? t.closest('[data-testid]') : null;
            window.__t64ClickLog.push({
              type: event.type, isTrusted: event.isTrusted,
              targetTestId: el ? el.getAttribute('data-testid') : null,
            });
          } catch { /* ignore */ }
        }, true);
      }
    }
    return {
      urlPath: location.pathname,
      htmlLang: document.documentElement.lang,
      inner: [window.innerWidth, window.innerHeight],
    };
  });
  const waitPetPage = async (timeoutMs = 45_000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      for (const page of app.windows()) {
        if (page.isClosed()) continue;
        try {
          if (!page.url().includes('/pet')) continue;
          const info = await page.evaluate(() => ({
            hasStageRoot: Boolean(document.querySelector('[data-presence]')),
          }));
          if (info.hasStageRoot) return page;
        } catch { /* navigating */ }
      }
      await sleep(260);
    }
    return null;
  };
  const clickTestId = async (testid) => {
    if (!cdpSession) return { ok: false, reason: 'cdp-unavailable' };
    const info = await petPage.evaluate((tid) => {
      try { window.__t64HideDevPortal?.(); } catch { /* ignore */ }
      const btn = document.querySelector(`[data-testid="${tid}"]`);
      if (!btn) return { found: false };
      const r = btn.getBoundingClientRect();
      const x = r.x + r.width / 2;
      const y = r.y + r.height / 2;
      return { found: true, x: +x.toFixed(2), y: +y.toFixed(2), disabled: Boolean(btn.disabled) };
    }, testid);
    if (!info.found) return { ok: false, reason: 'not-found' };
    await cdpSession.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: info.x, y: info.y, button: 'none', buttons: 0 });
    await cdpSession.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: info.x, y: info.y, button: 'left', buttons: 1, clickCount: 1 });
    await sleep(30);
    await cdpSession.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: info.x, y: info.y, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(260);
    return { ok: true, ...info };
  };
  const clickPoint = async (x, y) => {
    if (!cdpSession) return false;
    await cdpSession.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 });
    await cdpSession.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    await sleep(30);
    await cdpSession.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(240);
    return true;
  };
  const inspectDom = async () => petPage.evaluate(() => {
    const rectOf = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        x: Math.round(r.x * 10) / 10, y: Math.round(r.y * 10) / 10,
        width: Math.round(r.width * 10) / 10, height: Math.round(r.height * 10) / 10,
      };
    };
    const layer = document.querySelector('[data-testid="pet-target-highlight-layer"]');
    const prompt = document.querySelector('[data-testid="pet-target-confirm-prompt"]');
    const label = layer?.querySelector('[data-testid="pet-target-highlight-label"]') ?? null;
    const hint = layer?.querySelector('[data-testid="pet-target-highlight-confirmed-hint"]') ?? null;
    const layerAll = layer ? [layer, ...layer.querySelectorAll('*')] : [];
    return {
      inner: [window.innerWidth, window.innerHeight],
      present: Boolean(layer),
      layer: layer ? {
        session: layer.getAttribute('data-indicator-session'),
        tone: layer.getAttribute('data-indicator-tone'),
        rect: rectOf(layer),
      } : null,
      label: label ? { text: label.textContent, rect: rectOf(label), insideViewport: (() => {
        const r = label.getBoundingClientRect();
        return r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight;
      })() } : null,
      confirmedHint: hint ? { text: hint.textContent, rect: rectOf(hint), insideViewport: (() => {
        const r = hint.getBoundingClientRect();
        return r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight;
      })() } : null,
      pointerAllNone: layer ? layerAll.every((el) => getComputedStyle(el).pointerEvents === 'none') : null,
      prompt: prompt ? {
        session: prompt.getAttribute('data-indicator-session'),
        tone: prompt.getAttribute('data-indicator-tone'),
        requiresSelection: prompt.getAttribute('data-indicator-requires-selection'),
        candidatesUnavailable: prompt.getAttribute('data-indicator-candidates-unavailable'),
        title: prompt.querySelector('[data-testid="pet-target-confirm-title"]')?.textContent ?? null,
        hint: prompt.querySelector('[data-testid="pet-target-confirm-hint"]')?.textContent ?? null,
        ariaLabel: prompt.getAttribute('aria-label'),
        rect: rectOf(prompt),
        buttons: Array.from(prompt.querySelectorAll('button')).map((b) => ({
          testid: b.getAttribute('data-testid'),
          label: (b.textContent ?? '').trim(),
          disabled: Boolean(b.disabled),
          selected: b.getAttribute('data-selected') === 'true',
          index: b.getAttribute('data-candidate-index'),
          rect: rectOf(b),
        })),
      } : null,
    };
  });
  const waitDom = async (predicate, timeoutMs, label) => {
    const deadline = Date.now() + timeoutMs;
    let last = null;
    for (;;) {
      last = await inspectDom().catch(() => null);
      if (last && predicate(last)) return { ok: true, dom: last };
      if (Date.now() > deadline) return { ok: false, dom: last, label };
      await sleep(90);
    }
  };
  const waitEvent = async (predicate, timeoutMs, label) => {
    const deadline = Date.now() + timeoutMs;
    let last = null;
    for (;;) {
      last = await mainEvent().catch(() => null);
      if (last && predicate(last)) return last;
      if (Date.now() > deadline) throw new Error(`等待 approach 事件超时 ${label}`);
      await sleep(60);
    }
  };
  const waitStopped = async (minGeneration, timeoutMs = 5000) => {
    const deadline = Date.now() + timeoutMs;
    let last = null;
    for (;;) {
      last = await mainEvent().catch(() => null);
      const snap = last?.snapshot;
      if (snap?.phase === 'stopped' && snap?.sessionId === null && (last?.generation ?? 0) > minGeneration) {
        return { event: last, stopReason: snap.stopReason ?? null };
      }
      if (Date.now() > deadline) return { event: last, stopReason: snap?.stopReason ?? null, timedOut: true };
      await sleep(60);
    }
  };
  const clearApproach = async () => {
    const cur = await mainEvent().catch(() => null);
    const active = Boolean(cur && cur.snapshot?.phase !== 'stopped' && cur.snapshot?.phase !== 'idle' && cur.snapshot?.sessionId !== null);
    if (!active) return { skipped: true };
    const gen = cur?.generation ?? 0;
    const res = await callPet('/pet/command', { action: 'approach', target: { action: 'clear' } });
    const stopped = await waitStopped(gen, 4000);
    await waitDom((d) => !d.present && !d.prompt, 3000, 'clear-dom-gone');
    return { skipped: false, status: res.status, stopReason: stopped.stopReason, event: summarizeEvent(stopped.event) };
  };

  const dipRectToDip = (spatialRect, display) => ({
    x: round(display.boundsDip.x + (spatialRect.x - display.boundsPhysical.x) / display.scaleFactor, 3),
    y: round(display.boundsDip.y + (spatialRect.y - display.boundsPhysical.y) / display.scaleFactor, 3),
    width: round(spatialRect.width / display.scaleFactor, 3),
    height: round(spatialRect.height / display.scaleFactor, 3),
  });
  const observeElement = async (info, automationId, timeoutMs = 8000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const uiaRes = await callChannel('/uia/list', { windowHandle: info.handle, maxNodes: 240 });
      const elements = Array.isArray(uiaRes.json?.elements) ? uiaRes.json.elements : [];
      const el = elements.find((item) => item?.automationId === automationId && rectValid(item?.spatialRect)) ?? null;
      if (el) return el;
      if (Date.now() > deadline) {
        throw new Error(`未取得 fixture(${automationId}) 元素，uiaStatus=${uiaRes.status} count=${elements.length}`);
      }
      await sleep(320);
    }
  };
  const providerIdentityOf = (info, el) => ({
    provider: 'uia',
    windowHandle: String(info.handle),
    processId: el.processId === info.pid ? el.processId : info.pid,
    uiaPath: `RuntimeId:${el.runtimeId || el.automationId || 'unknown'}`.slice(0, 512),
  });
  const makeTarget = ({ el, info, targetId, kind, verificationState, actionable, confidence, ttlMs = 120_000 }) => {
    const now = Date.now();
    const rect = dipRectToDip(el.spatialRect, primaryDisplay);
    return {
      targetId,
      observationGeneration: 1,
      providerIdentity: providerIdentityOf(info, el),
      kind,
      verificationState,
      actionable,
      confidence,
      targetRect: {
        space: 'dipGlobal',
        x: rect.x, y: rect.y, width: rect.width, height: rect.height,
        displayId: primaryDisplay.displayId,
        scaleFactor: primaryDisplay.scaleFactor,
        geometryVersion: primaryDisplay.geometryVersion,
        observedAt: now,
      },
      approachAnchor: null,
      observedAt: now,
      expiresAt: now + ttlMs,
    };
  };
  const makeCandidate = ({ el, info, candidateId, labelSummary, confidence, targetId, observedAt, expiresAt }) => {
    const rect = dipRectToDip(el.spatialRect, primaryDisplay);
    return {
      candidateId, labelSummary, confidence,
      target: {
        targetId,
        observationGeneration: 1,
        providerIdentity: providerIdentityOf(info, el),
        kind: 'button',
        verificationState: 'needs_confirmation',
        actionable: false,
        confidence,
        targetRect: {
          space: 'dipGlobal',
          x: rect.x, y: rect.y, width: rect.width, height: rect.height,
          displayId: primaryDisplay.displayId,
          scaleFactor: primaryDisplay.scaleFactor,
          geometryVersion: primaryDisplay.geometryVersion,
          observedAt,
        },
        approachAnchor: null,
        observedAt,
        expiresAt,
      },
    };
  };
  const waitRendererPaint = async () => {
    if (!petPage) return false;
    // 只读 /uia/list 枚举整棵桌宠 Electron 窗口后，渲染线程可能短暂停顿；发送 approach 前等两帧确保 receipt/订阅已就绪。
    return petPage.evaluate(() => new Promise((resolve) => {
      if (typeof requestAnimationFrame !== 'function') { resolve(true); return; }
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
    })).catch(() => false);
  };
  const startApproach = async ({ target, candidates, roamingAllowed = false }) => {
    await waitRendererPaint();
    return callPet('/pet/command', {
      action: 'approach',
      target: {
        action: 'set', target, roamingAllowed,
        ...(candidates !== undefined ? { candidates } : {}),
      },
    });
  };
  const waitLooking = (targetId, timeoutMs = 5000) => waitEvent((e) =>
    e.snapshot?.phase === 'looking' && e.snapshot?.target?.targetId === targetId, timeoutMs, `looking:${targetId}`);

  const placePet = async (xDIP, yDIP) => {
    const bounds = await petBoundsNow();
    if (!bounds) throw new Error('pet bounds 缺失');
    const minX = primaryDisplay.boundsDip.x + 8;
    const maxX = primaryDisplay.boundsDip.x + primaryDisplay.boundsDip.width - bounds.width - 8;
    const minY = primaryDisplay.boundsDip.y + 8;
    const maxY = primaryDisplay.boundsDip.y + primaryDisplay.boundsDip.height - bounds.height - 8;
    const requested = {
      x: Math.round(Math.min(maxX, Math.max(minX, xDIP))),
      y: Math.round(Math.min(maxY, Math.max(minY, yDIP))),
      width: bounds.width, height: bounds.height,
    };
    const ok = await setupPetBounds(requested);
    for (let i = 0; i < 15; i += 1) {
      await sleep(150);
      const ctx = await petSpatialContext();
      if (ctx?.displayId === primaryDisplay.displayId) return { ok, requested, actual: await petBoundsNow(), ctx: {
        displayId: ctx.displayId, windowGeneration: ctx.windowGeneration, geometryVersion: ctx.geometryVersion,
      } };
    }
    throw new Error('桌宠放置后 spatial context 未匹配主屏');
  };

  const launchScenarioFixture = async (mode, title, xPhysical, yPhysical, tag) => {
    fixtureReady = path.join(rawDir, `fixture-${tag}.ready`);
    fixture = launchFixture({ mode, title, x: xPhysical, y: yPhysical, readyFile: fixtureReady, rawDir, label: `fixture-${tag}` });
    fixtureInfo = await waitFixtureReady(fixture);
    rawSensitive.push({ label: `fixture-${tag}-hwnd`, value: String(fixtureInfo.handle), numeric: true });
    rawSensitive.push({ label: `fixture-${tag}-pid`, value: String(fixtureInfo.pid), numeric: true });
    await sleep(420);
    win32.setPos(fixtureInfo.hwnd, win32.HWND_TOP, xPhysical, yPhysical, 0, 0,
      win32.SWP_NOSIZE | win32.SWP_NOZORDER | win32.SWP_NOACTIVATE);
    await sleep(420);
    fixtureRect = win32.windowRect(fixtureInfo.hwnd);
    if (!fixtureRect) throw new Error('无法读取 fixture 窗口矩形');
  };
  const captureFixtureBaseline = async (tag) => {
    const rect = win32.windowRect(fixtureInfo.hwnd);
    if (!rect) throw new Error('fixture 窗口矩形缺失');
    win32.setPos(fixtureInfo.hwnd, win32.HWND_TOPMOST, rect.x, rect.y, 0, 0,
      win32.SWP_NOSIZE | win32.SWP_NOZORDER | win32.SWP_NOACTIVATE);
    await fgHelper.activateOwn(fixtureInfo.hwnd);
    await sleep(260);
    const nowRect = win32.windowRect(fixtureInfo.hwnd) ?? rect;
    fixtureRect = nowRect;
    const out = path.join(rawDir, `fixture-${tag}.png`);
    const job = path.join(rawDir, `crop-${tag}.json`);
    writeFileSync(job, JSON.stringify({
      x: nowRect.x, y: nowRect.y, width: nowRect.width, height: nowRect.height, out,
    }), 'utf8');
    const res = runPsFile(path.join(rawDir, 'capture-crop.ps1'), [job]);
    if (res.status !== 0) throw new Error(`fixture 截图失败: ${sanitizeError(res.stderr || res.stdout)}`);
    fixtureBaselinePng = out;
    win32.setPos(fixtureInfo.hwnd, win32.HWND_NOTOPMOST, nowRect.x, nowRect.y, 0, 0,
      win32.SWP_NOSIZE | win32.SWP_NOZORDER | win32.SWP_NOACTIVATE);
    await sleep(160);
    return { rect: roundRect(nowRect, 1), png: path.basename(out) };
  };
  const closeCurrentFixture = async () => {
    if (!fixture) return null;
    const out = await closeFixture(fixture, fixtureInfo, win32);
    fixtureCleanups.push({ mode: fixture.mode, ...out });
    fixture = null;
    fixtureInfo = null;
    fixtureRect = null;
    fixtureBaselinePng = null;
    await sleep(200);
    return out;
  };

  const capturePetPng = async (outPath) => {
    await hideDevPortalAndHooks();
    const buf = await petPage.screenshot({ omitBackground: true, scale: 'device', timeout: 15_000 });
    await writeFile(outPath, buf);
    if (typeof petPage.screenshot !== 'function') throw new Error('pet 截图不可用');
    return { path: outPath, bytes: buf.length };
  };
  const captureOverlayPng = async (outPath) => {
    const overlayPage = app.windows().find((p) => {
      if (p.isClosed()) return false;
      try { return p.url().startsWith('data:text/html'); } catch { return false; }
    }) ?? null;
    if (overlayPage) {
      try {
        const buf = await overlayPage.screenshot({ omitBackground: true, scale: 'device', timeout: 15_000 });
        await writeFile(outPath, buf);
        return { path: outPath, bytes: buf.length, via: 'overlay-page-screenshot' };
      } catch { /* fallback capturePage */ }
    }
    const b64 = await app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) => {
        try {
          return w.getTitle() === 'Target Highlight' || w.webContents.getURL().startsWith('data:text/html');
        } catch { return false; }
      });
      if (!win) return null;
      const img = await win.webContents.capturePage();
      if (img.isEmpty()) return null;
      return img.toPNG().toString('base64');
    });
    if (!b64) return null;
    const buf = Buffer.from(b64, 'base64');
    await writeFile(outPath, buf);
    return { path: outPath, bytes: buf.length, via: 'webContents-capturePage' };
  };
  const captureFrame = async ({
    id, seq, title, subtitle, includeOverlay, overlayRequired = true, expectActive = true,
    requirePrompt = true,
  }) => {
    await sleep(320);
    const preEvent = await mainEvent();
    if (expectActive && (preEvent?.snapshot?.phase === 'stopped' || preEvent?.snapshot?.phase === 'idle' || preEvent?.snapshot?.sessionId === null)) {
      throw new Error(`capture-interrupted:${preEvent?.snapshot?.stopReason ?? 'no-active-session'}`);
    }
    if (!expectActive && preEvent?.snapshot?.phase !== 'stopped' && preEvent?.snapshot?.phase !== 'idle') {
      throw new Error(`capture-expected-stopped:${preEvent?.snapshot?.phase ?? 'unknown'}`);
    }
    const preDom = await inspectDom();
    if (expectActive && (!preDom?.present || (requirePrompt && !preDom?.prompt))) {
      throw new Error('capture-missing-active-indicator-ui');
    }
    if (!expectActive && (preDom?.present || preDom?.prompt)) {
      throw new Error('capture-cleanup-ui-not-cleared');
    }
    const petBounds = await petBoundsNow();
    const fxRect = win32.windowRect(fixtureInfo.hwnd) ?? fixtureRect;
    if (!petBounds || !fxRect) throw new Error(`captureFrame(${id}) 缺少窗口矩形`);
    const petPngPath = path.join(rawDir, `pet-${id}.png`);
    await capturePetPng(petPngPath);
    let overlayShot = null;
    const overlayWin = await inspectOverlayWindow();
    if (includeOverlay) {
      if (overlayRequired && !overlayWin?.visible) throw new Error(`overlay 未可见，无法采集 ${id}`);
      if (overlayWin?.visible) {
        overlayShot = await captureOverlayPng(path.join(rawDir, `overlay-${id}.png`));
      }
    }
    const disp = primaryDisplay;
    const scale = disp.scaleFactor;
    // 画布取偶数像素，兼容 libx264 yuv420p；显示物理尺寸若为奇数则裁掉最后 1px。
    const canvasW = Math.floor(disp.boundsPhysical.width / 2) * 2;
    const canvasH = Math.floor(disp.boundsPhysical.height / 2) * 2;
    const images = [
      {
        path: fixtureBaselinePng,
        x: Math.round(fxRect.x - disp.boundsPhysical.x),
        y: Math.round(fxRect.y - disp.boundsPhysical.y),
        w: Math.round(fxRect.width), h: Math.round(fxRect.height),
      },
      {
        path: petPngPath,
        x: Math.round((petBounds.x - disp.boundsDip.x) * scale),
        y: Math.round((petBounds.y - disp.boundsDip.y) * scale),
        w: Math.round(petBounds.width * scale),
        h: Math.round(petBounds.height * scale),
      },
    ];
    if (overlayShot) images.push({ path: overlayShot.path, x: 0, y: 0, w: canvasW, h: canvasH });
    const fileName = `frame-${String(seq).padStart(2, '0')}-${id}.png`;
    const outPath = path.join(framesDir, fileName);
    const jobPath = path.join(rawDir, `compose-${id}.json`);
    writeFileSync(jobPath, JSON.stringify({
      width: canvasW, height: canvasH, bg: '#0b1220',
      title: `${String(seq).padStart(2, '0')} · ${title}`,
      subtitle,
      images,
      out: outPath,
    }), 'utf8');
    const res = runPsFile(path.join(rawDir, 'compose-frame.ps1'), [jobPath], 40_000);
    if (res.status !== 0) throw new Error(`合成帧失败 ${id}: ${sanitizeError(res.stderr || res.stdout)}`);
    const dom = await inspectDom();
    const ev = await mainEvent();
    const frame = {
      seq, id, title, subtitle,
      file: `${FRAMES_DIRNAME}/${fileName}`,
      bytes: existsSync(outPath) ? readFileSync(outPath).length : null,
      overlay: overlayWin ? { exists: overlayWin.exists, visible: overlayWin.visible, urlDataScheme: overlayWin.urlDataScheme } : null,
      overlayShotVia: overlayShot?.via ?? null,
      dom: {
        present: dom?.present ?? null,
        tone: dom?.layer?.tone ?? null,
        label: dom?.label ?? null,
        confirmedHint: dom?.confirmedHint ?? null,
        pointerAllNone: dom?.pointerAllNone ?? null,
        prompt: dom?.prompt ? {
          tone: dom.prompt.tone, title: dom.prompt.title, hint: dom.prompt.hint,
          requiresSelection: dom.prompt.requiresSelection, candidatesUnavailable: dom.prompt.candidatesUnavailable,
          ariaLabel: dom.prompt.ariaLabel, rect: dom.prompt.rect,
          buttons: dom.prompt.buttons.map((b) => ({
            testid: b.testid, label: b.label, disabled: b.disabled, selected: b.selected, index: b.index, rect: b.rect,
          })),
        } : null,
      },
      mainEvent: summarizeEvent(ev),
    };
    frames.push(frame);
    consoleSamples.push({ id, dom: frame.dom });
    return frame;
  };
  try {
    writeFileSync(path.join(rawDir, 'capture-crop.ps1'), CAPTURE_CROP_PS1, 'utf8');
    writeFileSync(path.join(rawDir, 'compose-frame.ps1'), COMPOSE_FRAME_PS1, 'utf8');
    await requirePortsFree(ports);
    prepareIsolatedData(dataRoot);
    petToken = randomBytes(24).toString('hex');
    rawSensitive.push({ label: 'pet-token', value: petToken, numeric: false });
    writeFileSync(path.join(dataRoot, 'pet-endpoints.json'), JSON.stringify({
      version: 1, updatedAt: new Date().toISOString(),
      mcp: { enabled: true, token: petToken },
      obs: { enabled: false, token: '', modelId: 'haru' },
    }), { encoding: 'utf8', mode: 0o600 });

    const tempElectronDir = path.join(rawDir, 'electron-dist');
    const tempElectronExe = path.join(tempElectronDir, 'electron.exe');
    if (existsSync(tempElectronDir)) rmSync(tempElectronDir, { recursive: true, force: true });
    mkdirSync(tempElectronDir, { recursive: true });
    cpSync(path.dirname(ELECTRON_EXE), tempElectronDir, { recursive: true });

    const next = await startNextDev({ port: DEV_PORT, dataRoot, rawDir, label: 'v79-t6-t4' });
    resourceState = { next, electron: null };
    const devUrl = `http://127.0.0.1:${DEV_PORT}`;
    const electron = await launchElectronTask7({
      dataRoot, userDataDir, rawDir, devUrl, debugPort: DEBUG_PORT, electronExe: tempElectronExe, label: 'v79-t6-t4-electron',
    });
    resourceState.electron = electron;
    if (electron.pid) rawSensitive.push({ label: 'electron-pid', value: String(electron.pid), numeric: true });
    app = electron.app;
    await app.evaluate(task7MainPatch, Date.now());
    discovery = await waitForDiscovery(dataRoot, 90_000);
    win32 = await loadWin32();
    fgHelper = makeForegroundHelper(win32);
    if (!win32) throw new Error('koffi/Win32 不可用，无法安排自有 fixture 位置与裁剪截图');
    try {
      electronEnv = await app.evaluate(({ app: electronApp }) => ({
        version: electronApp.getVersion(), isPackaged: electronApp.isPackaged, locale: electronApp.getLocale(),
      }));
    } catch { /* ignore */ }

    const setupDisplays = await callChannel('/displays/list', {});
    geometry = setupDisplays.json ?? {};
    displays = Array.isArray(geometry.displays) ? geometry.displays : [];
    primaryDisplay = displays.find((d) => d.isPrimary) ?? displays[0] ?? null;
    if (!primaryDisplay) throw new Error('缺少显示器几何信息');

    const statusBefore = await callPet('/pet/status', {});
    const openRes = await callPet('/pet/command', { action: 'open', modelId: MODEL_ID });
    const page = await waitPetPage(45_000);
    if (!page) throw new Error('等待 /pet 桌宠页面就绪超时');
    petPage = page;
    await sleep(1800);
    const hookInfo = await hideDevPortalAndHooks();
    cdpSession = await petPage.context().newCDPSession(petPage).catch(() => null);
    const bounds = await petBoundsNow();
    const ctx = await petSpatialContext();
    if (!bounds || !ctx?.windowGeneration) throw new Error('桌宠窗上下文缺失');
    captureStates.pet = {
      statusBeforeOpen: { status: statusBefore.status, open: statusBefore.json?.open ?? null },
      openCommand: { status: openRes.status, ok: openRes.json?.ok ?? false, modelId: openRes.json?.modelId ?? null },
      page: hookInfo,
      bounds, windowGeneration: ctx.windowGeneration, geometryVersion: ctx.geometryVersion,
    };
    const rawPet = await petRawHandle().catch(() => null);
    if (rawPet) rawSensitive.push({ label: 'pet-hwnd', value: String(rawPet), numeric: true });
    const physW = primaryDisplay.boundsPhysical.width;
    const physH = primaryDisplay.boundsPhysical.height;

    // ── 场景 1：T1 高处文字（text mode 真实 UIA Text 目标 → 全屏 overlay + pet 提示） ──
    await visualStep('visual-t1-high-text', async () => {
      await placePet(primaryDisplay.boundsDip.x + 120, primaryDisplay.boundsDip.y + primaryDisplay.boundsDip.height - 540);
      await launchScenarioFixture('text', 'WBFM T64 Visual Fixture (text)', Math.round(physW * 0.50), Math.round(physH * 0.14), 'text');
      const fixtureShot = await captureFixtureBaseline('text');
      const el = await observeElement(fixtureInfo, 'highTextTarget');
      const target = makeTarget({
        el, info: fixtureInfo, targetId: 't64-t1-high-text', kind: 'text',
        verificationState: 'verified', actionable: true, confidence: 0.88,
      });
      const res = await startApproach({ target, roamingAllowed: false });
      const ev = await waitLooking(target.targetId);
      const domWait = await waitDom((d) => d.present === true && Boolean(d.prompt) &&
        d.prompt.title === '是这个吗？' && d.label?.text === '目标位置', 7000, 't1-dom');
      const frame = await captureFrame({
        seq: 1, id: 't1-high-text', title: 'T1 高处文字：全屏目标框 + 桌宠提示',
        subtitle: '真实 UIA Text「High Section Heading」 · 蓝色实线框（确定语气） · 提示「是这个吗？」 · 合成自有窗口（无用户桌面内容）',
        includeOverlay: true,
      });
      const checks = {
        commandOk: res.status === 200 && res.json?.ok === true,
        targetRealText: el.controlType === 'Text' && Boolean(el.name),
        promptVisibleConfident: domWait.ok === true && domWait.dom?.prompt?.title === '是这个吗？' &&
          domWait.dom?.layer?.tone === 'confident' && domWait.dom?.label?.text === '目标位置',
        labelInsideViewport: frame.dom.label?.insideViewport === true,
        overlayVisible: frame.overlay?.visible === true && frame.overlay?.urlDataScheme === true,
        frameRendered: frame.bytes > 1000,
      };
      const clearOut = await clearApproach();
      const cleanup = await closeCurrentFixture();
      captureStates.t1 = { sessionKey: `${ev.snapshot?.sessionId}:${ev.snapshot?.epoch}`, fixtureShot, clearOut, fixtureCleanup: cleanup };
      return { status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL', details: { checks, frame, fixtureShot } };
    });

    // ── 场景 2：T2 中部按钮 ──
    await visualStep('visual-t2-middle-button', async () => {
      await clearApproach();
      await placePet(primaryDisplay.boundsDip.x + 140, primaryDisplay.boundsDip.y + primaryDisplay.boundsDip.height - 530);
      await launchScenarioFixture('button', 'WBFM T64 Visual Fixture (button)', Math.round(physW * 0.40), Math.round(physH * 0.40), 'button');
      const fixtureShot = await captureFixtureBaseline('button');
      const el = await observeElement(fixtureInfo, 'middleButtonTarget');
      const target = makeTarget({
        el, info: fixtureInfo, targetId: 't64-t2-middle-button', kind: 'button',
        verificationState: 'verified', actionable: true, confidence: 0.9,
      });
      const res = await startApproach({ target, roamingAllowed: false });
      const ev = await waitLooking(target.targetId);
      const domWait = await waitDom((d) => d.present === true && Boolean(d.prompt) && d.prompt.title === '是这个吗？', 3500, 't2-dom');
      const frame = await captureFrame({
        seq: 2, id: 't2-middle-button', title: 'T2 中部按钮：确定语气目标框与提示',
        subtitle: '真实 UIA Button「Middle Action Button」 · 全屏框与 pet 窗标签/引线一致 · 提示锚定不遮挡目标中心',
        includeOverlay: true,
      });
      const checks = {
        commandOk: res.status === 200 && res.json?.ok === true,
        targetRealButton: el.controlType === 'Button' && el.automationId === 'middleButtonTarget',
        promptVisibleConfident: domWait.ok === true && domWait.dom?.prompt?.title === '是这个吗？' &&
          domWait.dom?.layer?.tone === 'confident',
        labelInsideViewport: frame.dom.label?.insideViewport === true,
        overlayVisible: frame.overlay?.visible === true,
        frameRendered: frame.bytes > 1000,
      };
      const clearOut = await clearApproach();
      const cleanup = await closeCurrentFixture();
      captureStates.t2 = { sessionKey: `${ev.snapshot?.sessionId}:${ev.snapshot?.epoch}`, fixtureShot, clearOut, fixtureCleanup: cleanup };
      return { status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL', details: { checks, frame, fixtureShot } };
    });

    // ── 场景 3：T3 底部合成目标 ──
    await visualStep('visual-t3-bottom-target', async () => {
      await clearApproach();
      await placePet(primaryDisplay.boundsDip.x + 110, primaryDisplay.boundsDip.y + primaryDisplay.boundsDip.height - 530);
      await launchScenarioFixture('bottom', 'WBFM T64 Visual Fixture (bottom)', Math.round(physW * 0.46), Math.round(physH * 0.58), 'bottom');
      const fixtureShot = await captureFixtureBaseline('bottom');
      const el = await observeElement(fixtureInfo, 'bottomSyntheticIconButton');
      const target = makeTarget({
        el, info: fixtureInfo, targetId: 't64-t3-bottom-icon', kind: 'button',
        verificationState: 'verified', actionable: true, confidence: 0.86,
      });
      const res = await startApproach({ target, roamingAllowed: false });
      const ev = await waitLooking(target.targetId);
      const domWait = await waitDom((d) => d.present === true && Boolean(d.prompt), 3500, 't3-dom');
      const frame = await captureFrame({
        seq: 3, id: 't3-bottom-target', title: 'T3 底部合成目标：底部目标框与 pet 提示落位',
        subtitle: '真实 UIA Button「Synthetic Icon Button (not a real file icon)」 · 合成 WPF 夹具，不冒充真实 Explorer/文件图标',
        includeOverlay: true,
      });
      const checks = {
        commandOk: res.status === 200 && res.json?.ok === true,
        targetRealSyntheticButton: el.controlType === 'Button' && el.automationId === 'bottomSyntheticIconButton',
        promptVisible: domWait.ok === true && Boolean(domWait.dom?.prompt),
        labelInsideViewport: frame.dom.label?.insideViewport === true,
        overlayVisible: frame.overlay?.visible === true,
        frameRendered: frame.bytes > 1000,
      };
      const clearOut = await clearApproach();
      const cleanup = await closeCurrentFixture();
      captureStates.t3 = { sessionKey: `${ev.snapshot?.sessionId}:${ev.snapshot?.epoch}`, fixtureShot, clearOut, fixtureCleanup: cleanup };
      return { status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL', details: { checks, frame, fixtureShot } };
    });

    // ── 场景 4：T3 左缘标签安全落位（目标在 pet 窗口左侧外，旧实现 label x=-18 被裁剪） ──
    await visualStep('visual-t3-left-edge-label-clamped', async () => {
      await clearApproach();
      await placePet(primaryDisplay.boundsDip.x + primaryDisplay.boundsDip.width - 320, primaryDisplay.boundsDip.y + 420);
      await launchScenarioFixture('main', 'WBFM T64 Visual Fixture (left-edge)', Math.round(physW * 0.015), Math.round(physH * 0.34), 'left');
      const fixtureShot = await captureFixtureBaseline('left');
      const el = await observeElement(fixtureInfo, 'primaryButton');
      const target = makeTarget({
        el, info: fixtureInfo, targetId: 't64-t3-left-edge', kind: 'button',
        verificationState: 'verified', actionable: true, confidence: 0.86,
      });
      const res = await startApproach({ target, roamingAllowed: false });
      const ev = await waitLooking(target.targetId);
      const domWait = await waitDom((d) => d.present === true && Boolean(d.prompt) && Boolean(d.label), 3500, 'left-dom');
      const frame = await captureFrame({
        seq: 4, id: 't3-left-edge-label', title: 'T3 左缘目标：高亮标签不再被裁出窗口',
        subtitle: '目标位于 pet 窗口左侧外部 · 旧实现标签 rect.x=-18 被 overflow-hidden 裁剪 · 修复后标签按左缘对齐完整可见',
        includeOverlay: true,
      });
      const labelRect = domWait.dom?.label?.rect ?? null;
      const checks = {
        commandOk: res.status === 200 && res.json?.ok === true,
        markerLeftEdge: domWait.ok === true,
        labelRectInsideViewport: frame.dom.label?.insideViewport === true &&
          Boolean(labelRect) && labelRect.x >= 0 && labelRect.x + labelRect.width <= 270,
        labelNotClipped: Boolean(labelRect) && labelRect.x >= 8 - 0.5,
        overlayVisible: frame.overlay?.visible === true,
        frameRendered: frame.bytes > 1000,
      };
      const clearOut = await clearApproach();
      const cleanup = await closeCurrentFixture();
      captureStates.leftEdge = { sessionKey: `${ev.snapshot?.sessionId}:${ev.snapshot?.epoch}`, labelRect, fixtureShot, clearOut, fixtureCleanup: cleanup };
      return { status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL', details: { checks, labelRect, frame, fixtureShot } };
    });

    // ── 场景 5：T4 多义候选（不自动选一 → 序号徽标 → CDP 选择 → 确认 → 恢复提示 → 点别处取消清理） ──
    await visualStep('visual-t4-multi-candidate-recovery', async () => {
      await clearApproach();
      await placePet(primaryDisplay.boundsDip.x + 220, primaryDisplay.boundsDip.y + primaryDisplay.boundsDip.height - 540);
      await launchScenarioFixture('main', 'WBFM T64 Visual Fixture (multi-candidate)', Math.round(physW * 0.56), Math.round(physH * 0.18), 'multi');
      const fixtureShot = await captureFixtureBaseline('multi');
      const [dupA, dupB] = await Promise.all([
        observeElement(fixtureInfo, 'duplicateButtonA'),
        observeElement(fixtureInfo, 'duplicateButtonB'),
      ]);
      const now = Date.now();
      const ambiguousTarget = makeTarget({
        el: dupA, info: fixtureInfo, targetId: 't64-t4-multi', kind: 'button',
        verificationState: 'needs_confirmation', actionable: false, confidence: 0.5,
      });
      const shared = { observedAt: now, expiresAt: now + 120_000 };
      const candidates = [
        makeCandidate({
          el: dupA, info: fixtureInfo, candidateId: 'cand-a', labelSummary: 'Duplicate Action（上）',
          confidence: 0.72, targetId: 't64-t4-cand-a', ...shared,
        }),
        makeCandidate({
          el: dupB, info: fixtureInfo, candidateId: 'cand-b', labelSummary: 'Duplicate Action（下）',
          confidence: 0.64, targetId: 't64-t4-cand-b', ...shared,
        }),
      ];
      const res = await startApproach({ target: ambiguousTarget, candidates, roamingAllowed: false });
      const ev = await waitLooking(ambiguousTarget.targetId);
      const domWait = await waitDom((d) => d.present === true && Boolean(d.prompt) &&
        d.prompt.title === '可能是指下面哪一个？' && d.prompt.buttons.filter((b) => b.index).length === 2, 4000, 'multi-dom');
      const frameNoSelect = await captureFrame({
        seq: 5, id: 't4-multi-no-select', title: 'T4 多义候选：不自动选一 + 序号/标签/置信度',
        subtitle: '真实同名 Duplicate Action A/B 两候选 · 黄色虚线框/「可能在这附近」 · 确认禁用直到显式选择',
        includeOverlay: true,
      });
      const selectOut = await clickTestId('pet-target-candidate-cand-b');
      const selectedWait = await waitDom((d) => {
        const cands = (d.prompt?.buttons ?? []).filter((b) => b.index);
        const confirm = d.prompt?.buttons?.find((b) => b.testid === 'pet-target-confirm');
        return cands.some((c) => c.testid === 'pet-target-candidate-cand-b' && c.selected) &&
          cands.filter((c) => c.selected).length === 1 && confirm?.disabled === false;
      }, 2500, 'multi-selected');
      const frameSelected = await captureFrame({
        seq: 6, id: 't4-multi-selected', title: 'T4 多义候选：CDP 选中候选项后确认可用',
        subtitle: '显式点击「Duplicate Action（下）」→ 仅该候选高亮选中 · 确认按钮启用 · 不自动选第一',
        includeOverlay: true,
      });
      const confirmOut = await clickTestId('pet-target-confirm');
      const confirmedWait = await waitDom((d) => d.present === true && d.prompt === null &&
        d.confirmedHint?.text === '已确认 · 点击别处可取消', 2500, 'multi-confirmed');
      const frameConfirmed = await captureFrame({
        seq: 7, id: 't4-confirmed-recovery-hint', title: 'T4 已确认：提示隐藏 + 恢复提示「点击别处可取消」',
        subtitle: '确认只影响指示确认，不向目标应用发送点击 · 保留高亮与「已确认 · 点击别处可取消」恢复路径',
        includeOverlay: true, requirePrompt: false,
      });
      // 确认后点击 pet 窗口背景（非交互区）应可取消并清理（恢复提示所指路径）
      const petBounds = await petBoundsNow();
      const confirmedCancel = await clickPoint(
        Math.round(petBounds.width / 2), Math.round(petBounds.height * 0.42),
      );
      const stopped = await waitStopped(ev.generation ?? 0, 5000);
      const cleanupWait = await waitDom((d) => !d.present && !d.prompt, 3000, 'multi-cleanup');
      const frameCleanup = await captureFrame({
        seq: 8, id: 't4-confirmed-cancel-cleanup', title: 'T4 恢复路径：已确认后点击别处立即取消并清理',
        subtitle: '无残留高亮/提示/全屏框 · 主进程 stopped/user-clicked-elsewhere · 不继续指向或移动',
        includeOverlay: false, expectActive: false,
      });
      const checks = {
        commandOk: res.status === 200 && res.json?.ok === true,
        candidatesListedWithNumbers: domWait.ok === true &&
          domWait.dom.prompt.buttons.filter((b) => b.index === '1' || b.index === '2').length === 2 &&
          domWait.dom.prompt.buttons.filter((b) => b.index).every((b) => b.selected === false),
        confirmDisabledBeforeSelection: domWait.ok === true &&
          domWait.dom.prompt.buttons.find((b) => b.testid === 'pet-target-confirm')?.disabled === true,
        selectedConfirmEnabled: selectOut.ok === true && selectedWait.ok === true,
        confirmedRecoveryHintShown: confirmOut.ok === true && confirmedWait.ok === true &&
          frameConfirmed.dom.confirmedHint?.insideViewport === true,
        confirmedRecoveryCancelWorks: confirmedCancel === true && stopped.stopReason === 'user-clicked-elsewhere' &&
          cleanupWait.ok === true,
        overlayGoneAfterCleanup: frameCleanup.overlay?.visible === false && frameCleanup.dom.present === false && frameCleanup.dom.prompt === null,
        overlayVisibleBefore: frameConfirmed.overlay?.visible === true,
        frameRenderedAll: [frameNoSelect, frameSelected, frameConfirmed, frameCleanup].every((f) => f.bytes > 1000),
      };
      const cleanup = await closeCurrentFixture();
      captureStates.multi = {
        sessionKey: `${ev.snapshot?.sessionId}:${ev.snapshot?.epoch}`, fixtureShot,
        selectOut, confirmOut, confirmedCancel, stoppedReason: stopped.stopReason, cleanupWait: cleanupWait.ok,
        fixtureCleanup: cleanup,
      };
      return { status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL', details: { checks, frames: [frameNoSelect.id, frameSelected.id, frameConfirmed.id, frameCleanup.id] } };
    });

    // ── 场景 6：T4 空候选 + CDP 取消 + 重选路径记录（视觉清理帧） ──
    await visualStep('visual-t4-empty-candidates-and-cancel-reselect', async () => {
      await clearApproach();
      await placePet(primaryDisplay.boundsDip.x + 220, primaryDisplay.boundsDip.y + primaryDisplay.boundsDip.height - 540);
      await launchScenarioFixture('main', 'WBFM T64 Visual Fixture (empty)', Math.round(physW * 0.56), Math.round(physH * 0.18), 'empty');
      const fixtureShot = await captureFixtureBaseline('empty');
      const primaryEl = await observeElement(fixtureInfo, 'primaryButton');
      const emptyTarget = makeTarget({
        el: primaryEl, info: fixtureInfo, targetId: 't64-t4-empty', kind: 'button',
        verificationState: 'needs_confirmation', actionable: false, confidence: 0.5,
      });
      const res = await startApproach({ target: emptyTarget, roamingAllowed: false });
      const ev = await waitLooking(emptyTarget.targetId);
      const domWait = await waitDom((d) => d.present === true && Boolean(d.prompt) &&
        d.prompt.candidatesUnavailable === 'true', 3500, 'empty-dom');
      const frameEmpty = await captureFrame({
        seq: 9, id: 't4-empty-candidates', title: 'T4 空候选：明确提示「暂时无法列出候选」+ 禁用确认',
        subtitle: '只允许「重选/取消」 · 不自动选一/不确认不明目标 · 不确定语气',
        includeOverlay: true,
      });
      const cancelOut = await clickTestId('pet-target-cancel');
      const stoppedCancel = await waitStopped(ev.generation ?? 0, 5000);
      const cancelGone = await waitDom((d) => !d.present && !d.prompt, 3000, 'empty-cancel-gone');
      const frameCancelCleanup = await captureFrame({
        seq: 10, id: 't4-cancel-cleanup', title: 'T7 取消路径：CDP 点击「取消」后清理完成',
        subtitle: '主进程 stopped/user-cancelled · 高亮/提示/全屏框全部清除 · 旧代际不复活',
        includeOverlay: false, expectActive: false,
      });
      // 重选路径：新多义会话 → 选候选 → CDP 重选 → stopped/reselect
      const dupA = await observeElement(fixtureInfo, 'duplicateButtonA');
      const dupB = await observeElement(fixtureInfo, 'duplicateButtonB');
      const now = Date.now();
      const multiTarget2 = makeTarget({
        el: dupA, info: fixtureInfo, targetId: 't64-t4-reselect', kind: 'button',
        verificationState: 'needs_confirmation', actionable: false, confidence: 0.5,
      });
      const cands2 = [
        makeCandidate({
          el: dupA, info: fixtureInfo, candidateId: 'cand-a', labelSummary: 'Duplicate Action（上）',
          confidence: 0.72, targetId: 't64-t4-reselect-a', observedAt: now, expiresAt: now + 120_000,
        }),
        makeCandidate({
          el: dupB, info: fixtureInfo, candidateId: 'cand-b', labelSummary: 'Duplicate Action（下）',
          confidence: 0.64, targetId: 't64-t4-reselect-b', observedAt: now, expiresAt: now + 120_000,
        }),
      ];
      const res2 = await startApproach({ target: multiTarget2, candidates: cands2, roamingAllowed: false });
      const ev2 = await waitLooking(multiTarget2.targetId);
      const dom2 = await waitDom((d) => d.present === true && Boolean(d.prompt), 3500, 'reselect-dom');
      const selectA = await clickTestId('pet-target-candidate-cand-a');
      await waitDom((d) => (d.prompt?.buttons ?? []).some((b) => b.testid === 'pet-target-candidate-cand-a' && b.selected), 2000, 'reselect-select');
      const reselectOut = await clickTestId('pet-target-reselect');
      const stoppedReselect = await waitStopped(ev2.generation ?? 0, 5000);
      const reselectGone = await waitDom((d) => !d.present && !d.prompt, 3000, 'reselect-gone');
      const checks = {
        commandOk: res.status === 200 && res.json?.ok === true && res2.status === 200 && res2.json?.ok === true,
        emptyPromptCopyAndDisabled: domWait.ok === true &&
          domWait.dom.prompt.title === '暂时无法列出候选' &&
          domWait.dom.prompt.buttons.find((b) => b.testid === 'pet-target-confirm')?.disabled === true &&
          domWait.dom.prompt.buttons.filter((b) => b.index).length === 0,
        emptyLabelInsideViewport: frameEmpty.dom.label?.insideViewport === true,
        cancelCdpStopsAndCleans: cancelOut.ok === true && stoppedCancel.stopReason === 'user-cancelled' &&
          cancelGone.ok === true && frameCancelCleanup.dom.present === false && frameCancelCleanup.dom.prompt === null,
        overlayHiddenAfterCancel: frameCancelCleanup.overlay?.visible === false,
        reselectCdpStopsReselect: dom2.ok === true && selectA.ok === true && reselectOut.ok === true &&
          stoppedReselect.stopReason === 'reselect' && reselectGone.ok === true,
        framesRendered: frameEmpty.bytes > 1000 && frameCancelCleanup.bytes > 1000,
      };
      const cleanup = await closeCurrentFixture();
      captureStates.empty = {
        fixtureShot, cancelOut, cancelStopReason: stoppedCancel.stopReason,
        reselectOut, reselectStopReason: stoppedReselect.stopReason, reselectGone: reselectGone.ok,
        fixtureCleanup: cleanup,
      };
      return { status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL', details: { checks, frames: [frameEmpty.id, frameCancelCleanup.id] } };
    });

    // ── 场景 7：低置信不确定语气（confidence 0.45 verified，黄色虚线框 + 可能文案） ──
    await visualStep('visual-low-confidence-uncertain-tone', async () => {
      await clearApproach();
      await placePet(primaryDisplay.boundsDip.x + 220, primaryDisplay.boundsDip.y + primaryDisplay.boundsDip.height - 540);
      await launchScenarioFixture('main', 'WBFM T64 Visual Fixture (low-confidence)', Math.round(physW * 0.56), Math.round(physH * 0.18), 'low');
      const fixtureShot = await captureFixtureBaseline('low');
      const primaryEl = await observeElement(fixtureInfo, 'primaryButton');
      const lowTarget = makeTarget({
        el: primaryEl, info: fixtureInfo, targetId: 't64-low-confidence', kind: 'button',
        verificationState: 'verified', actionable: true, confidence: 0.45,
      });
      const res = await startApproach({ target: lowTarget, roamingAllowed: false });
      const ev = await waitLooking(lowTarget.targetId);
      const domWait = await waitDom((d) => d.present === true && Boolean(d.prompt) &&
        d.prompt.title === '可能是这个，是吗？', 3500, 'low-dom');
      const frame = await captureFrame({
        seq: 11, id: 'low-confidence-uncertain', title: '低置信不确定语气：黄色虚线框 + 「可能」文案',
        subtitle: 'confidence=0.45（<0.6） · 标题「可能是这个，是吗？」+ 提示「不确定，请由你点选确认」 · 不使用确定语气',
        includeOverlay: true,
      });
      const checks = {
        commandOk: res.status === 200 && res.json?.ok === true,
        uncertainCopy: domWait.ok === true && domWait.dom.prompt.title === '可能是这个，是吗？' &&
          domWait.dom.prompt.hint === '不确定，请由你点选确认' &&
          domWait.dom.layer.tone === 'uncertain' && domWait.dom.label.text === '可能在这附近',
        labelInsideViewport: frame.dom.label?.insideViewport === true,
        overlayVisible: frame.overlay?.visible === true,
        frameRendered: frame.bytes > 1000,
      };
      const clearOut = await clearApproach();
      const cleanup = await closeCurrentFixture();
      captureStates.lowConfidence = { sessionKey: `${ev.snapshot?.sessionId}:${ev.snapshot?.epoch}`, fixtureShot, clearOut, fixtureCleanup: cleanup };
      return { status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL', details: { checks, frame } };
    });

    // ── 帧序列 MP4 走查录屏（由本机自有窗口实拍帧合成，非实时桌面录屏） ──
    await step('visual-walkthrough-video', async () => {
      if (frames.length === 0) return { status: 'FAIL', details: { reason: '没有已生成帧' } };
      const listPath = path.join(rawDir, 'frames.txt');
      const lines = [];
      for (const frame of frames) {
        const abs = path.join(path.dirname(metadataPath), frame.file);
        lines.push(`file '${abs.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`);
        lines.push('duration 2.6');
      }
      lines.push(`file '${path.join(path.dirname(metadataPath), frames[frames.length - 1].file).replace(/\\/g, '/').replace(/'/g, "'\\''")}'`);
      writeFileSync(listPath, `${lines.join('\n')}\n`, 'utf8');
      const videoPath = path.join(framesDir, 'ac7-walkthrough-20261220.mp4');
      const ff = spawnSync('ffmpeg', [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-f', 'concat', '-safe', '0', '-i', listPath,
        '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2,fps=30,format=yuv420p',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24',
        '-pix_fmt', 'yuv420p', '-movflags', '+faststart', videoPath,
      ], { encoding: 'utf8', timeout: 120_000, windowsHide: true });
      if (ff.error || ff.status !== 0 || !existsSync(videoPath)) {
        videoResult = { ok: false, error: sanitizeError(ff.error ?? ff.stderr ?? `exit=${ff.status}`), note: 'ffmpeg 不可用或编码失败；截图证据仍完整。' };
        return { status: 'UNCOVERED', details: videoResult };
      }
      videoResult = {
        ok: true, file: `${FRAMES_DIRNAME}/ac7-walkthrough-20261220.mp4`,
        bytes: readFileSync(videoPath).length, frameCount: frames.length,
        note: '由本机隔离自有窗口（fixture/pet/overlay）实拍帧合成，非实时桌面录屏；不含用户桌面内容。',
      };
      return { status: 'PASS', details: videoResult };
    });

    // ── 只读路由与清理 ──
    await step('readonly-write-routes-zero', async () => {
      const forbiddenCalls = routeLog.filter((r) => r.kind === 'forbidden' || FORBIDDEN_ROUTES.has(r.route));
      const unknownChannelCalls = routeLog.filter((r) => r.route.startsWith('/') &&
        !READ_ONLY_CHANNEL_ROUTES.has(r.route) && !PET_ROUTES.has(r.route) && !FORBIDDEN_ROUTES.has(r.route));
      const counts = {};
      for (const r of routeLog) counts[r.route] = (counts[r.route] ?? 0) + 1;
      const pass = forbiddenCalls.length === 0 && unknownChannelCalls.length === 0 &&
        Object.keys(counts).every((route) => READ_ONLY_CHANNEL_ROUTES.has(route) || PET_ROUTES.has(route));
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          counts, forbiddenRouteCalls: forbiddenCalls.length,
          unknownRoutes: unknownChannelCalls.map((r) => r.route),
          note: '桌面控制通道仅只读 /displays/list、/windows/list、/uia/list；桌宠命令仅 /pet/status、/pet/command 白名单；渲染层点击仅 CDP 注入 pet 页自身坐标；无桌面写/激活/输入路由。',
        },
      };
    });

    await closeCurrentFixture();
    const cleanupNow = await cleanupRuntime({
      electron: resourceState?.electron,
      next: resourceState?.next,
      fixtureServer: null,
      ports,
      electronPid: resourceState?.electron?.pid ?? null,
    });
    cleanupNow.fixtureCleanups = fixtureCleanups;
    cleanupNow.fixtureProcessAlive = fixtureCleanups.some((f) => f.aliveAfter === true);
    cleanupNow.electronProcessAlive = Boolean(cleanupNow.electronProcessAlive || cleanupNow.fixtureProcessAlive);
    cleanupEvidence = cleanupNow;
    resourceState = null;
    await step('cleanup-resources-released', async () => {
      const cleanupChecks = {
        electronCloseOk: cleanupNow.steps?.electronClose === 'ok',
        electronProcessAliveFalse: cleanupNow.electronProcessAlive === false,
        nextStopOk: cleanupNow.steps?.nextStop === 'ok',
        allPortsFree: cleanupNow.allPortsFree === true,
        fixtureProcessAliveFalse: cleanupNow.fixtureProcessAlive === false,
        allFixturesClosedByMessage: fixtureCleanups.every((f) => f.closedByMessage === true && f.aliveAfter === false),
      };
      return { status: Object.values(cleanupChecks).every(Boolean) ? 'PASS' : 'FAIL', details: { checks: cleanupChecks, cleanup: cleanupNow } };
    });

    notes.push('视觉证据包仅捕获本工装自有窗口并合成到中性背景：fixture 窗口置顶裁剪（区域仅覆盖自有 fixture 窗口）、隔离 Electron pet 页透明截图、隔离 Electron 全屏 overlay 透明页截图；不使用桌面整屏截图，不包含用户桌面/其他应用内容。');
    notes.push('走查视频由 MP4 帧序列（各帧 2.6s）编码合成，属于“从最新 HEAD 隔离运行实拍帧生成的走查录屏”，非用户实时桌面录屏；AC-7 最终评分与用户录屏仍须由用户按 ac7-review-packet.md 完成，本证据包不代填评分、不宣称 AC-7 通过。');
    notes.push('T6-4 产品 UX 修复：边缘高亮标签改用安全落位（resolveIndicatorLabelPlacement + 容器 inset-x-2/三分对齐/底部上移），修复左缘标签 rect.x=-18 被裁剪；多义候选增加序号徽标与 data-candidate-index；已确认后显示「已确认 · 点击别处可取消」恢复提示（pointer-events:none），并真机验证点击 pet 窗口背景可取消清理。');
    notes.push('隔离运行时：独立 Next dev 42359 / Electron CDP 43159 / 数据根 D:/caches/temp/wbfm-v79-task6-ac7-visual；未改 hosts/依赖/ACL/系统环境；Next dev-only nextjs-portal 在 pet 页由工装隐藏（仅隔离测试页，不改产品代码/生产构建不存在）。');

    const failures = checks.filter((c) => c.status === 'FAIL');
    const uncovered = checks.filter((c) => c.status === 'UNCOVERED');
    const evidence = {
      schema: '7.9-task6-ac7-visual-capture-v1',
      task: 'v7.9 Task 6 T6-4',
      capturedAt: new Date().toISOString(),
      startedAt,
      script: 'scripts/avatar/v79-task6-ac7-visual-capture.mjs',
      fixtureScript: 'scripts/avatar/v79-task2-uia-fixture.ps1',
      runCommand: 'node scripts/avatar/v79-task6-ac7-visual-capture.mjs',
      repoHeadAtStart: currentHeadShort(),
      passed: failures.length === 0,
      status: failures.length > 0 ? 'failed' : ((uncovered.length > 0) ? 'passed-with-uncovered' : 'passed'),
      summary: {
        total: checks.length,
        passed: checks.filter((c) => c.status === 'PASS').length,
        failed: failures.length,
        uncovered: uncovered.length,
        frames: frames.length,
        video: videoResult?.ok === true ? 1 : 0,
      },
      checks,
      frames: frames.map((f) => ({
        seq: f.seq, id: f.id, title: f.title, subtitle: f.subtitle, file: f.file, bytes: f.bytes,
        overlay: f.overlay, overlayShotVia: f.overlayShotVia,
        label: f.dom.label, confirmedHint: f.dom.confirmedHint,
        prompt: f.dom.prompt ? {
          tone: f.dom.prompt.tone, title: f.dom.prompt.title, hint: f.dom.prompt.hint,
          requiresSelection: f.dom.prompt.requiresSelection,
          candidatesUnavailable: f.dom.prompt.candidatesUnavailable,
          rect: f.dom.prompt.rect,
          buttons: f.dom.prompt.buttons,
        } : null,
        mainEventPhase: f.mainEvent?.phase ?? null,
        mainEventStopReason: f.mainEvent?.stopReason ?? null,
      })),
      video: videoResult,
      environment: {
        os: os.platform(), osRelease: os.release(), node: process.version,
        electron: electronEnv?.version ?? null, isPackaged: electronEnv?.isPackaged ?? null,
        fixtureKind: 'powershell-wpf-synthetic-standard-controls',
        modelId: MODEL_ID,
        displayCount: displays.length,
        geometryVersion: geometry?.geometryVersion ?? null,
        primaryDisplay: primaryDisplay ? {
          displayId: primaryDisplay.displayId, scaleFactor: primaryDisplay.scaleFactor,
          boundsDip: primaryDisplay.boundsDip, boundsPhysical: primaryDisplay.boundsPhysical,
        } : null,
        framesDir: `docs/plan/archive/v7/v7.9/evidence/${FRAMES_DIRNAME}`,
        rawDirLabel: 'D:/caches/temp/wbfm-v79-task6-ac7-visual',
      },
      ports: { nextDev: DEV_PORT, electronDebug: DEBUG_PORT },
      captureStates,
      interruptions,
      cleanup: cleanupEvidence,
      failures,
      uncovered,
      findings,
      notes,
    };
    const pre = JSON.stringify({ evidence, frames });
    const rawChecks = [];
    const seen = new Set();
    for (const item of rawSensitive) {
      if (!item?.value) continue;
      const key = `${item.numeric ? 'n' : 's'}:${item.value}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const found = item.numeric
        ? new RegExp(`(^|[^0-9])${String(item.value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^0-9]|$)`).test(pre)
        : pre.includes(item.value);
      rawChecks.push({ label: item.label, present: found });
    }
    const userProfile = process.env.USERPROFILE ?? '';
    const redaction = {
      rawFindings: rawChecks,
      tokenAbsent: !petToken || !pre.includes(petToken),
      allRawValuesAbsent: rawChecks.every((r) => r.present === false),
      localUserPathAbsent: !userProfile || !pre.toLowerCase().includes(userProfile.toLowerCase()),
    };
    redaction.passed = redaction.tokenAbsent && redaction.allRawValuesAbsent && redaction.localUserPathAbsent;
    evidence.redaction = redaction;
    if (!redaction.passed) {
      evidence.passed = false;
      evidence.status = 'failed';
      evidence.failures.push({ id: 'evidence-redaction', status: 'FAIL', details: redaction });
      evidence.findings.push({ id: 'evidence-redaction-failed', severity: 'blocker', message: '视觉证据脱敏扫描失败。' });
    }
    await mkdir(path.dirname(metadataPath), { recursive: true });
    await writeFile(metadataPath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify({
      outPath: metadataPath, framesDir, passed: evidence.passed, status: evidence.status,
      summary: evidence.summary, video: videoResult,
      failures: evidence.failures.map((f) => ({ id: f.id, error: f.error ?? null })),
      uncovered: evidence.uncovered.map((u) => u.id),
      redaction: { passed: redaction.passed, rawFindings: rawChecks.filter((r) => r.present) },
      cleanup: cleanupEvidence,
    }, null, 2));
    if (evidence.failures.length) process.exitCode = 1;
  } catch (error) {
    const message = sanitizeError(error);
    findings.push({ stage: 'task6-t4-capture', severity: 'blocker', message });
    const cleanupNow = await (async () => {
      if (fixture) {
        try { fixtureCleanups.push(await closeFixture(fixture, fixtureInfo, win32)); } catch { /* ignore */ }
        fixture = null;
      }
      if (resourceState) {
        try {
          return await cleanupRuntime({
            electron: resourceState.electron,
            next: resourceState.next,
            fixtureServer: null,
            ports,
            electronPid: resourceState.electron?.pid ?? null,
          });
        } catch (cleanupError) { return { error: sanitizeError(cleanupError) }; }
      }
      return null;
    })();
    cleanupEvidence = cleanupNow;
    const failures = checks.filter((c) => c.status === 'FAIL');
    const uncovered = checks.filter((c) => c.status === 'UNCOVERED');
    const evidence = {
      schema: '7.9-task6-ac7-visual-capture-v1',
      task: 'v7.9 Task 6 T6-4',
      capturedAt: new Date().toISOString(),
      startedAt,
      script: 'scripts/avatar/v79-task6-ac7-visual-capture.mjs',
      fixtureScript: 'scripts/avatar/v79-task2-uia-fixture.ps1',
      repoHeadAtStart: currentHeadShort(),
      passed: false,
      status: /端口已被占用/.test(message) ? 'blocked-port-busy' : 'blocked',
      summary: {
        total: checks.length,
        passed: checks.filter((c) => c.status === 'PASS').length,
        failed: failures.length,
        uncovered: uncovered.length,
        frames: frames.length,
        video: videoResult?.ok === true ? 1 : 0,
      },
      checks, frames, video: videoResult,
      environment: { os: os.platform(), osRelease: os.release(), node: process.version, rawDirLabel: 'D:/caches/temp/wbfm-v79-task6-ac7-visual' },
      ports: { nextDev: DEV_PORT, electronDebug: DEBUG_PORT },
      cleanup: cleanupNow,
      failures, uncovered,
      blockers: [{ stage: 'task6-t4-capture', message }],
      findings, notes,
    };
    await mkdir(path.dirname(metadataPath), { recursive: true });
    await writeFile(metadataPath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify({ outPath: metadataPath, status: evidence.status, blockers: evidence.blockers, cleanup: cleanupNow }, null, 2));
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error('[v79-t6-t4] fatal:', sanitizeError(error));
  process.exitCode = 1;
});
