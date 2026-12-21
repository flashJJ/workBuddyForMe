/**
 * v7.9 Task 6 T6-1 全屏桌面目标指示层（Target Highlight overlay）真机矩阵。
 *
 * 隔离运行：独立 Next dev 42356 / Electron CDP 43156 / 数据根 D:/caches/temp/wbfm-v79-task6-overlay/data；
 * 不改 hosts/依赖/ACL/系统环境；不操作用户应用。
 *
 * 覆盖（对应 docs/plan/archive/v7/v7.9/closure-plan.md 波次 2 T6-1）：
 * 1) 3 屏 / 150%·175% 缩放 / 副屏负坐标：overlay 窗口出现在正确显示器，目标框位置与裁剪（含部分越界与完全越界隐藏）正确；
 * 2) looking / arrived / indicating 显示；取消、TTL 过期、换模型、窗口关闭、显示几何变化隐藏；
 * 3) overlay 根与装饰 pointer-events:none、无脚本/可聚焦元素；真实 Win32 点击穿透到自有 fixture 按钮；
 *    pet 与 overlay 不抢焦点、不改变前台句柄；
 * 4) overlay 写窗单列且不破坏 pet 仲裁统计；overlay 页面/URL 不透传 targetId/路径/句柄/PID 等隐私字段。
 *
 * 边界：
 * - 桌面控制通道只调用只读路由 /displays/list、/windows/list、/uia/list；
 * - 桌宠命令只走 /pet/command 白名单（真实 pet Bearer）；
 * - 不调用 /windows/focus、/input/*、/app/launch、/browser/* 等写/激活路由；
 * - 真实点击仅通过 harness Win32 对自有 WPF fixture 按钮执行，点击前以 WindowFromPoint 确认命中 fixture 自身且非 overlay；
 * - arrived 相位：启用只读 reobserve 时 coordinator 在 onArrival 后直接 confirm 并 emit indicating，不对外 emit arrived；
 *   本脚本在真实 DisplayGeometry 与真实 overlay 窗口上直连生产 ApproachOverlayBridge.sync 验证 arrived 渲染与隐藏（证据明确标注注入路径）；
 * - 显示几何变化：通过隔离 Electron 主进程触发既有 screen 'display-metrics-changed' 事件驱动真实 DisplayGeometryRegistry 刷新，
 *   不改系统分辨率；
 * - 证据仅保留脱敏摘要（原始句柄/PID/token/本地路径/原始 overlay URL 与 HTML 不落盘）。
 *
 * 用法（运行前先 pnpm --filter @wbfm/shared build 与 pnpm --filter @wbfm/desktop build）：
 *   node scripts/avatar/v79-task6-overlay-matrix.mjs
 *     [--out=docs/plan/archive/v7/v7.9/evidence/task6-overlay-matrix-20261220.json]
 *     [--raw-dir=D:/caches/temp/wbfm-v79-task6-overlay]
 */
/* global document, window, getComputedStyle, location, globalThis */
import { createHash, randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { _electron as electronLauncher } from 'playwright';
import {
  DESKTOP_DIR, ELECTRON_EXE, REPO_ROOT, cleanupRuntime, channelPost, killTree, parseCliArgs,
  pidAlive, prepareIsolatedData, requirePortsFree, round, sanitizeError, sleep, startNextDev,
  waitForDiscovery,
} from './v79-isolated-runtime.mjs';
import { task7MainPatch } from './locomotion/v78-task7-probes.mjs';

const DEV_PORT = 42356;
const DEBUG_PORT = 43156;
const DEFAULT_RAW_DIR = 'D:/caches/temp/wbfm-v79-task6-overlay';
const DEFAULT_OUT = 'docs/plan/archive/v7/v7.9/evidence/task6-overlay-matrix-20261220.json';
const FIXTURE_SCRIPT = path.join(REPO_ROOT, 'scripts', 'avatar', 'v79-task2-uia-fixture.ps1');
const MAIN_TITLE = 'WBFM V79 Task6 Overlay Fixture';
const MODEL_ID = 'vrm:builtin:feibi';
const ALT_MODEL_ID = 'vrm:builtin:xuetuan';
const TTL_MS = 3500;
const EXPIRY_REASONS = new Set(['target-expired', 'expired']);
/** 外部只读信号/宿主交互导致的会话中断（T6-2 专项覆盖）；T6-1 记录并重试，避免宿主点击噪声造成假失败。 */
const EXTERNAL_INTERRUPT_REASONS = new Set(['user-clicked-elsewhere', 'occluded', 'scroll-gone', 'window-closed']);
const READ_ONLY_CHANNEL_ROUTES = new Set(['/displays/list', '/windows/list', '/uia/list']);
const PET_ROUTES = new Set(['/pet/status', '/pet/command']);
const FORBIDDEN_ROUTES = new Set([
  '/windows/focus', '/input/mouse-move', '/input/mouse-click', '/input/mouse-scroll',
  '/input/keyboard-type', '/input/keyboard-press', '/app/launch',
  '/browser/open', '/browser/read', '/browser/snapshot', '/browser/click', '/browser/type', '/browser/close',
  '/screen/snapshot',
]);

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
function sameRect(a, b, tol = 0.01) {
  if (!a || !b) return false;
  return ['x', 'y', 'width', 'height'].every((k) => Math.abs(a[k] - b[k]) <= tol);
}
function roundRect(rect, digits = 3) {
  if (!rect) return null;
  return {
    x: round(rect.x, digits), y: round(rect.y, digits),
    width: round(rect.width, digits), height: round(rect.height, digits),
  };
}
/** 与 target-highlight-contract.ts 同口径：显示 bounds 取整，目标裁剪到显示并给出边缘标记。 */
function expectedClip(displayBoundsDip, targetRect) {
  const display = {
    x: Math.round(displayBoundsDip.x), y: Math.round(displayBoundsDip.y),
    width: Math.round(displayBoundsDip.width), height: Math.round(displayBoundsDip.height),
  };
  const left = Math.max(targetRect.x, display.x);
  const top = Math.max(targetRect.y, display.y);
  const right = Math.min(targetRect.x + targetRect.width, display.x + display.width);
  const bottom = Math.min(targetRect.y + targetRect.height, display.y + display.height);
  const width = right - left;
  const height = bottom - top;
  if (!(width > 0) || !(height > 0)) return { status: 'hidden' };
  return {
    status: 'visible',
    local: { left: round(left - display.x, 3), top: round(top - display.y, 3), width: round(width, 3), height: round(height, 3) },
    clipped: {
      left: targetRect.x < display.x,
      top: targetRect.y < display.y,
      right: targetRect.x + targetRect.width > display.x + display.width,
      bottom: targetRect.y + targetRect.height > display.y + display.height,
    },
  };
}

/** 仅在 overlay 页面执行（被 toString 后经 webContents.executeJavaScript 注入）；不得引用外部变量。 */
function overlayDomProbe() {
  const pick = (selector) => document.querySelector(selector);
  const frameEl = pick('.frame');
  let frame = null;
  if (frameEl) {
    const cs = getComputedStyle(frameEl);
    const r = frameEl.getBoundingClientRect();
    frame = {
      styleLeft: parseFloat(cs.left), styleTop: parseFloat(cs.top),
      styleWidth: parseFloat(cs.width), styleHeight: parseFloat(cs.height),
      rectLeft: r.left, rectTop: r.top, rectWidth: r.width, rectHeight: r.height,
      borderStyle: cs.borderStyle,
    };
  }
  const nonNone = [];
  for (const el of [document.documentElement, document.body, ...(document.body ? document.querySelectorAll('body *') : [])]) {
    if (!el) continue;
    const pe = getComputedStyle(el).pointerEvents;
    if (pe !== 'none') {
      nonNone.push(`${el.tagName || ''}${el.className ? `.${String(el.className).replace(/\s+/g, '.')}` : ''}`);
    }
  }
  const tags = Array.from(new Set(Array.from(document.querySelectorAll('*')).map((el) => el.tagName.toLowerCase()))).sort();
  return {
    title: document.title,
    bodyClass: document.body ? document.body.className : null,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    elementCount: document.querySelectorAll('*').length,
    frame,
    corners: document.querySelectorAll('.corner').length,
    edges: {
      left: Boolean(pick('.edge-left')), top: Boolean(pick('.edge-top')),
      right: Boolean(pick('.edge-right')), bottom: Boolean(pick('.edge-bottom')),
    },
    pointerEventsNonNone: nonNone,
    allPointerEventsNone: nonNone.length === 0,
    scriptCount: document.querySelectorAll('script').length,
    focusableCount: document.querySelectorAll('button,a[href],input,select,textarea,[tabindex]:not([tabindex="-1"]),[contenteditable="true"]').length,
    formControlCount: document.querySelectorAll('a,button,input,select,textarea,iframe,object,embed').length,
    tags,
    html: document.documentElement.outerHTML,
  };
}
const OVERLAY_DOM_PROBE_SOURCE = `(${overlayDomProbe.toString()})()`;

function summarizeDom(dom) {
  if (!dom) return null;
  const { html, ...rest } = dom;
  return { ...rest, htmlDigest: digestText(html), htmlLength: html ? html.length : 0 };
}
function near(a, b, tol = 0.6) {
  return typeof a === 'number' && Number.isFinite(a) && Math.abs(a - b) <= tol;
}
function domMatchesExpected(dom, expected, tone = 'default') {
  if (!dom || !dom.frame) return false;
  if (dom.title !== 'Target Highlight') return false;
  if (dom.bodyClass !== `tone-${tone}`) return false;
  if (dom.corners !== 4) return false;
  const f = dom.frame;
  return near(f.styleLeft, expected.local.left) && near(f.styleTop, expected.local.top) &&
    near(f.styleWidth, expected.local.width) && near(f.styleHeight, expected.local.height) &&
    dom.edges.left === expected.clipped.left && dom.edges.top === expected.clipped.top &&
    dom.edges.right === expected.clipped.right && dom.edges.bottom === expected.clipped.bottom;
}
function domChecks(dom, expected, tone, display) {
  if (!dom || !dom.frame) return { domPresent: false };
  const f = dom.frame;
  const local = expected.status === 'visible' ? expected.local : null;
  const clipped = expected.status === 'visible' ? expected.clipped : null;
  const localRectMatches = Boolean(local) && near(f.styleLeft, local.left) && near(f.styleTop, local.top) &&
    near(f.styleWidth, local.width) && near(f.styleHeight, local.height) &&
    near(f.rectLeft, local.left) && near(f.rectTop, local.top) &&
    near(f.rectWidth, local.width) && near(f.rectHeight, local.height);
  const edgesMatch = Boolean(clipped) && dom.edges.left === clipped.left && dom.edges.top === clipped.top &&
    dom.edges.right === clipped.right && dom.edges.bottom === clipped.bottom;
  return {
    domPresent: true,
    titleMatch: dom.title === 'Target Highlight',
    toneMatch: dom.bodyClass === `tone-${tone}`,
    dashedBorderWhenUncertain: tone === 'uncertain' ? f.borderStyle === 'dashed' : f.borderStyle === 'solid',
    corners4: dom.corners === 4,
    localRectMatches,
    edgesMatch,
    pointerAllNone: dom.allPointerEventsNone === true,
    zeroScript: dom.scriptCount === 0,
    zeroFocusable: dom.focusableCount === 0,
    zeroFormControl: dom.formControlCount === 0,
    innerSizeMatches: Math.abs(dom.innerWidth - Math.round(display.boundsDip.width)) <= 1 &&
      Math.abs(dom.innerHeight - Math.round(display.boundsDip.height)) <= 1,
  };
}
function allDomChecksTrue(checks) {
  return Object.values(checks).length > 1 &&
    Object.entries(checks).every(([key, value]) => key === 'domPresent' ? value === true : (typeof value === 'boolean' ? value : true));
}
function summarizeOverlayWindows(info) {
  if (!info) return null;
  return {
    overlayCount: info.overlayCount,
    visibleCount: info.visibleCount,
    overlays: info.overlays.map((o) => ({
      title: o.title,
      urlPrefix: typeof o.rawUrl === 'string' ? o.rawUrl.slice(0, 32) : null,
      urlDigest: digestText(o.rawUrl),
      urlLength: typeof o.rawUrl === 'string' ? o.rawUrl.length : null,
      bounds: o.bounds,
      visible: o.visible,
      focused: o.focused,
      alwaysOnTop: o.alwaysOnTop,
      fullscreen: o.fullscreen,
      focusable: o.focusable,
      matchedDisplayId: o.matchedDisplayId,
      hwndDigest: digestHandle(o.hwnd),
    })),
  };
}
function summarizeStats(statsNow) {
  if (!statsNow) return null;
  const s = statsNow.stats ?? {};
  const overlayWrites = (statsNow.overlayWrites ?? s.overlayWrites ?? []).map((w) => ({
    kind: w.kind, x: w.x, y: w.y, width: w.width, height: w.height,
    source: w.source, arbiter: w.arbiter,
  }));
  const writesSample = (statsNow.writes ?? []).slice(0, 3).map((w) => ({
    kind: w.kind, x: w.x, y: w.y, width: w.width, height: w.height,
    source: w.source, arbiter: w.arbiter,
  }));
  return {
    productCount: s.productCount ?? null,
    setupCount: s.setupCount ?? null,
    setPositionCount: s.setPositionCount ?? null,
    outsideArbiter: s.outsideArbiter ?? null,
    minGapMs: round(s.minGapMs ?? null, 2),
    maxGapMs: round(s.maxGapMs ?? null, 2),
    maxWritesIn1s: s.maxWritesIn1s ?? null,
    sizeKeys: s.sizeKeys ?? null,
    sources: s.sources ?? null,
    overlayCount: s.overlayCount ?? null,
    overlaySetPositionCount: s.overlaySetPositionCount ?? null,
    overlayWritesCount: overlayWrites.length,
    overlayWritesSample: overlayWrites.slice(0, 8),
    overlayWriteSizesAllDisplay: overlayWrites.length > 0 && overlayWrites.every((w) => w.source === 'overlay' && w.arbiter === false),
    rawStats: s.rawStats ?? null,
    writesCount: Array.isArray(statsNow.writes) ? statsNow.writes.length : null,
    writesSample,
  };
}

function powershellExe() {
  return `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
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
  const deadline = Date.now() + 4000;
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
    const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(uintptr_t h)');
    const IsIconic = user32.func('bool __stdcall IsIconic(uintptr_t h)');
    const ShowWindow = user32.func('bool __stdcall ShowWindow(uintptr_t h, int cmd)');
    const SetWindowPos = user32.func('bool __stdcall SetWindowPos(uintptr_t h, intptr_t after, int x, int y, int cx, int cy, uint flags)');
    const SetForegroundWindow = user32.func('bool __stdcall SetForegroundWindow(uintptr_t h)');
    const PostMessageW = user32.func('bool __stdcall PostMessageW(uintptr_t h, uint msg, uintptr_t w, intptr_t l)');
    const GetWindowRect = user32.func('bool __stdcall GetWindowRect(uintptr_t h, _Out_ int32_t* rect)');
    const BringWindowToTop = user32.func('bool __stdcall BringWindowToTop(uintptr_t h)');
    const AttachThreadInput = user32.func('bool __stdcall AttachThreadInput(uint32_t attach, uint32_t attachTo, bool on)');
    const SwitchToThisWindow = user32.func('void __stdcall SwitchToThisWindow(uintptr_t h, bool altTab)');
    const GetCurrentThreadId = kernel32.func('uint32_t __stdcall GetCurrentThreadId()');
    const Point = koffi.struct('WBFM_T6_POINT', { x: 'int32', y: 'int32' });
    const WindowFromPoint = user32.func('uintptr_t __stdcall WindowFromPoint(WBFM_T6_POINT pt)');
    const GetAncestor = user32.func('uintptr_t __stdcall GetAncestor(uintptr_t h, uint32_t flags)');
    const SetCursorPos = user32.func('bool __stdcall SetCursorPos(int x, int y)');
    const GetCursorPos = user32.func('bool __stdcall GetCursorPos(_Out_ WBFM_T6_POINT* pt)');
    const mouse_event = user32.func('void __stdcall mouse_event(uint32_t flags, int32_t dx, int32_t dy, uint32_t data, uintptr_t extra)');
    const num = (value) => Number(value ?? 0);
    return {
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
      isVisible: (h) => Boolean(IsWindowVisible(h)),
      isIconic: (h) => Boolean(IsIconic(h)),
      showWindow: (h, cmd) => Boolean(ShowWindow(h, cmd)),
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
      windowFromPoint: (x, y) => num(WindowFromPoint({ x: Math.round(x), y: Math.round(y) })),
      rootWindow: (h) => num(GetAncestor(h, 2)) || num(h),
      setCursorPos: (x, y) => Boolean(SetCursorPos(Math.round(x), Math.round(y))),
      getCursorPos: () => {
        const buf = Buffer.alloc(8);
        if (!GetCursorPos(buf)) return null;
        return { x: buf.readInt32LE(0), y: buf.readInt32LE(4) };
      },
      mouseDownLeft: () => mouse_event(0x0002, 0, 0, 0, 0),
      mouseUpLeft: () => mouse_event(0x0004, 0, 0, 0, 0),
      pointStruct: Point,
    };
  } catch {
    return null;
  }
}

function makeForegroundHelper(win32) {
  return {
    directFg: () => (win32 ? win32.fg() : null),
    activateOwn: async (hwnd) => {
      if (!win32 || !hwnd) return { ok: false, method: 'win32-unavailable', fgDigest: null };
      const before = win32.fg();
      if (before === hwnd) return { ok: true, method: 'already-foreground', fgDigest: digestHandle(before), changedFromOther: false };
      try { win32.setForeground(hwnd); } catch { /* ignore */ }
      await sleep(280);
      if (win32.fg() === hwnd) return { ok: true, method: 'SetForegroundWindow', fgDigest: digestHandle(win32.fg()), changedFromOther: before !== hwnd };
      try { win32.bringToTop(hwnd); win32.setForeground(hwnd); await sleep(280); } catch { /* ignore */ }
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
          await sleep(420);
        } finally {
          if (attached) { try { win32.attachThreadInput(curThread, fgThread, false); } catch { /* ignore */ } }
        }
      } catch { /* ignore */ }
      const ok = win32.fg() === hwnd;
      return { ok, method: 'AttachThreadInput+BringWindowToTop+SwitchToThisWindow', fgDigest: digestHandle(win32.fg()), changedFromOther: before !== hwnd };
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
    // 仅测试工装开启：暴露只读主进程 manager 句柄（产品仅 process.env.WBFM_T7==='1' 时挂出）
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
    windowGeneration: ev.windowGeneration ?? null,
    geometryVersion: ev.geometryVersion ?? null,
    generation: ev.generation ?? null,
    display: ev.display ? {
      displayId: ev.display.displayId, geometryVersion: ev.display.geometryVersion, scaleFactor: ev.display.scaleFactor,
    } : null,
    snapshot: {
      phase: s.phase ?? null, epoch: s.epoch ?? null, sessionId: s.sessionId ?? null,
      activityId: s.activityId ?? null, stopReason: s.stopReason ?? null,
      movementId: s.movementId ?? null, windowGeneration: s.windowGeneration ?? null,
      target: s.target ? {
        targetId: s.target.targetId ?? null,
        observationGeneration: s.target.observationGeneration ?? null,
        kind: s.target.kind ?? null,
        verificationState: s.target.verificationState ?? null,
        actionable: s.target.actionable ?? null,
        confidence: s.target.confidence ?? null,
        targetRect: s.target.targetRect ?? null,
      } : null,
      plan: s.plan ? { status: s.plan.status ?? null, reason: s.plan.reason ?? null, anchor: s.plan.anchor ?? null } : null,
      indication: s.indication ? {
        targetId: s.indication.targetId, observationGeneration: s.indication.observationGeneration,
        epoch: s.indication.epoch, sessionId: s.indication.sessionId, anchor: s.indication.anchor,
      } : null,
    },
    decision: ev.decision ? {
      outcome: ev.decision.outcome ?? null, accepted: ev.decision.accepted ?? null,
      phase: ev.decision.phase ?? null, reason: ev.decision.reason ?? null,
      epoch: ev.decision.epoch ?? null, sessionId: ev.decision.sessionId ?? null,
      targetId: ev.decision.targetId ?? null, movementId: ev.decision.movementId ?? null,
      windowGeneration: ev.decision.windowGeneration ?? null,
    } : null,
  };
}

function parseArgs(argv) {
  return parseCliArgs(argv, { out: DEFAULT_OUT, rawDir: DEFAULT_RAW_DIR });
}

function readClickLogCount(file) {
  try {
    if (!existsSync(file)) return 0;
    return readFileSync(file, 'utf8').split(/\r?\n/).filter((line) => line.trim().length > 0).length;
  } catch { return 0; }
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
  const blockers = [];
  const findings = [];
  const notes = [];
  const rawSensitive = [];
  const domSamples = [];
  const rawTiming = {};

  let fixtureMain = null;
  let mainInfo = null;
  let mainReady = null;
  let fixturePid = null;
  let discovery = null;
  let petToken = null;
  let win32 = null;
  let fgHelper = null;
  let petPage = null;
  let app = null;
  let resourceState = null;
  let geometry = null;
  let displays = [];
  let primaryDisplay = null;
  let primaryElementRaw = null;
  let primaryDipRect = null;
  let petInitial = null;
  let petHwndRaw = null;
  let matrixResults = null;
  let matrixStatsRaw = null;
  let privacyResult = null;
  let clickResult = null;
  let clickStatsRaw = null;
  let indicatingResult = null;
  let indicatingStatsRaw = null;
  let cancelResult = null;
  let expiryResult = null;
  let arrivedDirectResult = null;
  let geometryChangeResult = null;
  let modelChangeResult = null;
  let closeResult = null;
  let writeAttributionSummary = null;
  let foregroundFocusSummary = null;
  let cleanupEvidence = null;
  let electronEnvForEvidence = null;

  const record = (id, status, details, error = null) => {
    const entry = { id, status, details: details ?? null, ...(error ? { error } : {}) };
    checks.push(entry);
    console.log(`[v79-t6] ${id}: ${status}${error ? ` err=${error}` : ''}`);
    return entry;
  };
  const step = async (id, fn) => {
    try {
      const out = await fn();
      if (out && typeof out === 'object' && out.status) return record(id, out.status, out.details ?? null, out.error ?? null);
      return record(id, out === false ? 'FAIL' : 'PASS', out && out.details ? out.details : null);
    } catch (error) {
      const safe = sanitizeError(error);
      findings.push({ id: `${id}-error`, severity: 'high', message: safe });
      return record(id, 'FAIL', null, safe);
    }
  };

  const callChannel = async (route, body = {}) => {
    const kind = FORBIDDEN_ROUTES.has(route) ? 'forbidden' : (READ_ONLY_CHANNEL_ROUTES.has(route) ? 'readonly' : 'other');
    routeLog.push({ at: new Date().toISOString(), route, kind });
    return channelPost(discovery, route, body);
  };
  const callPet = async (route, body = {}, timeoutMs = 15_000) => {
    const kind = route === '/pet/status' ? 'pet-readonly' : 'pet-command';
    routeLog.push({ at: new Date().toISOString(), route, kind, action: typeof body?.action === 'string' ? body.action : null });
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
  const petIsOpen = () => app.evaluate(() => {
    const pm = globalThis.__wbfmPetManager;
    if (!pm) return null;
    try { return pm.isOpen?.() ?? null; } catch { return null; }
  });
  const petModelId = () => app.evaluate(() => {
    const pm = globalThis.__wbfmPetManager;
    try { return pm?.modelId ?? null; } catch { return null; }
  });
  const petWindowFocused = () => app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => {
      try { return w.webContents.getURL().includes('/pet'); } catch { return false; }
    });
    return win ? { focused: win.isFocused(), visible: win.isVisible(), bounds: win.getBounds() } : null;
  });
  const setupPetBounds = (rect) => app.evaluate(({ BrowserWindow }, targetRect) => {
    const win = BrowserWindow.getAllWindows().find((w) => {
      try { return w.webContents.getURL().includes('/pet'); } catch { return false; }
    });
    if (!win) return false;
    return globalThis.__wbfmT7?.setupBounds?.(win, targetRect) ?? false;
  }, rect);
  const resetStats = () => app.evaluate(() => globalThis.__wbfmT7?.reset?.());
  const setCapture = (opts) => app.evaluate((_electron, o) => globalThis.__wbfmT7?.setCapture?.(o) ?? null, opts);
  const readStats = () => app.evaluate(() => {
    const t = globalThis.__wbfmT7;
    if (!t) return null;
    return { stats: t.snapshot(), writes: t.writesSnapshot(), overlayWrites: t.overlayWritesSnapshot() };
  });
  const readOverlayBridgeVisible = () => app.evaluate(() => {
    const pm = globalThis.__wbfmPetManager;
    try { return pm?.approachOverlay?.isVisible?.() ?? null; } catch { return null; }
  });
  const readOverlayWindows = () => app.evaluate(({ BrowserWindow, screen }) => {
    const overlays = [];
    for (const win of BrowserWindow.getAllWindows()) {
      try {
        const rawUrl = win.webContents.getURL();
        const title = win.getTitle();
        const isOverlay = title === 'Target Highlight' || (rawUrl.startsWith('data:text/html') && rawUrl.includes('Target%20Highlight'));
        if (!isOverlay) continue;
        const bounds = win.getBounds();
        let hwnd = null;
        try {
          const buf = win.getNativeWindowHandle();
          hwnd = buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0);
        } catch { /* ignore */ }
        let focusable = null;
        try { focusable = typeof win.isFocusable === 'function' ? win.isFocusable() : null; } catch { /* ignore */ }
        let matchedDisplayId = null;
        try { matchedDisplayId = String(screen.getDisplayMatching(bounds).id); } catch { /* ignore */ }
        overlays.push({
          rawUrl, title, bounds,
          visible: win.isVisible(), focused: win.isFocused(),
          alwaysOnTop: win.isAlwaysOnTop(), fullscreen: win.isFullScreen(),
          focusable, matchedDisplayId, hwnd,
        });
      } catch { /* ignore */ }
    }
    return { overlayCount: overlays.length, visibleCount: overlays.filter((o) => o.visible).length, overlays };
  });
  const readOverlayDom = () => app.evaluate(async ({ BrowserWindow }, source) => {
    let win = null;
    for (const candidate of BrowserWindow.getAllWindows()) {
      try {
        const title = candidate.getTitle();
        const url = candidate.webContents.getURL();
        if (title === 'Target Highlight' || (url.startsWith('data:text/html') && url.includes('Target%20Highlight'))) {
          win = candidate;
          break;
        }
      } catch { /* ignore */ }
    }
    if (!win) return { found: false, dom: null, error: null };
    try {
      const dom = await win.webContents.executeJavaScript(source);
      return { found: true, dom, error: null };
    } catch (error) {
      return { found: true, dom: null, error: String(error?.message ?? error).slice(0, 160) };
    }
  }, OVERLAY_DOM_PROBE_SOURCE);
  const collectSensitiveFromOverlays = (info) => {
    for (const o of info?.overlays ?? []) {
      if (o.hwnd) rawSensitive.push({ label: 'overlay-hwnd', value: String(o.hwnd), numeric: true });
    }
  };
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

  const waitEvent = async (predicate, timeoutMs, label) => {
    const deadline = Date.now() + timeoutMs;
    let last = null;
    for (;;) {
      last = await mainEvent().catch(() => null);
      if (last && predicate(last)) return last;
      if (Date.now() > deadline) {
        throw new Error(`等待 approach 事件超时 ${label}: ${JSON.stringify({
          phase: last?.snapshot?.phase ?? null,
          stopReason: last?.snapshot?.stopReason ?? null,
          sessionId: last?.snapshot?.sessionId ?? null,
          targetId: last?.snapshot?.target?.targetId ?? null,
        })}`);
      }
      await sleep(80);
    }
  };
  const waitOverlayHidden = async (timeoutMs = 4000) => {
    const deadline = Date.now() + timeoutMs;
    let last = null;
    for (;;) {
      const info = await readOverlayWindows().catch(() => null);
      const bridge = await readOverlayBridgeVisible().catch(() => null);
      last = { info, bridge };
      if ((info?.visibleCount ?? 0) === 0 && bridge !== true) return last;
      if (Date.now() > deadline) return last;
      await sleep(90);
    }
  };
  const waitOverlayShown = async (timeoutMs = 4000) => {
    const deadline = Date.now() + timeoutMs;
    let last = null;
    for (;;) {
      const info = await readOverlayWindows().catch(() => null);
      const bridge = await readOverlayBridgeVisible().catch(() => null);
      last = { info, bridge };
      if ((info?.visibleCount ?? 0) > 0 && bridge !== false) {
        collectSensitiveFromOverlays(info);
        return last;
      }
      if (Date.now() > deadline) return last;
      await sleep(90);
    }
  };
  const waitOverlayDom = async (predicate, timeoutMs = 4000) => {
    const deadline = Date.now() + timeoutMs;
    let last = null;
    for (;;) {
      last = await readOverlayDom().catch(() => null);
      if (last?.found && last.dom && predicate(last.dom)) return last;
      if (Date.now() > deadline) return last;
      await sleep(100);
    }
  };

  const placePetOnDisplay = async (display, currentBounds) => {
    let bounds = currentBounds ?? await petBoundsNow();
    if (!bounds) return { placed: false, requested: null, actual: null, ctx: null, matched: false };
    const petW = bounds.width;
    const petH = bounds.height;
    const requested = {
      x: Math.round(display.boundsDip.x + Math.max(24, Math.min(160, (display.boundsDip.width - petW) / 4))),
      y: Math.round(display.boundsDip.y + display.boundsDip.height - petH - Math.max(40, Math.min(140, display.boundsDip.height * 0.12))),
      width: petW, height: petH,
    };
    const placed = await setupPetBounds(requested);
    let actual = null;
    let ctx = null;
    for (let i = 0; i < 12; i += 1) {
      await sleep(180);
      actual = await petBoundsNow();
      ctx = await petSpatialContext();
      if (ctx?.displayId === display.displayId) break;
    }
    return { placed, requested, actual, ctx, matched: Boolean(ctx?.displayId === display.displayId) };
  };
  const makeTarget = ({ targetId, rect, display, observedAt, expiresAt, observationGeneration = 1, actionable = true, verificationState = 'verified', confidence = 0.8, providerIdentity }) => ({
    targetId,
    observationGeneration,
    providerIdentity: providerIdentity ?? {
      provider: 'uia',
      windowHandle: String(mainInfo?.handle ?? '1'),
      processId: fixturePid ?? 1,
      uiaPath: 'RuntimeId:v79-t6-overlay-synthetic',
    },
    kind: 'button',
    verificationState,
    actionable,
    confidence,
    targetRect: {
      space: 'dipGlobal',
      x: rect.x, y: rect.y, width: rect.width, height: rect.height,
      displayId: display.displayId,
      scaleFactor: display.scaleFactor,
      geometryVersion: display.geometryVersion,
      observedAt,
    },
    approachAnchor: null,
    observedAt,
    expiresAt,
  });
  const baseRectForDisplay = (display) => {
    if (display.displayId === primaryDisplay?.displayId && rectValid(primaryDipRect)) {
      return {
        x: primaryDipRect.x, y: primaryDipRect.y,
        width: primaryDipRect.width, height: primaryDipRect.height,
      };
    }
    const width = Math.round(Math.min(240, Math.max(120, display.boundsDip.width * 0.2)));
    const height = Math.round(Math.min(120, Math.max(64, display.boundsDip.height * 0.12)));
    return {
      x: display.boundsDip.x + Math.round((display.boundsDip.width - width) / 2),
      y: display.boundsDip.y + Math.round((display.boundsDip.height - height) / 2),
      width, height,
    };
  };
  const currentDisplayForCtx = (ctx) => {
    const list = Array.isArray(displays) ? displays : [];
    const matched = ctx ? list.find((d) => d.displayId === ctx.displayId) : null;
    return matched ?? primaryDisplay ?? list[0] ?? null;
  };
  const refreshGeometry = async () => {
    const res = await callChannel('/displays/list', {});
    geometry = res.json ?? {};
    displays = Array.isArray(geometry.displays) ? geometry.displays : [];
    const nextPrimary = displays.find((d) => d.isPrimary) ?? displays[0] ?? null;
    if (nextPrimary) primaryDisplay = nextPrimary;
    return { res, geometry, displays, primaryDisplay };
  };
  const readFreshRealElement = async () => {
    const uiaRes = await callChannel('/uia/list', { windowHandle: mainInfo.handle, maxNodes: 200 });
    const elements = Array.isArray(uiaRes.json?.elements) ? uiaRes.json.elements : [];
    const el = elements.find((item) => item?.controlType === 'Button' && item?.name === 'Primary Action') ?? null;
    return { uiaRes, elements, el };
  };
  const realProviderIdentity = (el) => ({
    provider: 'uia',
    windowHandle: String(el.windowHandle || mainInfo.handle),
    processId: typeof el.processId === 'number' && el.processId > 0 ? el.processId : fixturePid,
    uiaPath: `RuntimeId:${el.runtimeId || el.automationId || 'primaryButton'}`.slice(0, 512),
  });
  const dipRectToDip = (spatialRect, display) => ({
    x: round(display.boundsDip.x + (spatialRect.x - display.boundsPhysical.x) / display.scaleFactor, 3),
    y: round(display.boundsDip.y + (spatialRect.y - display.boundsPhysical.y) / display.scaleFactor, 3),
    width: round(spatialRect.width / display.scaleFactor, 3),
    height: round(spatialRect.height / display.scaleFactor, 3),
  });
  const pushDomSample = (context, dom, checks) => {
    domSamples.push({
      context,
      domPresent: Boolean(dom && dom.frame),
      pointerAllNone: dom?.allPointerEventsNone === true,
      pointerEventsNonNone: dom?.pointerEventsNonNone ?? null,
      scriptCount: dom?.scriptCount ?? null,
      focusableCount: dom?.focusableCount ?? null,
      formControlCount: dom?.formControlCount ?? null,
      checks,
    });
  };
  const classifyForeground = (raw, fixtureRaw, petRaw, overlayList) => {
    if (raw === null || raw === undefined) return 'unknown';
    if (raw === fixtureRaw) return 'fixture';
    if (petRaw !== null && raw === petRaw) return 'pet';
    if ((overlayList ?? []).some((o) => o.hwnd === raw)) return 'overlay';
    return 'other';
  };
  const petPageActiveElement = async () => {
    if (!petPage || petPage.isClosed()) return null;
    try {
      return await petPage.evaluate(() => {
        const ae = document.activeElement;
        return ae ? (ae.getAttribute('data-testid') || ae.tagName) : 'none';
      });
    } catch { return null; }
  };

  try {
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

    const next = await startNextDev({ port: DEV_PORT, dataRoot, rawDir, label: 'v79-t6' });
    resourceState = { next };
    const devUrl = `http://127.0.0.1:${DEV_PORT}`;
    const electron = await launchElectronTask7({
      dataRoot, userDataDir, rawDir, devUrl, debugPort: DEBUG_PORT, electronExe: tempElectronExe, label: 'v79-t6-electron',
    });
    resourceState.electron = electron;
    if (electron.pid) rawSensitive.push({ label: 'electron-pid', value: String(electron.pid), numeric: true });
    app = electron.app;
    await app.evaluate(task7MainPatch, Date.now());
    await setCapture({ captureWrites: true, captureStacks: true });
    discovery = await waitForDiscovery(dataRoot, 90_000);
    win32 = await loadWin32();
    fgHelper = makeForegroundHelper(win32);
    let electronEnv = null;
    try {
      electronEnv = await app.evaluate(({ app: electronApp }) => ({
        version: electronApp.getVersion(), isPackaged: electronApp.isPackaged, locale: electronApp.getLocale(),
      }));
      electronEnvForEvidence = electronEnv;
    } catch { /* ignore */ }

    const setupDisplays = await callChannel('/displays/list', {});
    geometry = setupDisplays.json ?? {};
    displays = Array.isArray(geometry.displays) ? geometry.displays : [];
    primaryDisplay = displays.find((d) => d.isPrimary) ?? displays[0] ?? null;
    if (!primaryDisplay) throw new Error('缺少显示器几何信息');
    if (!win32) throw new Error('koffi/Win32 不可用，无法安排自有 fixture 位置、点击与前台/命中测点');

    // 启动固定 WPF UIA fixture（自有临时进程），放置到主屏右上安全区。
    const fixtureX = Math.round(primaryDisplay.boundsPhysical.x + primaryDisplay.boundsPhysical.width * 0.55);
    const fixtureY = Math.round(primaryDisplay.boundsPhysical.y + primaryDisplay.boundsPhysical.height * 0.06);
    mainReady = path.join(rawDir, 'fixture-main.ready');
    fixtureMain = launchFixture({ mode: 'main', title: MAIN_TITLE, x: fixtureX, y: fixtureY, readyFile: mainReady, rawDir, label: 'fixture-main' });
    mainInfo = await waitFixtureReady(fixtureMain);
    fixturePid = mainInfo.pid;
    rawSensitive.push({ label: 'fixture-hwnd', value: String(mainInfo.handle), numeric: true });
    rawSensitive.push({ label: 'fixture-pid', value: String(fixturePid), numeric: true });
    await sleep(450);
    win32.setPos(mainInfo.hwnd, win32.HWND_TOP, fixtureX, fixtureY, 0, 0, win32.SWP_NOSIZE | win32.SWP_NOZORDER | win32.SWP_NOACTIVATE);
    await sleep(450);
    {
      const deadline = Date.now() + 15_000;
      let found = false;
      while (Date.now() < deadline) {
        const listRes = await callChannel('/windows/list', {});
        const wins = Array.isArray(listRes.json?.windows) ? listRes.json.windows : [];
        if (wins.some((w) => String(w.handle) === String(mainInfo.handle))) { found = true; break; }
        await sleep(400);
      }
      if (!found) throw new Error('fixture 主窗口未出现在 /windows/list');
    }

    // ── 1) 固定 WPF UIA fixture 真实只读观察（主屏真实元素，供隐私/点击/真正接近复用） ──
    await step('fixture-readonly-uia-observation', async () => {
      await refreshGeometry();
      const windowsRes = await callChannel('/windows/list', {});
      const windows = Array.isArray(windowsRes.json?.windows) ? windowsRes.json.windows : [];
      const win = windows.find((w) => String(w.handle) === String(mainInfo.handle)) ?? null;
      const uiaRes = await callChannel('/uia/list', { windowHandle: mainInfo.handle, maxNodes: 200 });
      const json = uiaRes.json ?? {};
      const elements = Array.isArray(json.elements) ? json.elements : [];
      const byType = {};
      for (const el of elements) byType[String(el?.controlType ?? 'unknown')] = (byType[String(el?.controlType ?? 'unknown')] ?? 0) + 1;
      const primaryElement = elements.find((el) => el?.controlType === 'Button' && el?.name === 'Primary Action') ?? null;
      primaryElementRaw = primaryElement;
      if (primaryElement?.spatialRect && primaryDisplay) {
        primaryDipRect = dipRectToDip(primaryElement.spatialRect, primaryDisplay);
      }
      const p = primaryElement ? {
        controlType: primaryElement.controlType,
        name: primaryElement.name,
        automationId: primaryElement.automationId,
        runtimeIdDigest: digestText(primaryElement.runtimeId),
        runtimeIdPresent: Boolean(primaryElement.runtimeId),
        processIdMatchesFixture: primaryElement.processId === fixturePid,
        windowHandleDigest: digestHandle(primaryElement.windowHandle),
        windowHandleMatchesRoot: String(primaryElement.windowHandle ?? '') === String(mainInfo.handle),
        rect: primaryElement.rect ?? null,
        spatialRect: primaryElement.spatialRect ?? null,
        rectValid: rectValid(primaryElement.rect),
        interactable: primaryElement.interactable === true,
      } : null;
      const details = {
        geometryVersion: geometry.geometryVersion,
        displayCount: displays.length,
        window: win ? {
          processIdMatchesFixture: win.processId === fixturePid,
          titleSyntheticMatch: win.title === MAIN_TITLE,
          rect: win.rect ?? null,
          spatialRect: win.spatialRect ?? null,
          isForeground: win.isForeground === true,
        } : null,
        uia: {
          httpStatus: uiaRes.status, ok: uiaRes.status === 200 && typeof json.windowTitle === 'string' && Array.isArray(json.elements),
          windowTitleSyntheticMatch: json.windowTitle === MAIN_TITLE,
          rootHandleMatches: String(json.windowHandle ?? '') === String(mainInfo.handle),
          totalNodes: typeof json.totalNodes === 'number' ? json.totalNodes : null,
          elementCount: elements.length,
          controlTypes: byType,
          primaryAction: p,
          primaryDipRect,
          fixturePlacementPhysical: { x: fixtureX, y: fixtureY },
        },
      };
      const pass = Boolean(win && details.window.processIdMatchesFixture && rectValid(win.rect) &&
        uiaRes.status === 200 && details.uia.ok && details.uia.rootHandleMatches && elements.length >= 5 &&
        p && p.runtimeIdPresent && p.processIdMatchesFixture && p.windowHandleMatchesRoot &&
        p.rectValid && p.automationId === 'primaryButton' && rectValid(primaryDipRect));
      return { status: pass ? 'PASS' : 'FAIL', details };
    });
    if (!primaryElementRaw || !rectValid(primaryDipRect)) throw new Error('未取得 fixture Primary Action 真实 UIA 元素，后续真机矩阵无法执行');

    // ── 2) 打开隔离桌宠窗（真实 /pet/command action=open） ──────────────────
    await step('pet-window-open-isolated', async () => {
      const statusBefore = await callPet('/pet/status', {});
      const openRes = await callPet('/pet/command', { action: 'open', modelId: MODEL_ID });
      const deadline = Date.now() + 45_000;
      let pageFound = null;
      let pageInfo = null;
      while (Date.now() < deadline) {
        for (const page of app.windows()) {
          if (page.isClosed()) continue;
          try {
            if (!page.url().includes('/pet')) continue;
            const info = await page.evaluate(() => ({
              urlPath: location.pathname,
              petFlag: document.documentElement.dataset.pet === '1',
              hasStageRoot: Boolean(document.querySelector('[data-presence]')),
            }));
            if (info.hasStageRoot) { pageFound = page; pageInfo = info; break; }
          } catch { /* page navigating */ }
        }
        if (pageFound) break;
        await sleep(300);
      }
      if (!pageFound) throw new Error(`等待 /pet 桌宠页面就绪超时（open=${JSON.stringify(openRes)}）`);
      petPage = pageFound;
      await sleep(600);
      const bounds = await petBoundsNow();
      const ctx = await petSpatialContext();
      const isOpen = await petIsOpen();
      if (!bounds || !ctx || !ctx.windowGeneration) throw new Error(`桌宠窗上下文缺失 bounds=${JSON.stringify(bounds)} ctx=${JSON.stringify(ctx)}`);
      const rawPet = await petRawHandle().catch(() => null);
      if (rawPet) rawSensitive.push({ label: 'pet-hwnd', value: String(rawPet), numeric: true });
      petHwndRaw = rawPet;
      petInitial = { bounds, ctx, pageInfo };
      const ok = openRes.status === 200 && openRes.json?.ok === true && openRes.json?.open === true &&
        isOpen === true && bounds.width > 0 && bounds.height > 0 && ctx.windowGeneration >= 1;
      return {
        status: ok ? 'PASS' : 'FAIL',
        details: {
          petStatusBeforeOpen: { status: statusBefore.status, ok: statusBefore.json?.ok ?? false, open: statusBefore.json?.open ?? null },
          openCommand: { status: openRes.status, ok: openRes.json?.ok ?? false, open: openRes.json?.open ?? null, modelId: openRes.json?.modelId ?? null },
          petPage: pageInfo,
          windowGeneration: ctx.windowGeneration,
          geometryVersion: ctx.geometryVersion,
          displayId: ctx.displayId,
          scaleFactor: ctx.scaleFactor,
          petBounds: bounds,
        },
      };
    });
    if (!petInitial) throw new Error('桌宠窗未成功打开，后续真机矩阵无法执行');

    // ── 3) 环境覆盖：3 屏 / 150%·175% 缩放 / 副屏负坐标 ────────────────────
    const orderedDisplays = () => [...displays].sort((a, b) =>
      Number(Boolean(b.isPrimary)) - Number(Boolean(a.isPrimary)) ||
      a.boundsDip.x - b.boundsDip.x || String(a.displayId).localeCompare(String(b.displayId)));
    await step('overlay-environment-three-displays-scaling', async () => {
      const scales = [...new Set(displays.map((d) => Number(d.scaleFactor)))].sort((a, b) => a - b);
      const has150 = scales.some((s) => Math.abs(s - 1.5) < 0.001);
      const has175 = scales.some((s) => Math.abs(s - 1.75) < 0.001);
      const negativeCoord = displays.some((d) => d.boundsDip.x < 0 || d.boundsDip.y < 0);
      const pass = displays.length >= 3 && has150 && has175 && negativeCoord;
      return {
        status: pass ? 'PASS' : 'UNCOVERED',
        details: {
          displayCount: displays.length,
          scaleFactors: scales,
          has150, has175, negativeCoord,
          reason: pass ? null : '本机显示器/缩放组合未同时满足 3 屏 + 150% + 175% + 负坐标；不伪造覆盖',
          displays: displays.map((d) => ({
            displayId: d.displayId, isPrimary: d.isPrimary, scaleFactor: d.scaleFactor,
            boundsDip: d.boundsDip, boundsPhysical: d.boundsPhysical,
            workAreaPhysical: d.workAreaPhysical, geometryVersion: d.geometryVersion,
          })),
        },
      };
    });

    // ── 4) 三屏矩阵：正确显示器 + 位置/裁剪 + 完全越界隐藏 ────────────────
    await step('overlay-matrix-three-displays-clipping', async () => {
      await resetStats();
      await setCapture({ captureWrites: true, captureStacks: true });
      const displayCases = [];
      const list = orderedDisplays();
      for (let index = 0; index < list.length; index += 1) {
        const display = list[index];
        const label = `display${index + 1}`;
        const beforeBounds = await petBoundsNow();
        const placement = await placePetOnDisplay(display, beforeBounds);
        const base = baseRectForDisplay(display);
        const bounds = display.boundsDip;
        const subcaseDefs = [
          { name: 'normal', rect: base, tone: 'default', expectVisible: true },
          {
            name: 'clipped-right-bottom',
            rect: {
              x: round(bounds.x + bounds.width - base.width / 2, 3),
              y: round(bounds.y + bounds.height - base.height / 2, 3),
              width: base.width, height: base.height,
            },
            tone: 'default', expectVisible: true,
          },
          {
            name: 'out-of-bounds-hidden',
            rect: { x: bounds.x + bounds.width + 24, y: bounds.y + 24, width: base.width, height: base.height },
            tone: 'default', expectVisible: false,
          },
        ];
        const useRealIdentity = display.displayId === primaryDisplay.displayId;
        const subcases = [];
        for (const def of subcaseDefs) {
          const expected = expectedClip(bounds, def.rect);
          const now = Date.now();
          const target = makeTarget({
            targetId: `v79-t6-${label}-${def.name}`, rect: def.rect, display,
            observedAt: now, expiresAt: now + 60_000,
            providerIdentity: useRealIdentity && primaryElementRaw ? realProviderIdentity(primaryElementRaw) : undefined,
          });
          const localDetail = expected.status === 'visible' ? {
            left: round(expected.local.left, 3), top: round(expected.local.top, 3),
            width: round(expected.local.width, 3), height: round(expected.local.height, 3),
          } : null;
          const sub = {
            name: def.name,
            targetRect: roundRect(def.rect),
            expected: expected.status === 'visible' ? { local: localDetail, clipped: expected.clipped } : { status: 'hidden' },
            targetId: target.targetId,
            checks: {},
            ok: false,
          };
          try {
            const res = await callPet('/pet/command', { action: 'approach', target: { action: 'set', target, roamingAllowed: false } });
            const ev = await waitEvent((e) => e.snapshot?.phase === 'looking' && e.snapshot?.target?.targetId === target.targetId, 5000, `${label}-${def.name}`);
            const commandOk = res.status === 200 && res.json?.ok === true;
            sub.command = { status: res.status, ok: res.json?.ok ?? false };
            sub.event = summarizeEvent(ev);
            if (expected.status === 'visible') {
              const shown = await waitOverlayShown(4000);
              const domRes = await waitOverlayDom((dom) => domMatchesExpected(dom, expected, def.tone), 4000);
              const dom = domRes?.dom ?? null;
              // DOM 加载完成后再读窗口 URL/bounds，避免把首次 showInactive 时的空 URL 当作失败。
              const freshInfo = await readOverlayWindows().catch(() => null);
              collectSensitiveFromOverlays(freshInfo);
              const freshOverlays = freshInfo?.overlays ?? shown.info?.overlays ?? [];
              const overlay = freshOverlays.find((o) => o.visible) ?? freshOverlays[0] ?? null;
              const checks = domChecks(dom, expected, def.tone, display);
              const boundsMatch = Boolean(overlay && sameRect(overlay.bounds, bounds, 1.01));
              const checksSummary = {
                commandOk,
                visible: Boolean(overlay?.visible),
                boundsMatchDisplay: boundsMatch,
                matchedDisplayId: Boolean(overlay && overlay.matchedDisplayId === display.displayId),
                notFocused: overlay?.focused === false,
                alwaysOnTop: overlay?.alwaysOnTop === true,
                focusableFalse: overlay?.focusable === false || overlay?.focusable === null,
                urlDataScheme: Boolean(overlay && overlay.rawUrl.startsWith('data:text/html;charset=utf-8,')),
                domOk: allDomChecksTrue(checks),
              };
              sub.overlay = summarizeOverlayWindows({
                overlayCount: freshInfo?.overlayCount ?? shown.info?.overlayCount ?? 0,
                visibleCount: freshInfo?.visibleCount ?? shown.info?.visibleCount ?? 0,
                overlays: overlay ? [overlay] : [],
              }).overlays[0] ?? null;
              sub.dom = summarizeDom(dom);
              sub.domChecks = checks;
              sub.checks = checksSummary;
              sub.ok = Object.values(checksSummary).every(Boolean);
              pushDomSample(`matrix:${label}:${def.name}`, dom, checks);
            } else {
              await sleep(350);
              const hidden = await waitOverlayHidden(2500);
              const noVisible = (hidden.info?.visibleCount ?? 0) === 0;
              const bridgeHidden = hidden.bridge !== true;
              const eventStillLooking = ev.snapshot?.phase === 'looking' && ev.snapshot?.target?.targetId === target.targetId;
              const checksSummary = { commandOk, noVisibleOverlay: noVisible, bridgeHidden, eventStillLooking };
              sub.checks = checksSummary;
              sub.overlay = summarizeOverlayWindows(hidden.info);
              sub.bridgeVisible = hidden.bridge;
              sub.ok = Object.values(checksSummary).every(Boolean);
            }
          } catch (error) {
            sub.error = sanitizeError(error);
            sub.ok = false;
          }
          subcases.push(sub);
        }
        // 清理本屏会话并核对隐藏
        let clearEvidence = null;
        try {
          const clearRes = await callPet('/pet/command', { action: 'approach', target: { action: 'clear' } });
          const stopped = await waitEvent((e) => e.snapshot?.phase === 'stopped' && e.snapshot?.sessionId === null, 3000, `${label}-clear`);
          const hidden = await waitOverlayHidden(2500);
          clearEvidence = {
            commandStatus: clearRes.status, ok: clearRes.status === 200 && clearRes.json?.ok === true,
            stopReason: stopped.snapshot?.stopReason ?? null,
            noVisibleOverlay: (hidden.info?.visibleCount ?? 0) === 0,
            bridgeHidden: hidden.bridge !== true,
          };
        } catch (error) {
          clearEvidence = { error: sanitizeError(error) };
        }
        const placementOk = placement.placed === true && placement.matched === true &&
          placement.ctx?.displayId === display.displayId && placement.ctx?.scaleFactor === display.scaleFactor;
        const caseOk = placementOk && subcases.every((s) => s.ok === true) &&
          Boolean(clearEvidence && clearEvidence.noVisibleOverlay === true && clearEvidence.error === undefined);
        displayCases.push({
          display: {
            displayId: display.displayId, isPrimary: display.isPrimary, scaleFactor: display.scaleFactor,
            boundsDip: display.boundsDip, boundsPhysical: display.boundsPhysical,
          },
          targetRectSource: display.displayId === primaryDisplay.displayId ? 'real-uia-primary-action-normalized' : 'display-geometry-derived-synthetic',
          placement: {
            placed: placement.placed, requested: placement.requested, actual: placement.actual,
            ctxDisplayId: placement.ctx?.displayId ?? null, ctxScaleFactor: placement.ctx?.scaleFactor ?? null,
            ctxGeometryVersion: placement.ctx?.geometryVersion ?? null, matched: placement.matched, ok: placementOk,
          },
          subcases,
          clear: clearEvidence,
          ok: Boolean(caseOk),
        });
      }
      const statsNow = await readStats();
      matrixStatsRaw = statsNow;
      matrixResults = displayCases;
      const statsSummary = summarizeStats(statsNow);
      const pass = displayCases.length > 0 && displayCases.every((c) => c.ok === true);
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          displayCount: displayCases.length,
          displayCases,
          stats: statsSummary,
          checks: { allDisplayCasesOk: pass },
        },
      };
    });

    // ── 5) 隐私：overlay URL/HTML/DOM 不透传 targetId/路径/句柄/PID/标题 ──────
    await step('overlay-privacy-no-private-passthrough', async () => {
      if (!await petSpatialContext()) throw new Error('桌宠上下文缺失');
      const placement = await placePetOnDisplay(primaryDisplay, await petBoundsNow());
      if (!placement.matched) throw new Error('无法将桌宠放置到主屏以执行隐私测点');
      const base = baseRectForDisplay(primaryDisplay);
      const canary = `t6canary${randomBytes(5).toString('hex')}`;
      rawSensitive.push({ label: 'canary', value: canary, numeric: false });
      const canaryHandle = `9${randomBytes(4).readUInt32BE(0) % 900000 + 100000}`;
      const canaryPath = `C:\\SECRET-${canary}\\private-${canary}.txt`;
      const now = Date.now();
      const target = makeTarget({
        targetId: `v79-t6-${canary}`,
        rect: base, display: primaryDisplay, observedAt: now, expiresAt: now + 60_000,
        providerIdentity: {
          provider: 'uia', windowHandle: canaryHandle,
          processId: fixturePid, uiaPath: canaryPath,
        },
      });
      rawSensitive.push({ label: 'canary-handle', value: canaryHandle, numeric: true });
      rawSensitive.push({ label: 'canary-path', value: canaryPath, numeric: false });
      const res = await callPet('/pet/command', { action: 'approach', target: { action: 'set', target, roamingAllowed: false } });
      const ev = await waitEvent((e) => e.snapshot?.phase === 'looking' && e.snapshot?.target?.targetId === target.targetId, 5000, 'privacy-looking');
      const expected = expectedClip(primaryDisplay.boundsDip, base);
      const shown = await waitOverlayShown(4000);
      const domRes = await waitOverlayDom((dom) => domMatchesExpected(dom, expected, 'default'), 4000);
      const dom = domRes?.dom ?? null;
      const overlay = (shown.info?.overlays ?? []).find((o) => o.visible) ?? null;
      const rawUrl = overlay?.rawUrl ?? '';
      let decodedUrl = '';
      try {
        const comma = rawUrl.indexOf(',');
        decodedUrl = comma >= 0 ? decodeURIComponent(rawUrl.slice(comma + 1)) : '';
      } catch { decodedUrl = ''; }
      const html = dom?.html ?? '';
      const haystackLower = `${rawUrl}\n${decodedUrl}\n${html}`.toLowerCase();
      const needles = [
        ['targetIdAbsent', target.targetId],
        ['uiaPathAbsent', canaryPath],
        ['windowHandleAbsent', canaryHandle],
        ['pidAbsent', String(fixturePid)],
        ['fixtureTitleAbsent', MAIN_TITLE],
        ['canaryAbsent', canary],
      ];
      const scans = {};
      for (const [key, needle] of needles) {
        scans[key] = !haystackLower.includes(String(needle).toLowerCase());
      }
      const tags = Array.isArray(dom?.tags) ? dom.tags : [];
      const allowedTags = new Set(['html', 'head', 'meta', 'title', 'style', 'body', 'div', 'i']);
      const structure = {
        domPresent: Boolean(dom && dom.frame),
        urlDataScheme: rawUrl.startsWith('data:text/html;charset=utf-8,'),
        allowedTagsOnly: tags.length > 0 && tags.every((tag) => allowedTags.has(tag)),
        tags,
        zeroScript: dom?.scriptCount === 0,
        zeroFocusable: dom?.focusableCount === 0,
        zeroFormControl: dom?.formControlCount === 0,
        allPointerEventsNone: dom?.allPointerEventsNone === true,
        noExternalResourcesInHtml: !/https?:\/\/|file:\/\/|src\s*=|href\s*=/.test(html.toLowerCase()),
      };
      const checks = {
        commandOk: res.status === 200 && res.json?.ok === true,
        lookingEvent: ev.snapshot?.phase === 'looking',
        scansPassed: Object.values(scans).every(Boolean),
        structurePassed: Object.values(structure).filter((v) => typeof v === 'boolean').every(Boolean),
      };
      await callPet('/pet/command', { action: 'approach', target: { action: 'clear' } });
      await waitEvent((e) => e.snapshot?.phase === 'stopped' && e.snapshot?.sessionId === null, 3000, 'privacy-clear').catch(() => null);
      const hidden = await waitOverlayHidden(2500);
      const hiddenOk = (hidden.info?.visibleCount ?? 0) === 0 && hidden.bridge !== true;
      const pass = Object.values(checks).every(Boolean) && hiddenOk;
      privacyResult = {
        canaryDigest: digestText(canary),
        scans, structure, checks, hiddenOk,
        rawUrlDigest: digestText(rawUrl),
        htmlDigest: digestText(html),
        note: 'overlay 只接收 displayBoundsDip/targetRectDip/tone；canary 字段仅存在于隔离主进程事件中，未进入 overlay URL/HTML。',
      };
      if (dom) pushDomSample('privacy-canary', dom, domChecks(dom, expected, 'default', primaryDisplay));
      return { status: pass ? 'PASS' : 'FAIL', details: privacyResult };
    });

    // ── 6) 真实点击穿透 + 焦点/前台（自有 fixture 按钮） ────────────────────
    await step('overlay-real-click-through-fixture', async () => {
      if (!win32 || !fgHelper) return { status: 'UNCOVERED', details: { reason: 'koffi/Win32 不可用，无法执行真实点击与命中验证' } };
      const placement = await placePetOnDisplay(primaryDisplay, await petBoundsNow());
      if (!placement.matched) return { status: 'FAIL', details: { reason: '无法将桌宠放置到主屏', placement } };
      // 先完成耗时的 UIA 只读观察，再激活 fixture 并立刻展示 overlay，避免宿主 IDE 抢前台污染焦点采样。
      const fresh = await readFreshRealElement();
      const el = fresh.el;
      if (!el?.spatialRect || !rectValid(el.spatialRect)) {
        return { status: 'FAIL', details: { reason: '未取得 fixture Primary Action 真实 UIA 元素', uiaStatus: fresh.uiaRes.status } };
      }
      const dip = dipRectToDip(el.spatialRect, primaryDisplay);
      const clickX = Math.round(el.spatialRect.x + el.spatialRect.width / 2);
      const clickY = Math.round(el.spatialRect.y + el.spatialRect.height / 2);
      const now = Date.now();
      const target = makeTarget({
        targetId: 'v79-t6-click-through', rect: dip, display: primaryDisplay,
        observedAt: now, expiresAt: now + 60_000,
        providerIdentity: realProviderIdentity(el),
      });
      const expected = expectedClip(primaryDisplay.boundsDip, dip);
      const attempts = [];
      let attemptData = null;
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        await resetStats();
        await setCapture({ captureWrites: true, captureStacks: true });
        const activation = await fgHelper.activateOwn(mainInfo.hwnd);
        await sleep(250);
        let fgBeforeShowRaw = win32.fg();
        if (fgBeforeShowRaw !== mainInfo.hwnd) {
          await sleep(200);
          fgBeforeShowRaw = win32.fg();
        }
        if (fgBeforeShowRaw !== mainInfo.hwnd) {
          attempts.push({
            attempt, activation, stage: 'activation-failed',
            fgBeforeShowDigest: digestHandle(fgBeforeShowRaw),
            fgBeforeShowKind: classifyForeground(fgBeforeShowRaw, mainInfo.hwnd, petHwndRaw, []),
          });
          continue;
        }
        const res = await callPet('/pet/command', { action: 'approach', target: { action: 'set', target, roamingAllowed: false } });
        const fgImmediatelyAfterCommandRaw = win32.fg();
        const ev = await waitEvent((e) => e.snapshot?.phase === 'looking' && e.snapshot?.target?.targetId === target.targetId, 5000, 'click-looking');
        const shown = await waitOverlayShown(4000);
        const fgAtShowRaw = win32.fg();
        const domRes = await waitOverlayDom((dom) => domMatchesExpected(dom, expected, 'default'), 4000);
        const dom = domRes?.dom ?? null;
        const freshInfo = await readOverlayWindows().catch(() => null);
        collectSensitiveFromOverlays(freshInfo);
        const freshOverlays = freshInfo?.overlays ?? shown.info?.overlays ?? [];
        const visibleOverlay = freshOverlays.find((o) => o.visible) ?? null;
        const overlayHwndRaw = visibleOverlay?.hwnd ?? null;
        const fgAfterDomRaw = win32.fg();
        const kinds = {
          before: classifyForeground(fgBeforeShowRaw, mainInfo.hwnd, petHwndRaw, freshOverlays),
          immediately: classifyForeground(fgImmediatelyAfterCommandRaw, mainInfo.hwnd, petHwndRaw, freshOverlays),
          atShow: classifyForeground(fgAtShowRaw, mainInfo.hwnd, petHwndRaw, freshOverlays),
          afterDom: classifyForeground(fgAfterDomRaw, mainInfo.hwnd, petHwndRaw, freshOverlays),
        };
        const productStole = Object.values(kinds).some((k) => k === 'pet' || k === 'overlay');
        const externalInterfered = Object.values(kinds).includes('other');
        const clean = Object.values(kinds).every((k) => k === 'fixture');
        attempts.push({
          attempt, activation, stage: 'shown',
          commandStatus: res.status,
          kinds,
          fgBeforeShowDigest: digestHandle(fgBeforeShowRaw),
          fgImmediatelyDigest: digestHandle(fgImmediatelyAfterCommandRaw),
          fgAtShowDigest: digestHandle(fgAtShowRaw),
          fgAfterDomDigest: digestHandle(fgAfterDomRaw),
        });
        if (clean) {
          attemptData = {
            activation, fgBeforeShowRaw, fgImmediatelyAfterCommandRaw, fgAtShowRaw, fgAfterDomRaw,
            res, ev, shown, domRes, dom, freshInfo, freshOverlays, visibleOverlay, overlayHwndRaw, kinds,
          };
          break;
        }
        // 非清洁：清理会话；若仅为第三方（宿主 IDE）抢前台且产品未抢焦，重试一次。
        await callPet('/pet/command', { action: 'approach', target: { action: 'clear' } }).catch(() => null);
        await waitEvent((e) => e.snapshot?.phase === 'stopped' && e.snapshot?.sessionId === null, 2000, 'click-retry-clear').catch(() => null);
        await waitOverlayHidden(2000).catch(() => null);
        if (productStole || !externalInterfered || attempt === 2) break;
      }
      if (!attemptData) {
        const anyProductSteal = attempts.some((a) => a.kinds && Object.values(a.kinds).some((k) => k === 'pet' || k === 'overlay'));
        const anyExternal = attempts.some((a) => a.kinds && Object.values(a.kinds).includes('other'));
        const reason = anyProductSteal
          ? '显示 overlay 期间前台变为 pet/overlay 窗口（产品抢焦点或 overlay 激活）'
          : (anyExternal ? '显示期间第三方窗口（宿主 IDE）抢前台，重试后仍受干扰；遵守边界不改断言' : '未能将自有 fixture 安排为前台（前台锁限制）');
        clickResult = { foreground: { activated: false, attempts, externalForegroundObserved: anyExternal }, reason };
        return { status: anyProductSteal ? 'FAIL' : 'UNCOVERED', details: { reason, attempts, externalForegroundObserved: anyExternal } };
      }
      const {
        activation, fgBeforeShowRaw, fgImmediatelyAfterCommandRaw, fgAtShowRaw, fgAfterDomRaw,
        res, ev, shown, dom, freshInfo, visibleOverlay, overlayHwndRaw, kinds,
      } = attemptData;
      const domSummaryChecks = domChecks(dom, expected, 'default', primaryDisplay);
      if (dom) pushDomSample('click-through', dom, domSummaryChecks);
      const overlayFocusedAtShow = Boolean(visibleOverlay?.focused);
      const petFocusAtShow = await petWindowFocused();
      const activeBefore = await petPageActiveElement();
      const clickLog = `${mainReady}.clicks`;
      const clicksBefore = readClickLogCount(clickLog);
      const cursorBefore = win32.getCursorPos();
      // 命中守卫：点击点必须命中 fixture 自身且不能命中 overlay，否则绝不发送点击。
      const hitRaw = win32.windowFromPoint(clickX, clickY);
      const hitRootRaw = win32.rootWindow(hitRaw);
      const hitIsFixture = hitRaw === mainInfo.hwnd || hitRootRaw === mainInfo.hwnd;
      const hitIsOverlay = overlayHwndRaw !== null && (hitRaw === overlayHwndRaw || hitRootRaw === overlayHwndRaw);
      let clickPerformed = false;
      let cursorSetOk = null;
      let cursorAtSetDigest = null;
      if (hitIsFixture && !hitIsOverlay) {
        const moved = win32.setCursorPos(clickX, clickY);
        await sleep(120);
        const cursorNow = win32.getCursorPos();
        cursorAtSetDigest = cursorNow ? digestText(`${cursorNow.x},${cursorNow.y}`) : null;
        if (cursorNow) {
          // 以实际光标位置复核命中 fixture（宿主鼠标微移/DPI 坐标差异下仍不点击非自有窗口）。
          const cursorHit = win32.windowFromPoint(cursorNow.x, cursorNow.y);
          const cursorRoot = win32.rootWindow(cursorHit);
          cursorSetOk = Boolean(moved && (cursorHit === mainInfo.hwnd || cursorRoot === mainInfo.hwnd));
          if (cursorHit === mainInfo.hwnd || cursorRoot === mainInfo.hwnd) {
            win32.mouseDownLeft();
            await sleep(45);
            win32.mouseUpLeft();
            clickPerformed = true;
          }
        }
        await sleep(350);
        if (cursorBefore) win32.setCursorPos(cursorBefore.x, cursorBefore.y);
      }
      const clicksAfter = readClickLogCount(clickLog);
      const fgAfterClickRaw = win32.fg();
      const petFocusAfterClick = await petWindowFocused();
      const overlayInfoAfterClick = await readOverlayWindows();
      const overlayFocusedAfter = overlayInfoAfterClick.overlays.some((o) => o.focused);
      const activeAfter = await petPageActiveElement();
      await sleep(450);
      const fgAfterHoldRaw = win32.fg();
      const eventAfterClick = await mainEvent().catch(() => null);
      let labelAfter = null;
      try {
        const uiaAfter = await readFreshRealElement();
        const labelEl = (uiaAfter.elements ?? []).find((item) => item?.automationId === 'fixtureStatusLabel');
        labelAfter = labelEl?.name ?? null;
      } catch { /* optional */ }
      await callPet('/pet/command', { action: 'approach', target: { action: 'clear' } });
      await waitEvent((e) => e.snapshot?.phase === 'stopped' && e.snapshot?.sessionId === null, 3000, 'click-clear').catch(() => null);
      const hidden = await waitOverlayHidden(2500);
      const statsNow = await readStats();
      clickStatsRaw = statsNow;
      const statsSummary = summarizeStats(statsNow);
      const s = statsNow?.stats ?? null;
      const overlaySeparated = Boolean(s && (s.overlayCount ?? 0) >= 1 &&
        (statsNow.overlayWrites ?? []).every((w) => w.source === 'overlay' && w.arbiter === false) &&
        s.rawStats?.productCount === (s.productCount ?? 0) + (s.overlayCount ?? 0) &&
        s.rawStats?.outsideArbiter === (s.outsideArbiter ?? 0) + (s.overlayCount ?? 0));
      const zeroPetWrites = Boolean(s && s.productCount === 0 && s.setPositionCount === 0 && s.outsideArbiter === 0);
      const overlayAtClickVisible = (freshInfo?.visibleCount ?? shown.info?.visibleCount ?? 0) > 0;
      const checks = {
        commandOk: res.status === 200 && res.json?.ok === true,
        overlayVisibleAtShow: overlayAtClickVisible,
        overlayCoversTarget: Boolean(visibleOverlay && rectValid(visibleOverlay.bounds) && visibleOverlay.visible === true),
        domAllNone: domSummaryChecks.pointerAllNone === true && domSummaryChecks.zeroFocusable === true && domSummaryChecks.zeroScript === true,
        hitIsFixture,
        hitNotOverlay: !hitIsOverlay,
        clickPerformed,
        clickReachedFixture: clicksAfter === clicksBefore + 1,
        overlaySeparated,
        zeroPetWrites,
        hiddenAfterClear: (hidden.info?.visibleCount ?? 0) === 0 && hidden.bridge !== true,
      };
      const foreground = {
        activated: true,
        activation,
        attempts,
        fixtureHwndDigest: digestHandle(mainInfo.hwnd),
        fixtureWasForegroundBefore: fgBeforeShowRaw === mainInfo.hwnd,
        fgBeforeShowDigest: digestHandle(fgBeforeShowRaw),
        fgImmediatelyAfterCommandDigest: digestHandle(fgImmediatelyAfterCommandRaw),
        fgAtShowDigest: digestHandle(fgAtShowRaw),
        fgAfterDomDigest: digestHandle(fgAfterDomRaw),
        fgUnchangedFromBeforeToShow: fgBeforeShowRaw === fgAtShowRaw && fgAtShowRaw === mainInfo.hwnd && fgAfterDomRaw === mainInfo.hwnd,
        foregroundKindsDuringShow: kinds,
        overlayFocusedAtShow,
        overlayNotFocusedAtShow: overlayFocusedAtShow === false,
        petWindowFocusedAtShow: petFocusAtShow?.focused ?? null,
        petNotFocusedAtShow: petFocusAtShow?.focused === false,
        fgAfterClickDigest: digestHandle(fgAfterClickRaw),
        fgUnchangedAfterClick: fgAfterClickRaw === mainInfo.hwnd,
        overlayFocusedAfter,
        overlayNotFocusedAfter: overlayFocusedAfter === false,
        petWindowFocusedAfterClick: petFocusAfterClick?.focused ?? null,
        petNotFocusedAfterClick: petFocusAfterClick?.focused === false,
        fgAfterHoldDigest: digestHandle(fgAfterHoldRaw),
        fgUnchangedAfterHold: fgAfterHoldRaw === mainInfo.hwnd,
        activeElementBefore: activeBefore,
        activeElementAfter: activeAfter,
        activeElementUnchanged: activeBefore !== null && activeBefore === activeAfter,
      };
      clickResult = {
        checks,
        clickPointDigest: digestText(`${clickX},${clickY}`),
        hitKind: hitIsOverlay ? 'overlay' : (hitIsFixture ? 'fixture' : 'other'),
        hitRootIsFixture: hitIsFixture,
        hitIsOverlay,
        clicksBefore,
        clicksAfter,
        cursorSetOk,
        cursorAtSetDigest,
        fixtureLabelAfterClick: labelAfter,
        eventAfterClickNote: '真实点击命中 fixture 后，外部只读信号控制器按 user-clicked-elsewhere 取消当前会话（T6-2 契约）；点击穿透判定以 WindowFromPoint 命中守卫 + fixture click log/UIA 标签为准。',
        eventAfterClick: summarizeEvent(eventAfterClick),
        overlayAfterClick: summarizeOverlayWindows(overlayInfoAfterClick),
        stats: statsSummary,
        foreground,
        domChecks: domSummaryChecks,
        overlayVisibleAtShow: summarizeOverlayWindows(freshInfo ?? shown.info),
        attempts,
        lookupEvent: summarizeEvent(ev),
      };
      foregroundFocusSummary = foreground;
      return { status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL', details: clickResult };
    });

    // ── 7) 非拦截：前台句柄与焦点稳定 ─────────────────────────────────────
    await step('overlay-non-interception-foreground-focus', async () => {
      if (!win32 || !fgHelper) return { status: 'UNCOVERED', details: { reason: 'koffi/Win32 不可用，无法采样前台窗口', foreground: clickResult?.foreground ?? null } };
      const fg = clickResult?.foreground ?? null;
      if (!fg || fg.activated !== true) {
        return { status: 'UNCOVERED', details: { reason: '未能将自有 fixture 安排为前台，未完成非拦截前台/焦点采样', foreground: fg } };
      }
      const checks = {
        fixtureWasForegroundBefore: fg.fixtureWasForegroundBefore === true,
        fgUnchangedBeforeToShow: fg.fgUnchangedFromBeforeToShow === true,
        overlayNotFocusedAtShow: fg.overlayNotFocusedAtShow === true,
        petNotFocusedAtShow: fg.petNotFocusedAtShow === true,
        fgUnchangedAfterClick: fg.fgUnchangedAfterClick === true,
        overlayNotFocusedAfter: fg.overlayNotFocusedAfter === true,
        petNotFocusedAfterClick: fg.petNotFocusedAfterClick === true,
        fgUnchangedAfterHold: fg.fgUnchangedAfterHold === true,
        activeElementUnchanged: fg.activeElementUnchanged === true,
      };
      // 若 pet 页面 activeElement 读取失败（null），仅记录不单独放宽其它布尔项。
      const pass = Object.values(checks).every(Boolean);
      return { status: pass ? 'PASS' : 'FAIL', details: { ...fg, checks } };
    });

    // ── 8) 真实 approach → indicating 显示（真实移动 + 只读 reobserve + overlay） ──
    await step('overlay-phase-indicating-visible', async () => {
      if (!win32 || !fgHelper) return { status: 'UNCOVERED', details: { reason: 'koffi/Win32 不可用，无法安排前台/读取真实目标' } };
      const interruptions = [];
      let success = null;
      let lastFailure = null;
      const readWorkAreaDip = async (displayId) => app.evaluate(({ screen }, id) => {
        const list = screen.getAllDisplays();
        const d = list.find((item) => String(item.id) === String(id)) ?? screen.getPrimaryDisplay();
        return d.workArea;
      }, displayId);
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        const fresh = await readFreshRealElement();
        const el = fresh.el;
        if (!el?.spatialRect || !rectValid(el.spatialRect)) {
          lastFailure = { reason: '未取得 fixture Primary Action 真实 UIA 元素', uiaStatus: fresh.uiaRes.status, attempts: attempt };
          break;
        }
        const dipRect = dipRectToDip(el.spatialRect, primaryDisplay);
        const placement = await placePetOnDisplay(primaryDisplay, await petBoundsNow());
        if (!placement.matched) {
          lastFailure = { reason: '无法将桌宠放置到主屏', placement, attempts: attempt };
          break;
        }
        const petBounds = await petBoundsNow();
        const petW = petBounds.width;
        const petH = petBounds.height;
        const workAreaDip = await readWorkAreaDip(primaryDisplay.displayId);
        const anchorRawX = dipRect.x + dipRect.width / 2;
        const anchorRawY = workAreaDip.y + workAreaDip.height - 32;
        const minCenterX = workAreaDip.x + petW / 2;
        const maxCenterX = workAreaDip.x + workAreaDip.width - petW / 2;
        const anchorX = Math.min(maxCenterX, Math.max(minCenterX, anchorRawX));
        const expectedAnchor = { x: anchorX, y: anchorRawY, displayId: primaryDisplay.displayId, geometryVersion: geometry.geometryVersion };
        const expectedAnchorTopLeft = { x: Math.round(anchorX - petW / 2), y: Math.round(anchorRawY - petH) };
        const startX = Math.min(workAreaDip.x + workAreaDip.width - petW - 8, Math.max(workAreaDip.x + 8, expectedAnchorTopLeft.x - 260));
        const startY = Math.min(workAreaDip.y + workAreaDip.height - petH - 8, Math.max(workAreaDip.y + 8, expectedAnchorTopLeft.y - 60));
        const startRect = { x: Math.round(startX), y: Math.round(startY), width: petW, height: petH };
        const ctxBefore = await petSpatialContext();
        const placed = await setupPetBounds(startRect);
        await sleep(350);
        const ctxAfterPlace = await petSpatialContext();
        await resetStats();
        await setCapture({ captureWrites: true, captureStacks: true });
        // 激活 fixture 必须在所有耗时准备之后、紧邻 command 之前，减少宿主 IDE 抢前台窗口的干扰。
        let activation = await fgHelper.activateOwn(mainInfo.hwnd);
        await sleep(250);
        let fgBeforeCmd = win32.fg();
        if (fgBeforeCmd !== mainInfo.hwnd) {
          await sleep(180);
          activation = await fgHelper.activateOwn(mainInfo.hwnd);
          await sleep(220);
          fgBeforeCmd = win32.fg();
        }
        if (fgBeforeCmd !== mainInfo.hwnd) {
          interruptions.push({ attempt, reason: 'fixture-activation-failed', activation, fgDigest: digestHandle(fgBeforeCmd) });
          continue;
        }
        const now = Date.now();
        const target = makeTarget({
          targetId: `v79-t6-indicating-real-${attempt}`, rect: dipRect, display: primaryDisplay,
          observedAt: now, expiresAt: now + 60_000,
          providerIdentity: realProviderIdentity(el),
        });
        const res = await callPet('/pet/command', { action: 'approach', target: { action: 'set', target, roamingAllowed: true } }, 20_000);
        const tGo = Date.now();
        const trace = [];
        let lastKey = null;
        let approachingSeen = false;
        let overlayVisibleDuringApproach = null;
        let approachingAtMs = null;
        let finalEvent = null;
        let foregroundReassertions = 0;
        let productForegroundSeen = false;
        const externalForegroundDigests = new Set();
        let lastFgCheckAt = 0;
        const deadline = Date.now() + 35_000;
        while (Date.now() < deadline) {
          const loopNow = Date.now();
          if (loopNow - lastFgCheckAt >= 50) {
            lastFgCheckAt = loopNow;
            const fgNow = win32.fg();
            if (fgNow !== mainInfo.hwnd) {
              const kind = classifyForeground(fgNow, mainInfo.hwnd, petHwndRaw, []);
              if (kind === 'pet' || kind === 'overlay') {
                productForegroundSeen = true; // 不改断言、不重试：pet/overlay 抢前台应暴露为产品缺陷
              } else if (kind === 'other') {
                externalForegroundDigests.add(digestHandle(fgNow));
                if (foregroundReassertions < 30) {
                  foregroundReassertions += 1;
                  // harness 只重新安排自有 fixture 为前台（不改其它窗口、不发送输入），抵消宿主 IDE 抢前台噪声
                  await fgHelper.activateOwn(mainInfo.hwnd);
                }
              }
            }
          }
          const ev = await mainEvent().catch(() => null);
          const t = Date.now() - tGo;
          const key = `${ev?.generation ?? 'none'}:${ev?.snapshot?.phase ?? 'none'}:${ev?.snapshot?.movementId ?? ''}`;
          if (key !== lastKey) {
            trace.push({
              atMs: t, phase: ev?.snapshot?.phase ?? null, generation: ev?.generation ?? null,
              sessionId: ev?.snapshot?.sessionId ?? null, movementId: ev?.snapshot?.movementId ?? null,
              decisionOutcome: ev?.decision?.outcome ?? null, decisionReason: ev?.decision?.reason ?? null,
            });
            lastKey = key;
          }
          const phase = ev?.snapshot?.phase ?? null;
          if (phase === 'approaching') {
            approachingSeen = true;
            if (overlayVisibleDuringApproach === null) {
              approachingAtMs = t;
              const info = await readOverlayWindows().catch(() => null);
              overlayVisibleDuringApproach = (info?.visibleCount ?? 0) > 0;
            }
          }
          if (phase === 'indicating' && ev?.snapshot?.indication) { finalEvent = ev; break; }
          if (phase === 'stopped' || phase === 'looking') { finalEvent = ev; break; }
          await sleep(70);
        }
        const finalSnap = finalEvent?.snapshot ?? null;
        const phaseIndicating = finalSnap?.phase === 'indicating' && Boolean(finalSnap?.indication);
        const foregroundSummary = {
          activation,
          fixtureHwndDigest: digestHandle(mainInfo.hwnd),
          fgBeforeCommandDigest: digestHandle(fgBeforeCmd),
          fixtureForegroundBefore: fgBeforeCmd === mainInfo.hwnd,
          foregroundReassertions,
          externalForegroundDigests: [...externalForegroundDigests],
          productForegroundSeen,
        };
        if (!phaseIndicating) {
          const stopReason = finalSnap?.stopReason ?? null;
          const attemptSummary = {
            attempt, attemptTargetId: target.targetId, stopReason, trace, approachingSeen, overlayVisibleDuringApproach,
            foreground: foregroundSummary, finalEvent: summarizeEvent(finalEvent),
            command: { status: res.status, ok: res.json?.ok ?? false, error: res.error ?? null },
            expectedAnchor, expectedAnchorTopLeft, startRect,
          };
          if (EXTERNAL_INTERRUPT_REASONS.has(String(stopReason ?? '')) && attempt < 3) {
            interruptions.push(attemptSummary);
            await waitOverlayHidden(2000).catch(() => null);
            continue;
          }
          lastFailure = { reason: `真实 approach 未进入 indicating（stopReason=${stopReason}，attempt=${attempt}）`, ...attemptSummary, dips: dipRect };
          break;
        }
        success = {
          attempt, dipRect, expectedAnchor, expectedAnchorTopLeft, startRect, placed,
          ctxBefore, ctxAfterPlace, res, trace, approachingSeen, overlayVisibleDuringApproach, approachingAtMs,
          finalEvent, finalSnap, foregroundSummary, target,
        };
        break;
      }
      if (!success) {
        if (!lastFailure && interruptions.length) {
          return {
            status: 'UNCOVERED',
            details: {
              reason: '连续受外部只读信号/宿主交互中断（user-clicked-elsewhere 等），未完成 indicating 验证；外部信号中断由 T6-2 专项覆盖',
              interruptions,
            },
          };
        }
        return { status: 'FAIL', details: { ...(lastFailure ?? { reason: '未执行' }), interruptions } };
      }
      const {
        attempt, dipRect, expectedAnchor, expectedAnchorTopLeft, startRect, placed,
        ctxBefore, ctxAfterPlace, res, trace, approachingSeen, overlayVisibleDuringApproach, approachingAtMs,
        finalEvent, finalSnap, foregroundSummary, target,
      } = success;
      const expected = expectedClip(primaryDisplay.boundsDip, dipRect);
      const shown = await waitOverlayShown(4000);
      const domRes = await waitOverlayDom((dom) => domMatchesExpected(dom, expected, 'default'), 4000);
      const dom = domRes?.dom ?? null;
      const checksDom = domChecks(dom, expected, 'default', primaryDisplay);
      if (dom) pushDomSample('phase-indicating', dom, checksDom);
      const freshOverlayInfo = await readOverlayWindows().catch(() => null);
      collectSensitiveFromOverlays(freshOverlayInfo);
      const visibleOverlay = (freshOverlayInfo?.overlays ?? shown.info?.overlays ?? []).find((o) => o.visible) ?? null;
      const fgAfterIndication = win32.fg();
      const petFocusAfter = await petWindowFocused();
      const statsNow = await readStats();
      indicatingStatsRaw = statsNow;
      const statsSummary = summarizeStats(statsNow);
      const overlayBoundsMatch = Boolean(visibleOverlay && sameRect(visibleOverlay.bounds, primaryDisplay.boundsDip, 1.01));
      const fgAfterIndicationKind = classifyForeground(fgAfterIndication, mainInfo.hwnd, petHwndRaw, visibleOverlay ? [visibleOverlay] : []);
      const finalForegroundSummary = {
        ...foregroundSummary,
        fgAfterIndicationDigest: digestHandle(fgAfterIndication),
        fixtureForegroundAfter: fgAfterIndication === mainInfo.hwnd,
        fgAfterIndicationKind,
        fgUnchanged: foregroundSummary.fgBeforeCommandDigest === digestHandle(fgAfterIndication),
        productForegroundSeen: foregroundSummary.productForegroundSeen === true || fgAfterIndicationKind === 'pet' || fgAfterIndicationKind === 'overlay',
        petWindowFocusedAfter: petFocusAfter?.focused ?? null,
        overlayFocused: Boolean(visibleOverlay?.focused),
      };
      if (fgAfterIndicationKind === 'other') {
        finalForegroundSummary.externalForegroundDigests = [...new Set([...(foregroundSummary.externalForegroundDigests ?? []), digestHandle(fgAfterIndication)])];
      }
      const checks = {
        commandOk: res.status === 200 && res.json?.ok === true,
        approachingSeen,
        overlayHiddenDuringApproach: overlayVisibleDuringApproach === false,
        noPetOrOverlayForegroundSteal: finalForegroundSummary.productForegroundSeen === false,
        indicatingEvent: finalSnap?.phase === 'indicating' && Boolean(finalSnap?.indication) && finalSnap.indication.targetId === target.targetId,
        indicationGeneration: finalSnap?.indication?.observationGeneration === target.observationGeneration,
        planReachable: finalSnap?.plan?.status === 'reachable' && Boolean(finalSnap?.plan?.anchor),
        overlayVisible: (freshOverlayInfo?.visibleCount ?? shown.info?.visibleCount ?? 0) > 0 && shown.bridge !== false,
        boundsMatchDisplay: overlayBoundsMatch,
        matchedDisplayId: visibleOverlay?.matchedDisplayId === primaryDisplay.displayId,
        domOk: allDomChecksTrue(checksDom),
      };
      await callPet('/pet/command', { action: 'approach', target: { action: 'clear' } });
      await waitEvent((e) => e.snapshot?.phase === 'stopped' && e.snapshot?.sessionId === null, 3000, 'indicating-clear').catch(() => null);
      const hidden = await waitOverlayHidden(2500);
      checks.hiddenAfterClear = (hidden.info?.visibleCount ?? 0) === 0 && hidden.bridge !== true;
      indicatingResult = {
        attempts: attempt,
        externalInterruptions: interruptions,
        command: { status: res.status, ok: res.json?.ok ?? false, error: res.error ?? null },
        trace,
        approachingAtMs,
        overlayVisibleDuringApproach,
        finalEvent: summarizeEvent(finalEvent),
        expectedAnchor, expectedAnchorTopLeft, actualAnchor: finalSnap.plan?.anchor ?? null,
        startRect, placed,
        windowGeneration: { before: ctxBefore?.windowGeneration ?? null, afterPlace: ctxAfterPlace?.windowGeneration ?? null },
        overlay: summarizeOverlayWindows({
          overlayCount: freshOverlayInfo?.overlayCount ?? shown.info?.overlayCount ?? 0,
          visibleCount: freshOverlayInfo?.visibleCount ?? shown.info?.visibleCount ?? 0,
          overlays: visibleOverlay ? [visibleOverlay] : [],
        }).overlays[0] ?? null,
        dom: summarizeDom(dom),
        domChecks: checksDom,
        foreground: finalForegroundSummary,
        stats: statsSummary,
        checks,
      };
      return { status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL', details: indicatingResult };
    });

    // ── 9) 取消/清除后隐藏 ─────────────────────────────────────────────────
    await step('overlay-hidden-cancel-clear', async () => {
      let placement = await placePetOnDisplay(primaryDisplay, await petBoundsNow());
      if (!placement.matched) throw new Error('无法将桌宠放置到主屏');
      const fresh = await readFreshRealElement();
      const el = fresh.el;
      const dip = el?.spatialRect && rectValid(el.spatialRect) ? dipRectToDip(el.spatialRect, primaryDisplay) : baseRectForDisplay(primaryDisplay);
      const now = Date.now();
      const target = makeTarget({
        targetId: 'v79-t6-cancel-clear', rect: dip, display: primaryDisplay,
        observedAt: now, expiresAt: now + 60_000,
        providerIdentity: el?.spatialRect ? realProviderIdentity(el) : undefined,
      });
      const expected = expectedClip(primaryDisplay.boundsDip, dip);
      const res = await callPet('/pet/command', { action: 'approach', target: { action: 'set', target, roamingAllowed: false } });
      const ev = await waitEvent((e) => e.snapshot?.phase === 'looking' && e.snapshot?.target?.targetId === target.targetId, 5000, 'cancel-looking');
      const shown = await waitOverlayShown(4000);
      const domRes = await waitOverlayDom((dom) => domMatchesExpected(dom, expected, 'default'), 4000);
      const dom = domRes?.dom ?? null;
      if (dom) pushDomSample('cancel-clear', dom, domChecks(dom, expected, 'default', primaryDisplay));
      const clearRes = await callPet('/pet/command', { action: 'approach', target: { action: 'clear' } });
      const stopped = await waitEvent((e) => e.snapshot?.phase === 'stopped' && e.snapshot?.sessionId === null, 3000, 'cancel-stopped');
      const hidden = await waitOverlayHidden(2500);
      const checks = {
        commandOk: res.status === 200 && res.json?.ok === true,
        lookingVisible: (shown.info?.visibleCount ?? 0) > 0 && shown.bridge !== false,
        clearOk: clearRes.status === 200 && clearRes.json?.ok === true,
        stoppedAfterCancel: stopped.snapshot?.phase === 'stopped' && stopped.snapshot?.sessionId === null,
        stopReasonCleared: stopped.snapshot?.stopReason === 'cleared',
        hiddenAfterCancel: (hidden.info?.visibleCount ?? 0) === 0 && hidden.bridge !== true,
      };
      cancelResult = { event: summarizeEvent(ev), stoppedEvent: summarizeEvent(stopped), checks };
      return { status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL', details: cancelResult };
    });

    // ── 10) TTL 过期后隐藏 ─────────────────────────────────────────────────
    await step('overlay-hidden-ttl-expiry', async () => {
      const interruptions = [];
      let success = null;
      let lastFailure = null;
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        if (win32 && fgHelper) {
          await fgHelper.activateOwn(mainInfo.hwnd).catch(() => null);
          await sleep(150);
        }
        const placement = await placePetOnDisplay(primaryDisplay, await petBoundsNow());
        if (!placement.matched) { lastFailure = { reason: '无法将桌宠放置到主屏', placement }; break; }
        const fresh = await readFreshRealElement();
        const el = fresh.el;
        const dip = el?.spatialRect && rectValid(el.spatialRect) ? dipRectToDip(el.spatialRect, primaryDisplay) : baseRectForDisplay(primaryDisplay);
        const expected = expectedClip(primaryDisplay.boundsDip, dip);
        const now = Date.now();
        const target = makeTarget({
          targetId: `v79-t6-ttl-expiry-${attempt}`, rect: dip, display: primaryDisplay,
          observedAt: now, expiresAt: now + TTL_MS,
          providerIdentity: el?.spatialRect ? realProviderIdentity(el) : undefined,
        });
        const tSet = Date.now();
        const res = await callPet('/pet/command', { action: 'approach', target: { action: 'set', target, roamingAllowed: false } });
        let lookingEv = null;
        let shown = null;
        let dom = null;
        let shownAt = null;
        let shownBeforeExpiry = false;
        try {
          lookingEv = await waitEvent((e) => e.snapshot?.phase === 'looking' && e.snapshot?.target?.targetId === target.targetId, 5000, 'ttl-looking');
          shown = await waitOverlayShown(2500);
          const domRes = await waitOverlayDom((d) => domMatchesExpected(d, expected, 'default'), 2500);
          dom = domRes?.dom ?? null;
          if (dom) pushDomSample('ttl-expiry', dom, domChecks(dom, expected, 'default', primaryDisplay));
          shownAt = Date.now();
          shownBeforeExpiry = (shown.info?.visibleCount ?? 0) > 0 && shown.bridge !== false && Boolean(dom);
        } catch (error) {
          lastFailure = { reason: 'TTL looking 阶段异常', error: sanitizeError(error), attempt };
          break;
        }
        let stopEv = null;
        const stopDeadline = tSet + TTL_MS + 5000;
        while (Date.now() < stopDeadline) {
          const ev = await mainEvent().catch(() => null);
          if (ev?.snapshot?.phase === 'stopped' && ev?.snapshot?.sessionId === null) { stopEv = ev; break; }
          await sleep(70);
        }
        const expiredAt = Date.now();
        const stopReason = String(stopEv?.snapshot?.stopReason ?? '');
        if (!stopEv) {
          lastFailure = { reason: '等待 TTL 过期事件超时', attempt, shownBeforeExpiry, lookingEvent: summarizeEvent(lookingEv) };
          break;
        }
        if (!EXPIRY_REASONS.has(stopReason)) {
          const attemptSummary = {
            attempt, targetId: target.targetId, stopReason, elapsedFromSetMs: expiredAt - tSet,
            lookingEvent: summarizeEvent(lookingEv), stopEvent: summarizeEvent(stopEv),
          };
          if (EXTERNAL_INTERRUPT_REASONS.has(stopReason) && attempt < 3) {
            interruptions.push(attemptSummary);
            await waitOverlayHidden(2000).catch(() => null);
            continue;
          }
          lastFailure = { reason: `TTL 会话被非过期原因停止（${stopReason}）`, ...attemptSummary };
          break;
        }
        const hidden = await waitOverlayHidden(2500);
        const elapsedFromSetMs = expiredAt - tSet;
        const shownToExpireMs = shownAt !== null ? expiredAt - shownAt : null;
        const checks = {
          commandOk: res.status === 200 && res.json?.ok === true,
          lookingShownBeforeExpiry: shownBeforeExpiry,
          stoppedByExpiry: true,
          hiddenAfterExpiry: (hidden.info?.visibleCount ?? 0) === 0 && hidden.bridge !== true,
          timingOk: elapsedFromSetMs >= TTL_MS - 800 && elapsedFromSetMs <= TTL_MS + 4500,
        };
        success = {
          attempts: attempt,
          externalInterruptions: interruptions,
          ttlMs: TTL_MS,
          elapsedFromSetMs,
          shownToExpireMs,
          lookingEvent: summarizeEvent(lookingEv),
          expiredEvent: summarizeEvent(stopEv),
          targetRect: roundRect(dip),
          checks,
        };
        break;
      }
      if (!success) {
        if (!lastFailure && interruptions.length) {
          return {
            status: 'UNCOVERED',
            details: {
              reason: '连续受外部只读信号/宿主交互中断，未完成 TTL 过期验证；外部信号中断由 T6-2 专项覆盖',
              interruptions,
            },
          };
        }
        return { status: 'FAIL', details: { ...(lastFailure ?? { reason: '未执行' }), interruptions } };
      }
      expiryResult = success;
      return { status: Object.values(success.checks).every(Boolean) ? 'PASS' : 'FAIL', details: success };
    });

    // ── 11) arrived 相位显示（生产桥直连，标注注入路径；含 default/uncertain） ──
    await step('overlay-phase-arrived-visible', async () => {
      const lastEv = await mainEvent();
      if (!lastEv || !Number.isInteger(lastEv.generation) || !Number.isInteger(lastEv.windowGeneration)) {
        return { status: 'UNCOVERED', details: { reason: '缺少当前 approach 事件代际，无法构造 bridge 同步事件' } };
      }
      let placement = await placePetOnDisplay(primaryDisplay, await petBoundsNow());
      if (!placement.matched) throw new Error('无法将桌宠放置到主屏');
      const base = baseRectForDisplay(primaryDisplay);
      const now = Date.now();
      const displayId = primaryDisplay.displayId;
      const scaleFactor = primaryDisplay.scaleFactor;
      const geometryVersion = geometry.geometryVersion;
      const buildArrivedEvent = ({ verificationState, actionable, confidence }) => ({
        windowGeneration: lastEv.windowGeneration,
        geometryVersion,
        generation: lastEv.generation,
        origin: 'user-request',
        display: { displayId, geometryVersion, scaleFactor },
        snapshot: {
          phase: 'arrived', epoch: 1, sessionId: `v79-t6-arrived-direct:${verificationState}`,
          activityId: 'v79-t6-arrived-direct', stopReason: null, movementId: null,
          windowGeneration: lastEv.windowGeneration,
          target: {
            targetId: 'v79-t6-arrived-direct', observationGeneration: 1,
            providerIdentity: { provider: 'uia', windowHandle: '1', processId: 1, uiaPath: 'window' },
            kind: 'button', verificationState, actionable, confidence,
            targetRect: {
              space: 'dipGlobal', x: base.x, y: base.y, width: base.width, height: base.height,
              displayId, scaleFactor, geometryVersion, observedAt: now,
            },
            approachAnchor: null, observedAt: now, expiresAt: now + 60_000,
          },
          plan: null, indication: null, lastPosition: null, intents: [],
        },
        decision: {
          outcome: 'arrived', accepted: true, reason: 'arrival-pending-confirmation', phase: 'arrived',
          epoch: 1, sessionId: `v79-t6-arrived-direct:${verificationState}`, targetId: 'v79-t6-arrived-direct',
          observationGeneration: 1, movementId: null, windowGeneration: lastEv.windowGeneration,
          plan: null, indication: null, intents: [], warnings: [],
        },
        candidates: [],
      });
      const syncBridge = (event) => app.evaluate((_electron, payload) => {
        const pm = globalThis.__wbfmPetManager;
        const bridge = pm?.approachOverlay;
        if (!pm || !bridge || typeof bridge.sync !== 'function') return { ok: false, reason: 'overlay-bridge-unavailable' };
        try {
          const accepted = bridge.sync(payload.event);
          return { ok: true, accepted, visible: bridge.isVisible() === true };
        } catch (error) {
          return { ok: false, reason: String(error?.message ?? error).slice(0, 120) };
        }
      }, { event });
      const clearBridge = () => app.evaluate(() => {
        const pm = globalThis.__wbfmPetManager;
        try { pm?.approachOverlay?.clear?.(); return true; } catch { return false; }
      });
      const expected = expectedClip(primaryDisplay.boundsDip, base);
      const cases = [];
      for (const def of [
        { name: 'verified-default', verificationState: 'verified', actionable: true, confidence: 0.9, tone: 'default' },
        { name: 'needs-confirmation-uncertain', verificationState: 'needs_confirmation', actionable: false, confidence: 0.4, tone: 'uncertain' },
      ]) {
        const event = buildArrivedEvent(def);
        const syncRes = await syncBridge(event);
        let shown = null;
        let domRes = null;
        let dom = null;
        let checks = null;
        if (syncRes.ok && syncRes.accepted === true) {
          shown = await waitOverlayShown(3000);
          domRes = await waitOverlayDom((d) => domMatchesExpected(d, expected, def.tone), 3000);
          dom = domRes?.dom ?? null;
          checks = domChecks(dom, expected, def.tone, primaryDisplay);
          if (dom) pushDomSample(`phase-arrived:${def.name}`, dom, checks);
          const visibleOverlay = (shown.info?.overlays ?? []).find((o) => o.visible) ?? null;
          checks = {
            ...checks,
            bridgeVisible: syncRes.visible === true && shown.bridge !== false,
            overlayVisible: (shown.info?.visibleCount ?? 0) > 0,
            boundsMatchDisplay: Boolean(visibleOverlay && sameRect(visibleOverlay.bounds, primaryDisplay.boundsDip, 1.01)),
            matchedDisplayId: visibleOverlay?.matchedDisplayId === displayId,
          };
        }
        await clearBridge();
        const hidden = await waitOverlayHidden(2000);
        const caseOk = Boolean(syncRes.ok && syncRes.accepted === true && checks && allDomChecksTrue(domChecks(dom, expected, def.tone, primaryDisplay)) &&
          Object.values(checks).every((v) => v === true) && (hidden.info?.visibleCount ?? 0) === 0);
        cases.push({
          name: def.name, tone: def.tone,
          sync: { ok: syncRes.ok, accepted: syncRes.accepted ?? null, visible: syncRes.visible ?? null, reason: syncRes.reason ?? null },
          dom: summarizeDom(dom),
          checks,
          hiddenAfterClear: (hidden.info?.visibleCount ?? 0) === 0 && hidden.bridge !== true,
          ok: caseOk,
        });
      }
      const pass = cases.length === 2 && cases.every((c) => c.ok === true);
      arrivedDirectResult = {
        injectionPath: 'production ApproachOverlayBridge.sync direct in isolated main process (real DisplayGeometry + real overlay window)',
        injectionReason: '启用只读 reobserve 时 coordinator 在 onArrival 后直接 confirm 并 emit indicating，不对外 emit arrived；桥接契约仍须支持 arrived 相位。',
        generationUsed: lastEv.generation,
        windowGenerationUsed: lastEv.windowGeneration,
        cases,
      };
      return { status: pass ? 'PASS' : 'FAIL', details: arrivedDirectResult };
    });

    // ── 12) 显示几何变化隐藏（screen 'display-metrics-changed' 驱动真实 registry） ──
    await step('overlay-hidden-display-geometry-change', async () => {
      let placement = await placePetOnDisplay(primaryDisplay, await petBoundsNow());
      if (!placement.matched) throw new Error('无法将桌宠放置到主屏');
      const beforeRes = await refreshGeometry();
      const beforeGeom = beforeRes.geometry;
      const base = baseRectForDisplay(primaryDisplay);
      const now = Date.now();
      const target = makeTarget({
        targetId: 'v79-t6-geometry-change', rect: base, display: primaryDisplay,
        observedAt: now, expiresAt: now + 60_000,
        providerIdentity: primaryElementRaw ? realProviderIdentity(primaryElementRaw) : undefined,
      });
      const expected = expectedClip(primaryDisplay.boundsDip, base);
      await callPet('/pet/command', { action: 'approach', target: { action: 'set', target, roamingAllowed: false } });
      const lookingEv = await waitEvent((e) => e.snapshot?.phase === 'looking' && e.snapshot?.target?.targetId === target.targetId, 5000, 'geometry-looking');
      const shown = await waitOverlayShown(4000);
      const domRes = await waitOverlayDom((dom) => domMatchesExpected(dom, expected, 'default'), 4000);
      if (domRes?.dom) pushDomSample('geometry-change-before', domRes.dom, domChecks(domRes.dom, expected, 'default', primaryDisplay));
      const emitRes = await app.evaluate(({ screen }) => {
        if (!screen || typeof screen.emit !== 'function') return { ok: false, reason: 'screen.emit-unavailable' };
        try {
          screen.emit('display-metrics-changed', {}, []);
          return { ok: true };
        } catch (error) {
          return { ok: false, reason: String(error?.message ?? error).slice(0, 120) };
        }
      });
      await sleep(600);
      const afterRes = await refreshGeometry();
      const afterGeom = afterRes.geometry;
      const versionIncremented = Number.isInteger(beforeGeom?.geometryVersion) && Number.isInteger(afterGeom?.geometryVersion) &&
        afterGeom.geometryVersion > beforeGeom.geometryVersion;
      const hidden = await waitOverlayHidden(2500);
      const hiddenOk = (hidden.info?.visibleCount ?? 0) === 0 && hidden.bridge !== true;
      let clearOk = null;
      let sessionStillActive = null;
      if (versionIncremented) {
        const clearRes = await callPet('/pet/command', { action: 'approach', target: { action: 'clear' } });
        await waitEvent((e) => e.snapshot?.phase === 'stopped' && e.snapshot?.sessionId === null, 3000, 'geometry-clear').catch(() => null);
        clearOk = clearRes.status === 200 && clearRes.json?.ok === true;
      } else {
        const ev = await mainEvent().catch(() => null);
        sessionStillActive = ev?.snapshot?.phase === 'looking';
        await callPet('/pet/command', { action: 'approach', target: { action: 'clear' } }).catch(() => null);
      }
      const basePass = shown.info?.visibleCount > 0 && emitRes.ok === true && hiddenOk;
      const pass = basePass && versionIncremented && clearOk === true;
      geometryChangeResult = {
        beforeGeometryVersion: beforeGeom?.geometryVersion ?? null,
        afterGeometryVersion: afterGeom?.geometryVersion ?? null,
        versionIncremented,
        emitResult: emitRes,
        overlayVisibleBefore: (shown.info?.visibleCount ?? 0) > 0,
        overlayHiddenAfter: hiddenOk,
        bridgeVisibleAfter: hidden.bridge ?? null,
        sessionStillActiveIfNoRefresh: sessionStillActive,
        clearOk,
        lookingEvent: summarizeEvent(lookingEv),
        checks: { overlayWasVisible: (shown.info?.visibleCount ?? 0) > 0, emitOk: emitRes.ok === true, versionIncremented, hiddenOk, clearOk: clearOk === true },
      };
      if (!versionIncremented) {
        return {
          status: 'UNCOVERED',
          details: {
            ...geometryChangeResult,
            reason: emitRes.ok === false ? `screen.emit 不可用：${emitRes.reason ?? 'unknown'}` : 'screen.emit display-metrics-changed 未驱动 geometryVersion 递增；不改系统分辨率，故不伪造覆盖',
          },
        };
      }
      return { status: pass ? 'PASS' : 'FAIL', details: geometryChangeResult };
    });
    if (geometryChangeResult?.versionIncremented) {
      // refreshGeometry 已更新 displays/primaryDisplay/geometry；确保后续测点使用新代际
      displays = Array.isArray(geometry.displays) ? geometry.displays : displays;
      primaryDisplay = displays.find((d) => d.isPrimary) ?? primaryDisplay;
    }

    // ── 13) 换模型隐藏 ─────────────────────────────────────────────────────
    await step('overlay-hidden-model-change', async () => {
      const isOpenBefore = await petIsOpen();
      if (!isOpenBefore) {
        const reopen = await callPet('/pet/command', { action: 'open', modelId: ALT_MODEL_ID });
        await sleep(800);
        if (reopen.status !== 200) return { status: 'FAIL', details: { reason: '桌宠未打开且重开失败', reopen } };
      }
      let placement = await placePetOnDisplay(primaryDisplay, await petBoundsNow());
      if (!placement.matched) throw new Error('无法将桌宠放置到主屏');
      const fresh = await readFreshRealElement();
      const el = fresh.el;
      const dip = el?.spatialRect && rectValid(el.spatialRect) ? dipRectToDip(el.spatialRect, primaryDisplay) : baseRectForDisplay(primaryDisplay);
      const now = Date.now();
      const target = makeTarget({
        targetId: 'v79-t6-model-change', rect: dip, display: primaryDisplay,
        observedAt: now, expiresAt: now + 60_000,
        providerIdentity: el?.spatialRect ? realProviderIdentity(el) : undefined,
      });
      const expected = expectedClip(primaryDisplay.boundsDip, dip);
      const setRes = await callPet('/pet/command', { action: 'approach', target: { action: 'set', target, roamingAllowed: false } });
      const ev = await waitEvent((e) => e.snapshot?.phase === 'looking' && e.snapshot?.target?.targetId === target.targetId, 5000, 'model-looking');
      const shown = await waitOverlayShown(4000);
      const domRes = await waitOverlayDom((dom) => domMatchesExpected(dom, expected, 'default'), 4000);
      if (domRes?.dom) pushDomSample('model-change-before', domRes.dom, domChecks(domRes.dom, expected, 'default', primaryDisplay));
      const modelBefore = await petModelId();
      const ctxBefore = await petSpatialContext();
      const fgBefore = win32 ? win32.fg() : null;
      const tModel = Date.now();
      const modelRes = await callPet('/pet/command', { action: 'model', modelId: ALT_MODEL_ID }, 35_000);
      const modelElapsedMs = Date.now() - tModel;
      await sleep(600);
      const hidden = await waitOverlayHidden(3000);
      const modelAfter = await petModelId();
      const isOpenAfter = await petIsOpen();
      const fgAfter = win32 ? win32.fg() : null;
      const hiddenOk = (hidden.info?.visibleCount ?? 0) === 0 && hidden.bridge !== true;
      const checks = {
        commandOk: setRes.status === 200 && setRes.json?.ok === true,
        overlayWasVisible: (shown.info?.visibleCount ?? 0) > 0,
        modelCommandOk: modelRes.status === 200 && modelRes.json?.ok === true,
        modelChanged: modelAfter === ALT_MODEL_ID,
        petStillOpen: isOpenAfter === true,
        hiddenAfterModelChange: hiddenOk,
      };
      modelChangeResult = {
        modelBefore, modelAfter, modelElapsedMs,
        command: { status: modelRes.status, ok: modelRes.json?.ok ?? false, error: modelRes.error ?? null },
        windowGenerationBefore: ctxBefore?.windowGeneration ?? null,
        foreground: { fgBeforeDigest: digestHandle(fgBefore), fgAfterDigest: digestHandle(fgAfter), fgUnchanged: fgBefore !== null && fgBefore === fgAfter },
        overlayAfter: summarizeOverlayWindows(hidden.info),
        bridgeVisibleAfter: hidden.bridge ?? null,
        lookingEvent: summarizeEvent(ev),
        checks,
      };
      return { status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL', details: modelChangeResult };
    });

    // ── 14) 窗口关闭隐藏 ───────────────────────────────────────────────────
    await step('overlay-hidden-window-close', async () => {
      if (!(await petIsOpen())) {
        const reopen = await callPet('/pet/command', { action: 'open', modelId: ALT_MODEL_ID });
        await sleep(900);
        if (reopen.status !== 200) return { status: 'FAIL', details: { reason: '桌宠未打开且重开失败', reopen } };
      }
      const ctxNow = await petSpatialContext();
      if (!ctxNow) return { status: 'FAIL', details: { reason: '桌宠上下文缺失' } };
      const display = currentDisplayForCtx(ctxNow);
      if (!display) return { status: 'FAIL', details: { reason: '找不到当前显示器' } };
      if (display.displayId !== primaryDisplay.displayId) {
        const placement = await placePetOnDisplay(primaryDisplay, await petBoundsNow());
        if (!placement.matched) throw new Error('无法将桌宠放置到主屏');
      }
      const fresh = await readFreshRealElement();
      const el = fresh.el;
      const dip = el?.spatialRect && rectValid(el.spatialRect) ? dipRectToDip(el.spatialRect, primaryDisplay) : baseRectForDisplay(primaryDisplay);
      const now = Date.now();
      const target = makeTarget({
        targetId: 'v79-t6-window-close', rect: dip, display: primaryDisplay,
        observedAt: now, expiresAt: now + 60_000,
        providerIdentity: el?.spatialRect ? realProviderIdentity(el) : undefined,
      });
      const expected = expectedClip(primaryDisplay.boundsDip, dip);
      const setRes = await callPet('/pet/command', { action: 'approach', target: { action: 'set', target, roamingAllowed: false } });
      const ev = await waitEvent((e) => e.snapshot?.phase === 'looking' && e.snapshot?.target?.targetId === target.targetId, 5000, 'close-looking');
      const shown = await waitOverlayShown(4000);
      const domRes = await waitOverlayDom((dom) => domMatchesExpected(dom, expected, 'default'), 4000);
      if (domRes?.dom) pushDomSample('window-close-before', domRes.dom, domChecks(domRes.dom, expected, 'default', primaryDisplay));
      const fgBefore = win32 ? win32.fg() : null;
      const closeRes = await callPet('/pet/command', { action: 'close' });
      const deadline = Date.now() + 6000;
      let isOpen = true;
      while (Date.now() < deadline) {
        isOpen = await petIsOpen().catch(() => true);
        if (isOpen === false) break;
        await sleep(150);
      }
      const eventAfterClose = await mainEvent().catch(() => null);
      const hidden = await waitOverlayHidden(3000);
      const fgAfter = win32 ? win32.fg() : null;
      const petWindowAfter = await petWindowFocused().catch(() => null);
      const hiddenOk = (hidden.info?.visibleCount ?? 0) === 0 && hidden.bridge !== true;
      const checks = {
        commandOk: setRes.status === 200 && setRes.json?.ok === true,
        overlayWasVisible: (shown.info?.visibleCount ?? 0) > 0,
        closeCommandOk: closeRes.status === 200 && closeRes.json?.ok === true,
        petClosed: isOpen === false,
        hiddenAfterClose: hiddenOk,
        approachEventNullAfterClose: eventAfterClose === null,
      };
      closeResult = {
        closeCommand: { status: closeRes.status, ok: closeRes.json?.ok ?? false, error: closeRes.error ?? null },
        managerIsOpenAfter: isOpen,
        approachEventAfterClose: eventAfterClose,
        petWindowAfterClose: petWindowAfter,
        overlayAfter: summarizeOverlayWindows(hidden.info),
        bridgeVisibleAfter: hidden.bridge ?? null,
        foreground: { fgBeforeDigest: digestHandle(fgBefore), fgAfterDigest: digestHandle(fgAfter), fgUnchanged: fgBefore !== null && fgBefore === fgAfter },
        lookingEvent: summarizeEvent(ev),
        checks,
      };
      return { status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL', details: closeResult };
    });

    // ── 15) overlay 根与装饰 pointer-events:none / 无可聚焦/脚本（汇总所有 DOM 采样） ──
    await step('overlay-pointer-events-root-decorations-none', async () => {
      const sampleCount = domSamples.length;
      const distinctContexts = new Set(domSamples.map((s) => s.context));
      const checks = {
        enoughSamples: sampleCount >= 5,
        distinctContexts: distinctContexts.size >= 5,
        allDomPresent: domSamples.every((s) => s.domPresent === true),
        allPointerEventsNone: domSamples.every((s) => s.pointerAllNone === true),
        allNoNonNoneElements: domSamples.every((s) => Array.isArray(s.pointerEventsNonNone) && s.pointerEventsNonNone.length === 0),
        allZeroScript: domSamples.every((s) => s.scriptCount === 0),
        allZeroFocusable: domSamples.every((s) => s.focusableCount === 0),
        allZeroFormControl: domSamples.every((s) => s.formControlCount === 0),
      };
      return {
        status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL',
        details: {
          sampleCount,
          contexts: [...distinctContexts],
          samples: domSamples.map((s) => ({
            context: s.context, domPresent: s.domPresent,
            pointerAllNone: s.pointerAllNone,
            nonNoneCount: Array.isArray(s.pointerEventsNonNone) ? s.pointerEventsNonNone.length : null,
            scriptCount: s.scriptCount, focusableCount: s.focusableCount, formControlCount: s.formControlCount,
          })),
          checks,
        },
      };
    });

    // ── 16) 写窗归属与 pet 仲裁统计 ─────────────────────────────────────────
    await step('overlay-write-attribution-arbiter', async () => {
      const matrix = matrixStatsRaw?.stats ?? null;
      const indicating = indicatingStatsRaw?.stats ?? null;
      const click = clickStatsRaw?.stats ?? null;
      const matrixChecks = matrix ? {
        petZeroWritesDuringLook: matrix.productCount === 0 && matrix.setPositionCount === 0 && matrix.outsideArbiter === 0,
        overlayWritesSeparated: (matrix.overlayCount ?? 0) > 0 &&
          (matrixStatsRaw.overlayWrites ?? []).every((w) => w.source === 'overlay' && w.arbiter === false),
        rawTotalsEqual: matrix.rawStats?.productCount === (matrix.productCount ?? 0) + (matrix.overlayCount ?? 0) &&
          matrix.rawStats?.outsideArbiter === (matrix.outsideArbiter ?? 0) + (matrix.overlayCount ?? 0) &&
          matrix.rawStats?.setPositionCount === (matrix.setPositionCount ?? 0) + (matrix.overlaySetPositionCount ?? 0),
        noOverlayInPetSources: !Object.prototype.hasOwnProperty.call(matrix.sources ?? {}, 'overlay'),
      } : { missing: false };
      const petWriteSourcesAllowed = new Set(['roam', 'arbiter-coalesced']);
      const indicatingWrites = indicatingStatsRaw?.writes ?? [];
      const indicatingChecks = indicating ? {
        petWritesExist: (indicating.productCount ?? 0) > 0,
        petOutsideArbiterZero: indicating.outsideArbiter === 0,
        petSetPositionZero: indicating.setPositionCount === 0,
        petSourcesArbiterOnly: Object.keys(indicating.sources ?? {}).length > 0 &&
          Object.keys(indicating.sources ?? {}).every((k) => petWriteSourcesAllowed.has(k)),
        petWritesArbiterTrue: indicatingWrites.length > 0 && indicatingWrites.every((w) => w.arbiter === true),
        petSizeKeyOnly: Object.keys(indicating.sizeKeys ?? {}).length === 1,
        overlayWritesSeparated: (indicating.overlayCount ?? 0) >= 1 &&
          (indicatingStatsRaw.overlayWrites ?? []).every((w) => w.source === 'overlay' && w.arbiter === false),
        rawTotalsEqual: indicating.rawStats?.productCount === (indicating.productCount ?? 0) + (indicating.overlayCount ?? 0) &&
          indicating.rawStats?.outsideArbiter === (indicating.outsideArbiter ?? 0) + (indicating.overlayCount ?? 0) &&
          indicating.rawStats?.setPositionCount === (indicating.setPositionCount ?? 0) + (indicating.overlaySetPositionCount ?? 0),
        overlaySizesNotInPetSizeKeys: Object.keys(indicating.sizeKeys ?? {}).every((k) => {
          const displaySizes = displays.map((d) => `${Math.round(d.boundsDip.width)}x${Math.round(d.boundsDip.height)}`);
          return !displaySizes.includes(k);
        }),
        overlaySizesMatchDisplay: (indicatingStatsRaw.overlayWrites ?? []).every((w) => {
          const displaySizes = displays.map((d) => `${Math.round(d.boundsDip.width)}x${Math.round(d.boundsDip.height)}`);
          return displaySizes.includes(`${w.width}x${w.height}`);
        }),
      } : { missing: false };
      const clickChecks = click ? {
        petZeroWritesDuringLook: click.productCount === 0 && click.outsideArbiter === 0,
        overlayWritesSeparated: (click.overlayCount ?? 0) >= 1 &&
          (clickStatsRaw.overlayWrites ?? []).every((w) => w.source === 'overlay' && w.arbiter === false),
        rawTotalsEqual: click.rawStats?.productCount === (click.productCount ?? 0) + (click.overlayCount ?? 0),
      } : { missing: false };
      const checks = {
        matrix: Object.values(matrixChecks).every(Boolean),
        indicating: Object.values(indicatingChecks).every(Boolean),
        click: Object.values(clickChecks).every(Boolean),
      };
      writeAttributionSummary = {
        matrixChecks, indicatingChecks, clickChecks,
        matrixStats: summarizeStats(matrixStatsRaw),
        indicatingStats: summarizeStats(indicatingStatsRaw),
        clickStats: summarizeStats(clickStatsRaw),
        note: 'overlay 的 setBounds 由 v78-task7-probes.task7MainPatch 按窗口身份（title/data URL）单列 overlayWrites/overlayCount；pet 统计仅含 pet 窗口，rawStats 保留 pet+overlay 总和。',
      };
      return { status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL', details: writeAttributionSummary };
    });

    // ── 17) 只读路由与写路由计数 ───────────────────────────────────────────
    await step('readonly-write-routes-zero', async () => {
      const forbiddenCalls = routeLog.filter((r) => r.kind === 'forbidden' || FORBIDDEN_ROUTES.has(r.route));
      const unknownChannelCalls = routeLog.filter((r) => r.route.startsWith('/') &&
        !READ_ONLY_CHANNEL_ROUTES.has(r.route) && !PET_ROUTES.has(r.route) && !FORBIDDEN_ROUTES.has(r.route));
      const counts = {};
      for (const r of routeLog) counts[r.route] = (counts[r.route] ?? 0) + 1;
      const petActions = routeLog.filter((r) => r.route === '/pet/command').map((r) => r.action);
      const pass = forbiddenCalls.length === 0 && unknownChannelCalls.length === 0 &&
        Object.keys(counts).every((route) => READ_ONLY_CHANNEL_ROUTES.has(route) || PET_ROUTES.has(route));
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          totalChannelPetCalls: routeLog.length,
          counts,
          petCommandActions: petActions,
          forbiddenRouteCalls: forbiddenCalls.length,
          forbiddenRoutesList: forbiddenCalls.map((r) => r.route),
          unknownRoutes: unknownChannelCalls.map((r) => r.route),
          note: '桌面控制通道仅调用只读 /displays/list、/windows/list、/uia/list；桌宠命令仅 /pet/status 与 /pet/command 白名单；未调用 focus/mouse/keyboard/appLaunch/browser* 写路由（真实点击由 harness Win32 对自有 fixture 执行）。',
        },
      };
    });

    notes.push('隔离运行时：独立 Next dev 42356 / Electron CDP 43156 / data 根与 userData 均位于 D:/caches/temp/wbfm-v79-task6-overlay；未改 hosts/依赖/ACL/系统环境；本机 node_modules/electron/dist ACL 问题沿用复制 Electron 二进制到隔离临时目录启动。');
    notes.push('只读边界：桌面控制通道只调用 /displays/list、/windows/list、/uia/list；桌宠只调用 /pet/status 与 /pet/command 白名单（真实 pet Bearer）；未调用任何写/激活/输入路由。');
    notes.push('真实点击：由 harness 通过 koffi/Win32 SetCursorPos + mouse_event 对自有 WPF fixture 的 Primary Action 按钮执行；发送前以 WindowFromPoint/GetAncestor 确认命中 fixture 自身且非 overlay，否则不点击；点击后恢复原光标位置；未操作用户应用或读取用户文件。');
    notes.push('arrived 相位：启用只读 reobserve 时 coordinator 在 onArrival 后直接 confirm 并 emit indicating，不对外 emit arrived；overlay-phase-arrived-visible 通过生产 ApproachOverlayBridge.sync 直连（真实 DisplayGeometry + 真实 overlay 窗口）验证 verified(default) 与 needs_confirmation(uncertain) 两种色调渲染与隐藏。');
    notes.push('显示几何变化：通过隔离 Electron 主进程触发既有 screen display-metrics-changed 事件驱动真实 DisplayGeometryRegistry 刷新（geometryVersion 递增），未改系统分辨率/显示器设置。');
    notes.push('真实 UIA 目标：fixture Primary Action 经 /uia/list 只读观察后由 harness 规范化 physicalGlobal→dipGlobal 并显式 verified/actionable=true（非 provider 原始输出）；主屏矩阵/取消/TTL/换模型/关窗使用该真实身份，副屏（150%/175%/负坐标）矩阵目标由真实 /displays/list 几何派生。');
    notes.push('写窗归属：v78-task7-probes.task7MainPatch 在隔离主进程原型级按窗口标题/data URL 单列 overlayWrites/overlayCount/overlaySizeKeys，并保留 rawStats 总和；仅工装使用。');
    notes.push('WBFM_T7=1 为产品既有测试工装开关；本脚本只读使用 __wbfmPetManager/__wbfmT7 快照，overlay 生产桥 sync/clear 仅用于 arrived 直连测点；桌宠开/关/换模型/approach 命令走真实 /pet/command。');
    notes.push('证据仅保留合成 fixture 名称、矩形/代际/计数与句柄/PID/token 摘要；未保存原始 HWND、PID、pet token、原始 overlay URL 或 overlay HTML。');
    findings.push({
      id: 'roaming-supervisor-disabled-stops-approach',
      severity: 'medium',
      status: 'fixed',
      message: 'T6-1 真机首次运行发现：漫游关闭（默认）时，approach 内部移动期间漫游主管 sync 会按 disabled 停止交还的 PetRoamingController，导致 approach 无法完成移动/indicating。已修复：PetRoamingHost 增加可选 isApproachMovementActive()（PetManager 以 approach 事件 phase=approaching 绑定），主管在内部 approach 移动占用时跳过 disabled 停止（window-closed 仍生效）；新增单测 pet-roaming-approach-guard.test.ts；修复后真机矩阵 18/18 PASS。',
    });
    notes.push('T6-1 真机矩阵发现并修复 1 项产品缺陷（roamSupervisor 在配置关闭时误停 approach 内部移动，见 findings）；修复后重跑本证据对应完整矩阵。');
    const externalInterruptionCount = (indicatingResult?.externalInterruptions?.length ?? 0) +
      (expiryResult?.externalInterruptions?.length ?? 0) +
      (clickResult?.attempts ?? []).filter((a) => a.stage === 'activation-failed').length;
    if (externalInterruptionCount > 0) {
      notes.push(`运行期间捕获宿主/外部交互干扰 ${externalInterruptionCount} 次（前台被宿主 IDE 窗口抢占或真实鼠标点击触发外部只读信号 user-clicked-elsewhere）；点击穿透测点在验证自有 fixture 为前台后完成，indicating/TTL 测点按 T6-2 契约记录中断并重试直至完成，不放宽断言、不伪造 PASS；外部信号专项由 T6-2 覆盖。`);
    }

    const cleanupNow = await (async () => {
      const fixtureCleanup = fixtureMain ? [await closeFixture(fixtureMain, mainInfo, win32)] : [];
      fixtureMain = null;
      const cleanup = await cleanupRuntime({
        electron: resourceState?.electron,
        next: resourceState?.next,
        fixtureServer: null,
        ports,
        electronPid: resourceState?.electron?.pid ?? null,
      });
      const fixtureProcessAlive = fixtureCleanup.some((f) => f.aliveAfter === true);
      cleanup.fixtureCleanup = fixtureCleanup;
      cleanup.fixtureProcessAlive = fixtureProcessAlive;
      cleanup.electronProcessAlive = Boolean(cleanup.electronProcessAlive || fixtureProcessAlive);
      cleanup.electronRootAlive = cleanup.steps?.electronClose === 'ok' ? false : null;
      return cleanup;
    })();
    resourceState = null;
    cleanupEvidence = cleanupNow;
    await step('cleanup-resources-released', async () => {
      const checksCleanup = {
        electronCloseOk: cleanupNow.steps?.electronClose === 'ok',
        electronProcessAliveFalse: cleanupNow.electronProcessAlive === false,
        fixtureProcessAliveFalse: cleanupNow.fixtureProcessAlive === false,
        allPortsFree: cleanupNow.allPortsFree === true,
      };
      return { status: Object.values(checksCleanup).every(Boolean) ? 'PASS' : 'FAIL', details: { checks: checksCleanup, cleanup: cleanupNow } };
    });

    const failures = checks.filter((c) => c.status === 'FAIL');
    const uncovered = checks.filter((c) => c.status === 'UNCOVERED');
    const blocked = checks.filter((c) => c.status === 'BLOCKED');
    const evidence = {
      schema: '7.9-task6-overlay-matrix-evidence-v1',
      task: 'v7.9 Task 6 T6-1',
      capturedAt: new Date().toISOString(),
      startedAt,
      script: 'scripts/avatar/v79-task6-overlay-matrix.mjs',
      fixtureScript: 'scripts/avatar/v79-task2-uia-fixture.ps1',
      runCommand: 'node scripts/avatar/v79-task6-overlay-matrix.mjs',
      repoHeadAtStart: currentHeadShort(),
      passed: failures.length === 0,
      status: failures.length > 0 ? 'failed' : ((uncovered.length || blocked.length) ? 'passed-with-uncovered' : 'passed'),
      summary: {
        total: checks.length,
        passed: checks.filter((c) => c.status === 'PASS').length,
        failed: failures.length,
        uncovered: uncovered.length,
        blocked: blocked.length,
      },
      matrix: checks,
      environment: {
        os: os.platform(),
        osRelease: os.release(),
        node: process.version,
        electron: null,
        isPackaged: null,
        fixtureKind: 'powershell-wpf-standard-controls',
        fixtureTitleSynthetic: MAIN_TITLE,
        fixturePidDigest: digestPid(fixturePid),
        modelId: MODEL_ID,
        altModelId: ALT_MODEL_ID,
        displayCount: displays.length,
        geometryVersion: geometry?.geometryVersion ?? null,
        displays: displays.map((d) => ({
          displayId: d.displayId, isPrimary: d.isPrimary, scaleFactor: d.scaleFactor,
          boundsDip: d.boundsDip, boundsPhysical: d.boundsPhysical,
          workAreaPhysical: d.workAreaPhysical, geometryVersion: d.geometryVersion,
        })),
        localHour: new Date().getHours(),
        dataRootLabel: 'D:/caches/temp/wbfm-v79-task6-overlay/data',
        rawDirLabel: 'D:/caches/temp/wbfm-v79-task6-overlay',
        desktopDistNote: '由本轮运行前 pnpm --filter @wbfm/shared build 与 pnpm --filter @wbfm/desktop build 更新的 ignored dist',
      },
      ports: { nextDev: DEV_PORT, electronDebug: DEBUG_PORT },
      isolation: {
        dataRootLabel: 'D:/caches/temp/wbfm-v79-task6-overlay/data',
        userDataLabel: 'D:/caches/temp/wbfm-v79-task6-overlay/user-data',
        rawDirLabel: 'D:/caches/temp/wbfm-v79-task6-overlay',
        tempElectronCopyDirLabel: 'D:/caches/temp/wbfm-v79-task6-overlay/electron-dist',
        hostResolverRulesUsed: false,
        hostsOrEnvModified: false,
        aclOrDepsModified: false,
        petEndpointTokenRedacted: true,
        launchMode: 'direct (no WBFM_SANDBOX_HOST; isolated cwd rawDir)',
      },
      observations: {
        petWindow: petInitial ? {
          windowGeneration: petInitial.ctx.windowGeneration,
          geometryVersion: petInitial.ctx.geometryVersion,
          displayId: petInitial.ctx.displayId,
          scaleFactor: petInitial.ctx.scaleFactor,
          bounds: petInitial.bounds,
          petPage: petInitial.pageInfo,
        } : null,
        matrix: matrixResults,
        privacy: privacyResult,
        clickThrough: clickResult,
        indicating: indicatingResult,
        cancelClear: cancelResult,
        ttlExpiry: expiryResult,
        arrivedDirect: arrivedDirectResult,
        geometryChange: geometryChangeResult,
        modelChange: modelChangeResult,
        windowClose: closeResult,
        writeAttribution: writeAttributionSummary,
        foregroundFocus: foregroundFocusSummary,
        routeCalls: routeLog,
        rawTiming,
      },
      cleanup: cleanupEvidence,
      failures,
      uncovered,
      blockers,
      findings,
      notes,
    };
    // Electron 版本从主进程补采已被关闭，使用启动时值（无法再 evaluate）；环境字段保持 null 时记录说明。
    if (electronEnvForEvidence) {
      evidence.environment.electron = electronEnvForEvidence.version ?? null;
      evidence.environment.isPackaged = electronEnvForEvidence.isPackaged ?? null;
    }
    // 机器脱敏扫描（token/原始 HWND/PID/canary/本地用户路径）；失败则证据整体标 failed
    const preRedactionJson = JSON.stringify(evidence);
    const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rawChecks = [];
    const seen = new Set();
    for (const item of rawSensitive) {
      if (!item?.value) continue;
      const key = `${item.numeric ? 'n' : 's'}:${item.value}`;
      if (seen.has(key)) continue;
      seen.add(key);
      let found;
      if (item.numeric) {
        found = new RegExp(`(^|[^0-9])${escapeRegExp(item.value)}([^0-9]|$)`).test(preRedactionJson);
      } else {
        found = preRedactionJson.includes(item.value);
      }
      rawChecks.push({ label: item.label, present: found });
    }
    const userProfile = process.env.USERPROFILE ?? '';
    const redaction = {
      rawFindings: rawChecks,
      tokenAbsent: !petToken || !preRedactionJson.includes(petToken),
      allRawValuesAbsent: rawChecks.every((r) => r.present === false),
      localUserPathAbsent: !userProfile || !preRedactionJson.toLowerCase().includes(userProfile.toLowerCase()),
    };
    redaction.passed = redaction.tokenAbsent && redaction.allRawValuesAbsent && redaction.localUserPathAbsent;
    evidence.redaction = redaction;
    if (!redaction.passed) {
      evidence.passed = false;
      evidence.status = 'failed';
      evidence.failures.push({ id: 'evidence-redaction', status: 'FAIL', details: redaction });
      evidence.findings.push({
        id: 'evidence-redaction-failed', severity: 'blocker',
        message: '证据脱敏扫描失败（原始句柄/PID/token/canary/本地用户路径检出）。',
      });
    }
    await writeFile(path.join(rawDir, 'task6-raw-details.json'), `${JSON.stringify({
      matrix: matrixResults, privacy: privacyResult, clickThrough: clickResult,
      indicating: indicatingResult, arrivedDirect: arrivedDirectResult,
    }, null, 2)}\n`, 'utf8');
    await mkdir(path.dirname(outPath), { recursive: true });
    await writeFile(outPath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify({
      outPath, passed: evidence.passed, status: evidence.status, summary: evidence.summary,
      failures: failures.map((f) => ({ id: f.id, error: f.error ?? null })),
      uncovered: uncovered.map((u) => u.id),
      redaction: { passed: redaction.passed, rawFindings: rawChecks.filter((r) => r.present) },
      cleanup: cleanupEvidence,
    }, null, 2));
    if (evidence.failures.length) process.exitCode = 1;
  } catch (error) {
    const message = sanitizeError(error);
    blockers.push({ stage: 'task6-run', message });
    const fixtureCleanupNow = fixtureMain ? [await closeFixture(fixtureMain, mainInfo, win32)] : [];
    fixtureMain = null;
    if (resourceState) {
      try {
        cleanupEvidence = await cleanupRuntime({
          electron: resourceState.electron,
          next: resourceState.next,
          fixtureServer: null,
          ports,
          electronPid: resourceState.electron?.pid ?? null,
        });
        const fixtureProcessAlive = fixtureCleanupNow.some((f) => f.aliveAfter === true);
        cleanupEvidence.fixtureCleanup = fixtureCleanupNow;
        cleanupEvidence.fixtureProcessAlive = fixtureProcessAlive;
        cleanupEvidence.electronProcessAlive = Boolean(cleanupEvidence.electronProcessAlive || fixtureProcessAlive);
        cleanupEvidence.electronRootAlive = cleanupEvidence.steps?.electronClose === 'ok' ? false : null;
      } catch { cleanupEvidence = { error: 'cleanup-failed', fixtureCleanup: fixtureCleanupNow }; }
      resourceState = null;
    }
    const failures = checks.filter((c) => c.status === 'FAIL');
    const uncovered = checks.filter((c) => c.status === 'UNCOVERED');
    const evidence = {
      schema: '7.9-task6-overlay-matrix-evidence-v1',
      task: 'v7.9 Task 6 T6-1',
      capturedAt: new Date().toISOString(),
      startedAt,
      script: 'scripts/avatar/v79-task6-overlay-matrix.mjs',
      fixtureScript: 'scripts/avatar/v79-task2-uia-fixture.ps1',
      runCommand: 'node scripts/avatar/v79-task6-overlay-matrix.mjs',
      repoHeadAtStart: currentHeadShort(),
      passed: false,
      status: blockers.some((b) => /端口已被占用/.test(b.message)) ? 'blocked-port-busy' : 'blocked',
      summary: {
        total: checks.length,
        passed: checks.filter((c) => c.status === 'PASS').length,
        failed: failures.length,
        uncovered: uncovered.length,
        blocked: 0,
      },
      matrix: checks,
      environment: {
        os: os.platform(), osRelease: os.release(), node: process.version,
        displayCount: displays.length, geometryVersion: geometry?.geometryVersion ?? null,
        repoHeadAtStart: currentHeadShort(),
        dataRootLabel: 'D:/caches/temp/wbfm-v79-task6-overlay/data',
      },
      ports: { nextDev: DEV_PORT, electronDebug: DEBUG_PORT },
      isolation: {
        dataRootLabel: 'D:/caches/temp/wbfm-v79-task6-overlay/data',
        userDataLabel: 'D:/caches/temp/wbfm-v79-task6-overlay/user-data',
        hostsOrEnvModified: false,
        aclOrDepsModified: false,
        petEndpointTokenRedacted: true,
      },
      observations: {
        matrix: matrixResults,
        privacy: privacyResult,
        clickThrough: clickResult,
        indicating: indicatingResult,
        arrivedDirect: arrivedDirectResult,
        routeCalls: routeLog,
      },
      cleanup: cleanupEvidence,
      failures,
      uncovered,
      blockers,
      findings,
      notes: ['真机流程未完整执行；详见 blockers/cleanup。未伪造任何 PASS 数据。'],
    };
    await mkdir(path.dirname(outPath), { recursive: true });
    await writeFile(outPath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
    console.error(`[v79-t6] BLOCKED: ${message}`);
    console.log(JSON.stringify({ outPath, status: evidence.status, blockers, cleanup: cleanupEvidence }, null, 2));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[v79-t6] fatal: ${sanitizeError(error)}`);
    process.exitCode = 1;
  });
}
