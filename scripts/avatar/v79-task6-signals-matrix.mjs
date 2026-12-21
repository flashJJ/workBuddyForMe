/**
 * v7.9 Task 6 T6-2 外部只读信号（WH_MOUSE_LL / 轮询探针 / 降级）真机矩阵。
 *
 * 隔离运行：独立 Next dev 42357 / Electron CDP 43157 / 数据根 D:/caches/temp/wbfm-v79-task6-signals；
 * 不改 hosts/依赖/ACL/系统环境；不操作用户应用。
 *
 * 覆盖（对应 docs/plan/archive/v7/v7.9/closure-plan.md 波次 2 T6-2）：
 * 1) 钩子只在 active approach 会话存在：会话开始安装（真实 koffi WH_MOUSE_LL 句柄）、清除/停止卸载并清理定时器；
 *    停止后真实点击无信号、无回调残留；
 * 2) 不记录坐标/内容：捕获主进程 → preload 的信号载荷仅白名单 {type,sessionKey,reason}，且主进程日志扫描无坐标/目标文本；
 * 3) 不监听键盘：静态扫描产品源码与编译主进程 bundle 唯一 SetWindowsHookExW 调用为 WH_MOUSE_LL=14，无键盘钩子/API；
 * 4) 不阻断事件：钩子活动期间真实 Win32 点击命中自有 fixture 按钮（click log +1）且滚轮真实滚动列表；
 * 5) 点击别处 → user-clicked-elsewhere；点击桌宠矩形内被命中测试忽略；遮挡（自有 topmost blocker + 真实
 *    /uia/list 遮挡命中 + 轮询探针）→ occluded；滚轮滚动目标消失/移动（真实 wheel + 真实只读 reobserve）→ scroll-gone；
 * 6) 降级：独立 Electron 进程注入 koffi 动态加载失败（仅隔离进程），真实会话标注 hook 不可用并降级只读轮询/探针，
 *    主链路（设置/清除/窗口关闭 → window-closed）仍可用；
 * 7) 250ms 节流与旧 session 忽略：独立生产控制器实例（真实 koffi 钩子 + 真实 Win32 输入 + 真实时钟 + 受控探针）
 *    验证窗口内第二 reason 被抑制、窗口后发出、同 reason 去重、session 切换旧监控停钩子且旧 key 不再发信号、
 *    停止后晚到点击零信号；主会话链路验证 preload/renderer 丢弃旧 sessionKey 与含坐标额外字段的非法载荷；
 * 8) game 外部源：无生产源，明确登记为边界、不伪造 gate 信号。
 *
 * 边界：
 * - 桌面控制通道只调用只读路由 /displays/list、/windows/list、/uia/list；桌宠命令仅 /pet/command 白名单（真实 pet Bearer）；
 * - 不调用 /windows/focus、/input/*、/app/launch、/browser/* 等写/激活路由；
 * - 真实输入（点击/滚轮）仅由 harness Win32 对自有 WPF fixture 执行，发送前以 fg + WindowFromPoint 命中守卫确认命中自有窗口；
 * - 不注入真实键盘输入（避免影响宿主/用户应用）；不监听键盘通过产品源码与编译产物扫描验证并如实标注；
 * - koffi 失败降级通过隔离 Electron 主进程只对本进程 Module._load('koffi') 注入失败实现，不改依赖/系统环境；
 * - 证据仅保留脱敏摘要（原始句柄/PID/token/本地路径不落盘）。
 *
 * 用法（运行前先 pnpm --filter @wbfm/shared build 与 pnpm --filter @wbfm/desktop build）：
 *   node scripts/avatar/v79-task6-signals-matrix.mjs
 *     [--out=docs/plan/archive/v7/v7.9/evidence/task6-signals-matrix-20261220.json]
 *     [--raw-dir=D:/caches/temp/wbfm-v79-task6-signals]
 */
/* global globalThis, document, location */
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

const DEV_PORT = 42357;
const DEBUG_PORT = 43157;
const DEFAULT_RAW_DIR = 'D:/caches/temp/wbfm-v79-task6-signals';
const DEFAULT_OUT = 'docs/plan/archive/v7/v7.9/evidence/task6-signals-matrix-20261220.json';
const FIXTURE_SCRIPT = path.join(REPO_ROOT, 'scripts', 'avatar', 'v79-task2-uia-fixture.ps1');
const MAIN_TITLE = 'WBFM V79 Task6 Signals Fixture';
const VIRTUAL_TITLE = 'WBFM V79 Task6 Signals Virtual Fixture';
const BLOCKER_TITLE = 'WBFM V79 Task6 Signals Blocker';
const MODEL_ID = 'vrm:builtin:feibi';
const SIGNAL_KEYS = ['reason', 'sessionKey', 'type'];
const INVALIDATION_REASONS = ['occluded', 'window-closed', 'scroll-gone', 'user-clicked-elsewhere'];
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
function roundRect(rect, digits = 3) {
  if (!rect) return null;
  return {
    x: round(rect.x, digits), y: round(rect.y, digits),
    width: round(rect.width, digits), height: round(rect.height, digits),
  };
}
function readFileSafe(file) {
  try { return readFileSync(file, 'utf8'); } catch { return null; }
}
function countMatches(text, regex) {
  if (!text) return 0;
  const matches = text.match(regex);
  return matches ? matches.length : 0;
}
function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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
    koffi.struct('WBFM_T62_POINT', { x: 'int32', y: 'int32' });
    const WindowFromPoint = user32.func('uintptr_t __stdcall WindowFromPoint(WBFM_T62_POINT pt)');
    const GetAncestor = user32.func('uintptr_t __stdcall GetAncestor(uintptr_t h, uint32_t flags)');
    const SetCursorPos = user32.func('bool __stdcall SetCursorPos(int x, int y)');
    const GetCursorPos = user32.func('bool __stdcall GetCursorPos(_Out_ WBFM_T62_POINT* pt)');
    const mouse_event = user32.func('void __stdcall mouse_event(uint32_t flags, int32_t dx, int32_t dy, uint32_t data, uintptr_t extra)');
    const num = (value) => Number(value ?? 0);
    return {
      HWND_TOPMOST: -1,
      HWND_NOTOPMOST: -2,
      HWND_TOP: 0,
      SWP_NOSIZE: 0x0001,
      SWP_NOMOVE: 0x0002,
      SWP_NOZORDER: 0x0004,
      SWP_NOACTIVATE: 0x0010,
      SWP_SHOWWINDOW: 0x0040,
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
      rootAt: (x, y) => {
        const win = num(WindowFromPoint({ x: Math.round(x), y: Math.round(y) }));
        if (!win) return 0;
        return num(GetAncestor(win, 2)) || win;
      },
      setCursorPos: (x, y) => Boolean(SetCursorPos(Math.round(x), Math.round(y))),
      getCursorPos: () => {
        const buf = Buffer.alloc(8);
        if (!GetCursorPos(buf)) return null;
        return { x: buf.readInt32LE(0), y: buf.readInt32LE(4) };
      },
      mouseDownLeft: () => mouse_event(0x0002, 0, 0, 0, 0),
      mouseUpLeft: () => mouse_event(0x0004, 0, 0, 0, 0),
      mouseWheel: (delta = -120) => mouse_event(0x0800, 0, 0, delta >>> 0, 0),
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
      await sleep(240);
      if (win32.fg() === hwnd) return { ok: true, method: 'SetForegroundWindow', fgDigest: digestHandle(win32.fg()), changedFromOther: before !== hwnd };
      try { win32.bringToTop(hwnd); win32.setForeground(hwnd); await sleep(240); } catch { /* ignore */ }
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
          await sleep(360);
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
    generation: ev.generation ?? null,
    snapshot: {
      phase: s.phase ?? null, epoch: s.epoch ?? null, sessionId: s.sessionId ?? null,
      stopReason: s.stopReason ?? null, movementId: s.movementId ?? null,
      target: s.target ? {
        targetId: s.target.targetId ?? null,
        observationGeneration: s.target.observationGeneration ?? null,
        kind: s.target.kind ?? null,
        verificationState: s.target.verificationState ?? null,
        actionable: s.target.actionable ?? null,
        targetRect: s.target.targetRect ?? null,
      } : null,
      plan: s.plan ? { status: s.plan.status ?? null, reason: s.plan.reason ?? null } : null,
      indication: s.indication ? {
        targetId: s.indication.targetId, observationGeneration: s.indication.observationGeneration,
        epoch: s.indication.epoch, sessionId: s.indication.sessionId,
      } : null,
    },
    decision: ev.decision ? {
      outcome: ev.decision.outcome ?? null, accepted: ev.decision.accepted ?? null,
      phase: ev.decision.phase ?? null, reason: ev.decision.reason ?? null,
    } : null,
  };
}

function summarizeStats(statsNow) {
  if (!statsNow) return null;
  const s = statsNow.stats ?? {};
  return {
    productCount: s.productCount ?? null,
    setupCount: s.setupCount ?? null,
    setPositionCount: s.setPositionCount ?? null,
    outsideArbiter: s.outsideArbiter ?? null,
    sizeKeys: s.sizeKeys ?? null,
    sources: s.sources ?? null,
    overlayCount: s.overlayCount ?? null,
    overlaySetPositionCount: s.overlaySetPositionCount ?? null,
    rawStats: s.rawStats ?? null,
    writesCount: Array.isArray(statsNow.writes) ? statsNow.writes.length : null,
    overlayWritesCount: Array.isArray(statsNow.overlayWrites) ? statsNow.overlayWrites.length : null,
  };
}

function sanitizeSignalEntries(entries) {
  return (entries ?? []).map((entry) => {
    const payload = entry?.payload && typeof entry.payload === 'object' ? entry.payload : {};
    const keys = Array.isArray(entry?.keys) ? entry.keys : [];
    const whitelist = keys.length === SIGNAL_KEYS.length &&
      SIGNAL_KEYS.every((key) => keys.includes(key)) &&
      typeof payload.type === 'string' && typeof payload.reason === 'string' && typeof payload.sessionKey === 'string' &&
      INVALIDATION_REASONS.includes(payload.reason);
    const nonString = keys.filter((key) => typeof payload[key] !== 'string');
    return {
      at: entry?.at ?? null,
      keys,
      whitelist,
      nonStringKeys: nonString,
      type: whitelist ? payload.type : null,
      reason: whitelist ? payload.reason : null,
      sessionKey: whitelist ? payload.sessionKey : null,
    };
  });
}

function scanMouseHookStatic() {
  const hookSourcePath = 'apps/desktop/src/main/pet/approach/external-signals/external-signals-hook.ts';
  const distPath = 'apps/desktop/dist/index.js';
  const src = readFileSafe(path.join(REPO_ROOT, hookSourcePath));
  const dist = readFileSafe(path.join(REPO_ROOT, distPath));
  const source = {
    readable: Boolean(src),
    whMouseLl14: countMatches(src, /\bWH_MOUSE_LL\s*=\s*14\b/g),
    setWindowsHookExCount: countMatches(src, /SetWindowsHookExW/g),
    callNextHookExCount: countMatches(src, /CallNextHookEx/g),
    keyboardApiMatches: countMatches(src, /\b(?:WH_KEYBOARD(?:_LL)?|WM_KEY(?:DOWN|UP)|keybd_event|GetAsyncKeyState)\b/g),
    clickMessagesPresent: ['WM_LBUTTONDOWN', 'WM_RBUTTONDOWN', 'WM_MBUTTONDOWN', 'WM_XBUTTONDOWN']
      .every((token) => src.includes(token)),
    wheelMessagesPresent: ['WM_MOUSEWHEEL', 'WM_MOUSEHWHEEL'].every((token) => src.includes(token)),
  };
  const bundle = {
    readable: Boolean(dist),
    setWindowsHookExCount: countMatches(dist, /SetWindowsHookExW\s*\(/g),
    whMouseLl14: countMatches(dist, /var WH_MOUSE_LL = 14;/g),
    keyboardConstCount: countMatches(dist, /\bWH_KEYBOARD(?:_LL)?\b/g),
    lowLevelMouseProcPresent: dist.includes('LowLevelMouseProc'),
  };
  const passed = source.readable && bundle.readable &&
    source.whMouseLl14 === 1 && source.setWindowsHookExCount === 1 && source.callNextHookExCount >= 1 &&
    source.keyboardApiMatches === 0 && source.clickMessagesPresent && source.wheelMessagesPresent &&
    bundle.setWindowsHookExCount === 1 && bundle.whMouseLl14 === 1 && bundle.keyboardConstCount === 0 &&
    bundle.lowLevelMouseProcPresent;
  return { passed, hookSourcePath, distPath, source, bundle };
}

function scanGameExternalBoundary() {
  const sharedPath = 'packages/shared/src/pet/approach/external-signal.ts';
  const desktopDir = 'apps/desktop/src/main/pet/approach/external-signals';
  const petStagePath = 'apps/web/src/features/pet/pet-stage.tsx';
  const shared = readFileSafe(path.join(REPO_ROOT, sharedPath)) ?? '';
  const desktopFiles = ['external-signals.ts', 'external-signals-monitor.ts', 'external-signals-hook.ts'];
  const desktopText = desktopFiles.map((name) => readFileSafe(path.join(REPO_ROOT, desktopDir, name)) ?? '').join('\n');
  const petStage = readFileSafe(path.join(REPO_ROOT, petStagePath)) ?? '';
  const desktopGateProducer = /type:\s*['"]gate['"]|key:\s*['"]game['"]|reason:\s*['"]game['"]/.test(desktopText);
  const webGameProducer = /game:\s*\{/.test(petStage) || /source\s*===\s*['"]game['"]/.test(petStage);
  return {
    sharedPath,
    petStagePath,
    sharedOnlyInvalidation: /type:\s*'invalidation'/.test(shared) && !/type:\s*'gate'/.test(shared),
    desktopGateProducer,
    webStageMapsMeeting: /deriveExternalGateSignalsFromReadonlyState\(\{/.test(petStage) && /meeting:\s*\{/.test(petStage),
    webGameProducer,
    productionGameSourcePresent: desktopGateProducer || webGameProducer,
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
  const degradedUserDataDir = path.join(rawDir, 'user-data-degraded');
  const outPath = path.resolve(options.out);
  mkdirSync(rawDir, { recursive: true });
  const ports = [DEV_PORT, DEBUG_PORT];
  const startedAt = new Date().toISOString();
  const checks = [];
  const routeLog = [];
  const findings = [];
  const notes = [];
  const rawSensitive = [];
  const inputPoints = [];
  const foregroundRecords = [];
  const inputCounts = { clicks: 0, wheelNotches: 0 };
  const rawTiming = {};
  const observations = {};

  let fixtureMain = null;
  let mainInfo = null;
  let mainReady = null;
  let clickLogPath = null;
  let fixtureBlocker = null;
  let blockerInfo = null;
  let fixtureVirtual = null;
  let virtualInfo = null;
  let fixturePid = null;
  let discovery = null;
  let petToken = null;
  let win32 = null;
  let fgHelper = null;
  let app = null;
  let resourceState = null;
  let nextResource = null;
  let electronState2 = null;
  let geometry = null;
  let displays = [];
  let primaryDisplay = null;
  let primaryElementRaw = null;
  let primaryDipRect = null;
  let petInitial = null;
  let petHwndRaw = null;
  let captureInstallInfo = null;
  let probeSpyInstallInfo = null;
  let phaseACleanup = null;
  let phaseBCleanup = null;
  let cleanupEvidence = null;
  let fixtureMainExit = null;
  let koffiPatchInfo = null;
  let signalPayloadSummary = null;
  let finalStats = null;
  let electronEnvForEvidence = null;
  const logPaths = [];

  const record = (id, status, details, error = null) => {
    const entry = { id, status, details: details ?? null, ...(error ? { error } : {}) };
    checks.push(entry);
    console.log(`[v79-t6-t2] ${id}: ${status}${error ? ` err=${error}` : ''}`);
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
    routeLog.push({ at: new Date().toISOString(), route, kind, phase: resourceState?.phase ?? (electronState2 ? 'degraded' : 'setup') });
    return channelPost(discovery, route, body);
  };
  const callPet = async (route, body = {}, timeoutMs = 15_000) => {
    const kind = route === '/pet/status' ? 'pet-readonly' : 'pet-command';
    routeLog.push({
      at: new Date().toISOString(), route, kind,
      action: typeof body?.action === 'string' ? body.action : null,
      phase: resourceState?.phase ?? (electronState2 ? 'degraded' : 'setup'),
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
  const petIsOpen = () => app.evaluate(() => {
    const pm = globalThis.__wbfmPetManager;
    if (!pm) return null;
    try { return pm.isOpen?.() ?? null; } catch { return null; }
  });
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
  const dipToScreenPoint = (point) => app.evaluate(({ screen }, p) => {
    try { return screen.dipToScreenPoint(p); } catch { return null; }
  }, point);
  const screenToDipPoint = (point) => app.evaluate(({ screen }, p) => {
    try { return screen.screenToDipPoint(p); } catch { return null; }
  }, point);

  const installSignalCapture = () => app.evaluate(({ BrowserWindow }) => {
    if (globalThis.__t62Capture) return { ok: true, already: true };
    const win = BrowserWindow.getAllWindows().find((w) => {
      try { return w.webContents.getURL().includes('/pet'); } catch { return false; }
    });
    if (!win) return { ok: false, reason: 'pet-window-not-found' };
    const wc = win.webContents;
    const orig = wc.send.bind(wc);
    const log = [];
    wc.send = function patchedSend(channel, ...args) {
      if (channel === 'pet:approach-external-signal') {
        const payload = args[0];
        log.push({
          at: Date.now(),
          keys: payload && typeof payload === 'object' ? Object.keys(payload).sort() : null,
          payload,
        });
      }
      return orig(channel, ...args);
    };
    globalThis.__t62Capture = {
      origSend: orig,
      log,
      injectRaw: (payload) => orig('pet:approach-external-signal', payload),
    };
    return { ok: true, already: false };
  });
  const archivedProductSignals = [];
  const clearSignalCapture = async () => {
    try {
      const existing = await readSignalCapture();
      if (existing?.length) archivedProductSignals.push(...sanitizeSignalEntries(existing));
    } catch { /* ignore */ }
    return app.evaluate(() => {
      if (globalThis.__t62Capture) globalThis.__t62Capture.log.length = 0;
      return true;
    });
  };
  const readSignalCapture = () => app.evaluate(() => {
    const cap = globalThis.__t62Capture;
    if (!cap) return null;
    return cap.log.map((entry) => ({ at: entry.at, keys: entry.keys, payload: entry.payload ?? null }));
  });
  const injectRawSignal = (payload) => app.evaluate((_electron, p) => {
    const cap = globalThis.__t62Capture;
    if (!cap || typeof cap.injectRaw !== 'function') return false;
    cap.injectRaw(p.payload);
    return true;
  }, { payload });

  const installProbeSpy = () => app.evaluate(() => {
    const c = globalThis.__wbfmPetManager?.approachExternalSignals;
    if (!c) return { ok: false, reason: 'controller-missing' };
    if (globalThis.__t62ProbeSpy) return { ok: true, already: true, wrapped: globalThis.__t62ProbeSpy.wrapped };
    const orig = c.reobserve;
    const spy = { calls: [], wrapped: false };
    if (typeof orig === 'function') {
      c.reobserve = async (request) => {
        spy.calls.push({ at: Date.now(), phase: request?.phase ?? null, sessionId: request?.sessionId ?? null });
        return orig(request);
      };
      spy.wrapped = true;
    }
    globalThis.__t62ProbeSpy = spy;
    return { ok: true, already: false, wrapped: spy.wrapped, hadReobserve: typeof orig === 'function' };
  });
  const clearProbeSpy = () => app.evaluate(() => {
    if (globalThis.__t62ProbeSpy) globalThis.__t62ProbeSpy.calls.length = 0;
    return true;
  });
  const readProbeSpy = () => app.evaluate(() => {
    const spy = globalThis.__t62ProbeSpy;
    if (!spy) return null;
    return {
      wrapped: spy.wrapped,
      calls: spy.calls.map((call) => ({ at: call.at, phase: call.phase, sessionId: call.sessionId })),
    };
  });

  const inspectExternalController = () => app.evaluate(() => {
    const c = globalThis.__wbfmPetManager?.approachExternalSignals;
    if (!c) return null;
    const binding = c.binding ?? null;
    const monitor = binding?.monitor ?? null;
    let loggedCodes = null;
    try { loggedCodes = c.logged ? [...c.logged] : null; } catch { loggedCodes = null; }
    return {
      active: typeof c.isActive === 'function' ? c.isActive() === true : null,
      currentSessionKey: typeof c.currentSessionKey === 'function' ? c.currentSessionKey() : null,
      hasBinding: Boolean(binding),
      monitor: monitor ? {
        active: monitor.active === true,
        hookPresent: Boolean(monitor.hook),
        pollTimerPresent: monitor.pollTimer !== null && monitor.pollTimer !== undefined,
      } : null,
      loggedCodes,
      reobserveWrapped: Boolean(globalThis.__t62ProbeSpy?.wrapped),
    };
  });
  const stashActiveMonitor = () => app.evaluate(() => {
    const c = globalThis.__wbfmPetManager?.approachExternalSignals;
    const monitor = c?.binding?.monitor;
    if (!monitor) return { ok: false, reason: 'no-active-monitor' };
    const stash = { stopCalls: 0, hadHook: Boolean(monitor.hook), hookStopWrapped: false };
    if (monitor.hook && typeof monitor.hook.stop === 'function') {
      const orig = monitor.hook.stop.bind(monitor.hook);
      monitor.hook.stop = () => { stash.stopCalls += 1; orig(); };
      stash.hookStopWrapped = true;
    }
    globalThis.__t62Stash = { monitor, stash };
    return { ok: true, hadHook: stash.hadHook, hookStopWrapped: stash.hookStopWrapped };
  });
  const readStash = () => app.evaluate(() => {
    const stashRoot = globalThis.__t62Stash;
    if (!stashRoot) return null;
    const monitor = stashRoot.monitor;
    return {
      stopCalls: stashRoot.stash.stopCalls,
      hadHook: stashRoot.stash.hadHook,
      hookStopWrapped: stashRoot.stash.hookStopWrapped,
      monitor: {
        active: monitor.active === true,
        hookNull: monitor.hook === null,
        pollTimerNull: monitor.pollTimer === null,
        pollInFlight: monitor.pollInFlight === true,
        wheelInFlight: monitor.wheelInFlight === true,
        candidateReason: monitor.candidateReason ?? null,
        candidateCount: typeof monitor.candidateCount === 'number' ? monitor.candidateCount : null,
      },
    };
  });
  const resetStash = () => app.evaluate(() => {
    delete globalThis.__t62Stash;
    return true;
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
      await sleep(60);
    }
  };
  const waitStopped = async (minGeneration, expectedReason, timeoutMs, label) => {
    const deadline = Date.now() + timeoutMs;
    let last = null;
    for (;;) {
      last = await mainEvent().catch(() => null);
      const snap = last?.snapshot;
      if (snap?.phase === 'stopped' && snap?.sessionId === null && (last?.generation ?? 0) > minGeneration) {
        const stopReason = snap?.stopReason ?? null;
        return { matched: !expectedReason || stopReason === expectedReason, stopReason, event: last, timedOut: false, label };
      }
      if (Date.now() > deadline) {
        return {
          matched: false, timedOut: true, label,
          stopReason: snap?.stopReason ?? null, phase: snap?.phase ?? null,
          event: last,
        };
      }
      await sleep(65);
    }
  };
  const safeClearApproach = async () => {
    try { await callPet('/pet/command', { action: 'approach', target: { action: 'clear' } }); } catch { /* ignore */ }
    await sleep(260);
    try { await resetStash(); } catch { /* ignore */ }
  };
  const waitPetPage = async (appInstance, timeoutMs = 45_000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      for (const page of appInstance.windows()) {
        if (page.isClosed()) continue;
        try {
          if (!page.url().includes('/pet')) continue;
          const info = await page.evaluate(() => ({
            urlPath: location.pathname,
            petFlag: document.documentElement.dataset.pet === '1',
            hasStageRoot: Boolean(document.querySelector('[data-presence]')),
          }));
          if (info.hasStageRoot) return { page, info };
        } catch { /* navigating */ }
      }
      await sleep(280);
    }
    return null;
  };

  const classifyForeground = (raw) => {
    if (raw === null || raw === undefined) return 'unknown';
    if (mainInfo && raw === mainInfo.hwnd) return 'fixture-main';
    if (virtualInfo && raw === virtualInfo.hwnd) return 'fixture-virtual';
    if (blockerInfo && raw === blockerInfo.hwnd) return 'blocker';
    if (petHwndRaw !== null && raw === petHwndRaw) return 'pet';
    return 'other';
  };
  const makeFgRecord = (context, beforeRaw, afterRaw, extra = {}) => ({
    context,
    beforeKind: classifyForeground(beforeRaw),
    afterKind: classifyForeground(afterRaw),
    beforeDigest: digestHandle(beforeRaw),
    afterDigest: digestHandle(afterRaw),
    unchanged: beforeRaw === afterRaw,
    ...extra,
  });

  const ensureForegroundAndOwn = async (hwnd, point = null) => {
    if (!win32 || !fgHelper) return { ok: false, reason: 'win32-unavailable' };
    const initialFg = win32.fg();
    if (initialFg === hwnd) {
      if (!point) return { ok: true, method: 'already-foreground', attempts: 0, fgDigest: digestHandle(initialFg) };
      const root0 = win32.rootAt(point.x, point.y);
      if (root0 === hwnd) {
        return {
          ok: true, method: 'already-foreground-and-owned', attempts: 0,
          fgDigest: digestHandle(initialFg), pointRootDigest: digestHandle(root0),
        };
      }
    }
    let last = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const activation = await fgHelper.activateOwn(hwnd);
      await sleep(140);
      const fgNow = win32.fg();
      if (fgNow === hwnd) {
        if (!point) return { ok: true, method: activation.method, attempts: attempt, activation, fgDigest: digestHandle(fgNow) };
        const root = win32.rootAt(point.x, point.y);
        if (root === hwnd) {
          return {
            ok: true, method: activation.method, attempts: attempt, activation,
            fgDigest: digestHandle(fgNow), pointRootDigest: digestHandle(root),
          };
        }
        last = {
          ok: false, reason: 'point-not-owned', attempts: attempt, activation,
          fgDigest: digestHandle(fgNow), pointRootDigest: digestHandle(root),
        };
      } else {
        last = { ok: false, reason: 'foreground-not-owned', attempts: attempt, activation, fgDigest: digestHandle(fgNow) };
      }
      await sleep(120);
    }
    return last ?? { ok: false, reason: 'foreground-not-owned' };
  };

  const guardedRealClick = async ({ hwnd, point, restoreCursor = true, label = null }) => {
    if (!win32 || !fgHelper) return { sent: false, guard: { ok: false, reason: 'win32-unavailable' } };
    const guard = await ensureForegroundAndOwn(hwnd, point);
    if (!guard.ok) return { sent: false, guard, label };
    const prev = restoreCursor ? win32.getCursorPos() : null;
    win32.setCursorPos(point.x, point.y);
    await sleep(45);
    const fgNow = win32.fg();
    const rootNow = win32.rootAt(point.x, point.y);
    if (fgNow !== hwnd || rootNow !== hwnd) {
      if (prev) win32.setCursorPos(prev.x, prev.y);
      return {
        sent: false, label,
        guard: {
          ...guard, ok: false, reason: 'pre-input-guard-failed',
          fgDigest: digestHandle(fgNow), pointRootDigest: digestHandle(rootNow),
        },
      };
    }
    const at = Date.now();
    win32.mouseDownLeft();
    await sleep(22);
    win32.mouseUpLeft();
    await sleep(restoreCursor ? 70 : 16);
    if (prev) win32.setCursorPos(prev.x, prev.y);
    inputCounts.clicks += 1;
    return { sent: true, at, guard, cursorRestored: Boolean(prev), label };
  };

  const guardedRealWheel = async ({ hwnd, point, delta = -120, notches = 1, restoreCursor = true, label = null }) => {
    if (!win32) return { sent: false, reason: 'win32-unavailable', label };
    const prev = win32.getCursorPos();
    win32.setCursorPos(point.x, point.y);
    await sleep(40);
    const fgNow = win32.fg();
    const rootNow = win32.rootAt(point.x, point.y);
    if (fgNow !== hwnd || rootNow !== hwnd) {
      if (prev) win32.setCursorPos(prev.x, prev.y);
      return {
        sent: false, label, reason: 'pre-input-guard-failed',
        fgDigest: digestHandle(fgNow), pointRootDigest: digestHandle(rootNow),
      };
    }
    const at = Date.now();
    for (let i = 0; i < notches; i += 1) {
      win32.mouseWheel(delta);
      await sleep(30);
    }
    if (restoreCursor && prev) win32.setCursorPos(prev.x, prev.y);
    inputCounts.wheelNotches += notches;
    return { sent: true, at, fgDigest: digestHandle(fgNow), pointRootDigest: digestHandle(rootNow), label };
  };

  const recordInputPoint = (point, label) => {
    if (!point) return;
    const key = `${Math.round(point.x)},${Math.round(point.y)}`;
    if (!inputPoints.some((p) => p.key === key)) {
      inputPoints.push({ key, x: Math.round(point.x), y: Math.round(point.y), label });
    }
  };

  const refreshGeometry = async () => {
    const res = await callChannel('/displays/list', {});
    geometry = res.json ?? {};
    displays = Array.isArray(geometry.displays) ? geometry.displays : [];
    const nextPrimary = displays.find((d) => d.isPrimary) ?? displays[0] ?? null;
    if (nextPrimary) primaryDisplay = nextPrimary;
    return { res, geometry, displays, primaryDisplay };
  };
  const dipRectToDip = (spatialRect, display) => ({
    x: round(display.boundsDip.x + (spatialRect.x - display.boundsPhysical.x) / display.scaleFactor, 3),
    y: round(display.boundsDip.y + (spatialRect.y - display.boundsPhysical.y) / display.scaleFactor, 3),
    width: round(spatialRect.width / display.scaleFactor, 3),
    height: round(spatialRect.height / display.scaleFactor, 3),
  });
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
  const makeTarget = ({
    targetId, rect, display, observedAt, expiresAt, kind = 'button',
    observationGeneration = 1, actionable = true, verificationState = 'verified', confidence = 0.8,
    providerIdentity,
  }) => ({
    targetId,
    observationGeneration,
    providerIdentity: providerIdentity ?? {
      provider: 'uia',
      windowHandle: String(mainInfo?.handle ?? '1'),
      processId: fixturePid ?? 1,
      uiaPath: 'RuntimeId:v79-t62-synthetic',
    },
    kind,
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
  const targetFromElement = (el, display, targetId, kind = 'button') => {
    const dipRect = dipRectToDip(el.spatialRect, display);
    const now = Date.now();
    const target = makeTarget({
      targetId, rect: dipRect, display, observedAt: now, expiresAt: now + 60_000,
      kind, providerIdentity: realProviderIdentity(el),
    });
    const centerPhysical = {
      x: Math.round(el.spatialRect.x + el.spatialRect.width / 2),
      y: Math.round(el.spatialRect.y + el.spatialRect.height / 2),
    };
    return { target, dipRect, centerPhysical };
  };
  const placePetBottomLeft = async (display) => {
    const bounds = await petBoundsNow();
    if (!bounds) return { placed: false, matched: false };
    const petW = bounds.width;
    const petH = bounds.height;
    const requested = {
      x: Math.round(display.boundsDip.x + 48),
      y: Math.round(display.boundsDip.y + display.boundsDip.height - petH - 72),
      width: petW, height: petH,
    };
    const placed = await setupPetBounds(requested);
    let actual = null;
    let ctx = null;
    for (let i = 0; i < 15; i += 1) {
      await sleep(160);
      actual = await petBoundsNow();
      ctx = await petSpatialContext();
      if (ctx?.displayId === display.displayId) break;
    }
    return {
      placed, requested, actual,
      ctx: ctx ? {
        windowGeneration: ctx.windowGeneration, displayId: ctx.displayId,
        scaleFactor: ctx.scaleFactor, geometryVersion: ctx.geometryVersion,
      } : null,
      matched: Boolean(ctx?.displayId === display.displayId),
    };
  };
  const placePetCoveringTarget = async (display, targetDip) => {
    const bounds = await petBoundsNow();
    if (!bounds) return { placed: false, matched: false };
    const w = bounds.width;
    const h = bounds.height;
    const cx = targetDip.x + targetDip.width / 2;
    const cy = targetDip.y + targetDip.height / 2;
    const minX = Math.round(display.boundsDip.x + 8);
    const maxX = Math.round(display.boundsDip.x + display.boundsDip.width - w - 8);
    const minY = Math.round(display.boundsDip.y + 8);
    const maxY = Math.round(display.boundsDip.y + display.boundsDip.height - h - 8);
    const requested = {
      x: Math.min(maxX, Math.max(minX, Math.round(cx - w / 2))),
      y: Math.min(maxY, Math.max(minY, Math.round(cy - h / 2))),
      width: w, height: h,
    };
    const placed = await setupPetBounds(requested);
    let actual = null;
    let ctx = null;
    for (let i = 0; i < 15; i += 1) {
      await sleep(160);
      actual = await petBoundsNow();
      ctx = await petSpatialContext();
      if (ctx?.displayId === display.displayId) break;
    }
    const coversTarget = Boolean(actual && cx >= actual.x && cx <= actual.x + actual.width &&
      cy >= actual.y && cy <= actual.y + actual.height);
    return {
      placed, requested, actual, coversTarget, matched: Boolean(ctx?.displayId === display.displayId),
      ctxDisplayId: ctx?.displayId ?? null,
    };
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

    const next = await startNextDev({ port: DEV_PORT, dataRoot, rawDir, label: 'v79-t6-t2' });
    nextResource = next;
    resourceState = { next, electron: null, phase: 'phaseA' };
    const devUrl = `http://127.0.0.1:${DEV_PORT}`;
    const electron = await launchElectronTask7({
      dataRoot, userDataDir, rawDir, devUrl, debugPort: DEBUG_PORT, electronExe: tempElectronExe, label: 'v79-t6-t2-electron',
    });
    resourceState.electron = electron;
    logPaths.push(electron.logPath);
    if (electron.pid) rawSensitive.push({ label: 'electron1-pid', value: String(electron.pid), numeric: true });
    app = electron.app;
    await app.evaluate(task7MainPatch, Date.now());
    await setCapture({ captureWrites: true, captureStacks: true });
    discovery = await waitForDiscovery(dataRoot, 90_000);
    win32 = await loadWin32();
    fgHelper = makeForegroundHelper(win32);
    try {
      electronEnvForEvidence = await app.evaluate(({ app: electronApp }) => ({
        version: electronApp.getVersion(), isPackaged: electronApp.isPackaged, locale: electronApp.getLocale(),
      }));
    } catch { /* ignore */ }

    const setupDisplays = await callChannel('/displays/list', {});
    geometry = setupDisplays.json ?? {};
    displays = Array.isArray(geometry.displays) ? geometry.displays : [];
    primaryDisplay = displays.find((d) => d.isPrimary) ?? displays[0] ?? null;
    if (!primaryDisplay) throw new Error('缺少显示器几何信息');
    if (!win32) throw new Error('koffi/Win32 不可用，无法安排自有 fixture 位置、点击与命中测点');

    // 启动固定 WPF UIA fixture（自有临时进程），放置到主屏右上安全区。
    const fixtureX = Math.round(primaryDisplay.boundsPhysical.x + primaryDisplay.boundsPhysical.width * 0.55);
    const fixtureY = Math.round(primaryDisplay.boundsPhysical.y + primaryDisplay.boundsPhysical.height * 0.06);
    mainReady = path.join(rawDir, 'fixture-main.ready');
    clickLogPath = `${mainReady}.clicks`;
    fixtureMain = launchFixture({ mode: 'main', title: MAIN_TITLE, x: fixtureX, y: fixtureY, readyFile: mainReady, rawDir, label: 'fixture-main' });
    mainInfo = await waitFixtureReady(fixtureMain);
    fixturePid = mainInfo.pid;
    rawSensitive.push({ label: 'fixture-main-hwnd', value: String(mainInfo.handle), numeric: true });
    rawSensitive.push({ label: 'fixture-main-pid', value: String(fixturePid), numeric: true });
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
        await sleep(350);
      }
      if (!found) throw new Error('fixture 主窗口未出现在 /windows/list');
    }

    // ── 1) 固定 WPF UIA fixture 真实只读观察 ────────────────────────────────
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
        occlusion: primaryElement.occlusion ?? null,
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
          httpStatus: uiaRes.status,
          ok: uiaRes.status === 200 && typeof json.windowTitle === 'string' && Array.isArray(json.elements),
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
      observations.fixtureMain = { uia: details.uia, window: details.window };
      return { status: pass ? 'PASS' : 'FAIL', details };
    });
    if (!primaryElementRaw || !rectValid(primaryDipRect)) throw new Error('未取得 fixture Primary Action 真实 UIA 元素，后续真机矩阵无法执行');

    // ── 2) 打开隔离桌宠窗（真实 /pet/command action=open） ──────────────────
    await step('pet-window-open-isolated', async () => {
      const statusBefore = await callPet('/pet/status', {});
      const openRes = await callPet('/pet/command', { action: 'open', modelId: MODEL_ID });
      const found = await waitPetPage(app, 45_000);
      if (!found) throw new Error(`等待 /pet 桌宠页面就绪超时（open=${JSON.stringify(openRes)}）`);
      await sleep(600);
      const bounds = await petBoundsNow();
      const ctx = await petSpatialContext();
      const isOpen = await petIsOpen();
      if (!bounds || !ctx || !ctx.windowGeneration) throw new Error(`桌宠窗上下文缺失 bounds=${JSON.stringify(bounds)} ctx=${JSON.stringify(ctx)}`);
      const rawPet = await petRawHandle().catch(() => null);
      if (rawPet) {
        petHwndRaw = rawPet;
        rawSensitive.push({ label: 'pet-hwnd', value: String(rawPet), numeric: true });
      }
      petInitial = { bounds, ctx, pageInfo: found.info };
      captureInstallInfo = await installSignalCapture();
      await sleep(250);
      probeSpyInstallInfo = await installProbeSpy();
      const controllerInit = await inspectExternalController();
      const ok = openRes.status === 200 && openRes.json?.ok === true && openRes.json?.open === true &&
        isOpen === true && bounds.width > 0 && bounds.height > 0 && ctx.windowGeneration >= 1 &&
        captureInstallInfo?.ok === true && probeSpyInstallInfo?.ok === true && probeSpyInstallInfo?.wrapped === true;
      return {
        status: ok ? 'PASS' : 'FAIL',
        details: {
          petStatusBeforeOpen: { status: statusBefore.status, ok: statusBefore.json?.ok ?? false, open: statusBefore.json?.open ?? null },
          openCommand: { status: openRes.status, ok: openRes.json?.ok ?? false, open: openRes.json?.open ?? null, modelId: openRes.json?.modelId ?? null },
          petPage: found.info,
          windowGeneration: ctx.windowGeneration,
          geometryVersion: ctx.geometryVersion,
          displayId: ctx.displayId,
          scaleFactor: ctx.scaleFactor,
          petBounds: bounds,
          captureInstallInfo,
          probeSpyInstallInfo,
          controllerInit,
        },
      };
    });
    if (!petInitial) throw new Error('桌宠窗未成功打开，后续真机矩阵无法执行');
    observations.petWindow = {
      windowGeneration: petInitial.ctx.windowGeneration,
      geometryVersion: petInitial.ctx.geometryVersion,
      displayId: petInitial.ctx.displayId,
      scaleFactor: petInitial.ctx.scaleFactor,
      bounds: petInitial.bounds,
      petPage: petInitial.pageInfo,
    };

    // ── 3) 钩子仅鼠标/滚轮且无键盘钩子（源码 + 编译主进程 bundle 静态扫描） ──
    await step('external-signal-mouse-only-no-keyboard-scan', async () => {
      const scan = scanMouseHookStatic();
      return {
        status: scan.passed ? 'PASS' : 'FAIL',
        details: {
          ...scan,
          runtimeNote: '为不影响宿主/用户应用，未向系统注入真实键盘输入；不监听键盘由产品源码与编译主进程 bundle 扫描（唯一 SetWindowsHookExW 调用为 WH_MOUSE_LL=14，无 WH_KEYBOARD*/键盘 API）及回调只区分 click/wheel 验证。',
        },
      };
    });

    // ── 4) 钩子会话生命周期：active 安装 / 停止卸载 / 无残留 ───────────────
    await step('external-signal-hook-session-lifecycle', async () => {
      const placement = await placePetBottomLeft(primaryDisplay);
      if (!placement.matched) throw new Error('无法将桌宠放置到主屏左下');
      await resetStash();
      await clearSignalCapture();
      await clearProbeSpy();
      const beforeInspect = await inspectExternalController();
      const beforeEvent = await mainEvent();
      const clickLogBefore = readClickLogCount(clickLogPath);
      // 点击别处坐标（fixture 按钮中心，物理像素）
      const clickPoint = {
        x: Math.round(primaryElementRaw.rect.x + primaryElementRaw.rect.width / 2),
        y: Math.round(primaryElementRaw.rect.y + primaryElementRaw.rect.height / 2),
      };
      recordInputPoint(clickPoint, 'lifecycle-click');
      const now = Date.now();
      const target = makeTarget({
        targetId: 'v79-t6-signals-lifecycle', rect: primaryDipRect, display: primaryDisplay,
        observedAt: now, expiresAt: now + 60_000,
        providerIdentity: realProviderIdentity(primaryElementRaw),
      });
      const res = await callPet('/pet/command', { action: 'approach', target: { action: 'set', target, roamingAllowed: false } });
      const looking = await waitEvent((e) =>
        e.snapshot?.phase === 'looking' && e.snapshot?.target?.targetId === target.targetId, 5_000, 'lifecycle-looking');
      const activeInspect = await inspectExternalController();
      const stash = await stashActiveMonitor();
      const eventSessionKey = `${looking.snapshot?.sessionId ?? ''}:${looking.snapshot?.epoch ?? ''}`;
      const clearRes = await callPet('/pet/command', { action: 'approach', target: { action: 'clear' } });
      const stopped = await waitStopped(looking.generation ?? 0, 'cleared', 4_000, 'lifecycle-clear');
      await sleep(180);
      const afterInspect = await inspectExternalController();
      const stashRead = await readStash();
      // 停止后真实点击仍应送达 fixture（不残留钩子回调/不阻断），但不得有新信号
      const idleClick = await guardedRealClick({ hwnd: mainInfo.hwnd, point: clickPoint, restoreCursor: true, label: 'post-stop-idle-click' });
      await sleep(380);
      const idleSignals = sanitizeSignalEntries(await readSignalCapture());
      const idleEvent = await mainEvent();
      const clickLogAfter = readClickLogCount(clickLogPath);
      const fgIdle = makeFgRecord('lifecycle-idle-click', win32.fg(), win32.fg());
      foregroundRecords.push(fgIdle);
      const checks = {
        initialInactive: beforeInspect?.active === false && beforeInspect?.hasBinding === false && beforeInspect?.monitor === null,
        commandOk: res.status === 200 && res.json?.ok === true,
        activeAfterSet: activeInspect?.active === true && activeInspect?.hasBinding === true,
        sessionKeyMatchesEvent: activeInspect?.currentSessionKey === eventSessionKey,
        hookInstalledReal: activeInspect?.monitor?.hookPresent === true && stash?.hadHook === true,
        monitorActiveAndPollScheduled: activeInspect?.monitor?.active === true && activeInspect?.monitor?.pollTimerPresent === true,
        hookStopWrapped: stash?.hookStopWrapped === true,
        clearCommandOk: clearRes.status === 200 && clearRes.json?.ok === true,
        stoppedByClear: stopped.matched && stopped.stopReason === 'cleared',
        inactiveAfterStop: afterInspect?.active === false && afterInspect?.hasBinding === false && afterInspect?.currentSessionKey === null,
        hookStopCalledOnce: stashRead?.stopCalls === 1,
        monitorCleaned: stashRead?.monitor?.active === false && stashRead?.monitor?.hookNull === true &&
          stashRead?.monitor?.pollTimerNull === true && stashRead?.monitor?.pollInFlight === false &&
          stashRead?.monitor?.wheelInFlight === false && stashRead?.monitor?.candidateReason === null &&
          stashRead?.monitor?.candidateCount === 0,
        idleClickDelivered: idleClick?.sent === true && clickLogAfter === clickLogBefore + 1,
        noSignalAfterStop: idleSignals?.length === 0 && idleEvent?.snapshot?.phase === 'stopped',
        noHookErrorsLogged: Array.isArray(activeInspect?.loggedCodes) && activeInspect.loggedCodes.length === 0,
        beforeEventWasIdle: beforeEvent === null || beforeEvent?.snapshot?.phase === 'stopped',
      };
      return {
        status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL',
        details: {
          placement, checks,
          beforeInspect, activeInspect, afterInspect, stash, stashRead,
          eventSessionKey,
          lookingEvent: summarizeEvent(looking),
          stoppedEvent: summarizeEvent(stopped.event),
          idleClick: { sent: idleClick?.sent === true, guard: idleClick?.guard ?? null, clickLogBefore, clickLogAfter },
          idleSignals, idleEventPhase: idleEvent?.snapshot?.phase ?? null,
          coords: { targetRect: roundRect(primaryDipRect), clickPoint },
        },
      };
    });

    // ── 5) 真实点击别处：钩子即时失效 user-clicked-elsewhere + 非阻断 ────────
    await step('external-signal-click-elsewhere-real-input', async () => {
      if (!win32 || !fgHelper) return { status: 'UNCOVERED', details: { reason: 'koffi/Win32 不可用，无法执行真实点击' } };
      const interruptions = [];
      let success = null;
      let lastFailure = null;
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        await safeClearApproach();
        const placement = await placePetBottomLeft(primaryDisplay);
        if (!placement.matched) { lastFailure = { reason: '无法将桌宠放置到主屏左下' }; break; }
        await resetStash();
        await clearSignalCapture();
        await clearProbeSpy();
        const fresh = await readFreshRealElement();
        const el = fresh.el;
        if (!el?.spatialRect || !rectValid(el.spatialRect)) {
          lastFailure = { reason: '未取得 fixture Primary Action 真实 UIA 元素', uiaStatus: fresh.uiaRes.status };
          break;
        }
        const { target, dipRect, centerPhysical } = targetFromElement(el, primaryDisplay, `v79-t6-signals-click-${attempt}`);
        recordInputPoint(centerPhysical, 'click-elsewhere');
        const guardBefore = await ensureForegroundAndOwn(mainInfo.hwnd, centerPhysical);
        if (!guardBefore.ok) {
          interruptions.push({ attempt, stage: 'activation', guard: guardBefore });
          continue;
        }
        await resetStats();
        await setCapture({ captureWrites: true, captureStacks: true });
        const clickLogBefore = readClickLogCount(clickLogPath);
        const res = await callPet('/pet/command', { action: 'approach', target: { action: 'set', target, roamingAllowed: false } });
        const looking = await waitEvent((e) =>
          e.snapshot?.phase === 'looking' && e.snapshot?.target?.targetId === target.targetId, 5_000, 'click-looking');
        const lookingGen = looking.generation ?? 0;
        const activeInspect = await inspectExternalController();
        const stash = await stashActiveMonitor();
        const lookingSessionKey = `${looking.snapshot?.sessionId ?? ''}:${looking.snapshot?.epoch ?? ''}`;
        // 等待渲染层订阅当前会话外部信号
        await sleep(360);
        const fgBeforeRaw = win32.fg();
        const click = await guardedRealClick({ hwnd: mainInfo.hwnd, point: centerPhysical, restoreCursor: true, label: `click-elsewhere-${attempt}` });
        const tClick = click.at ?? Date.now();
        const stopped = await waitStopped(lookingGen, 'user-clicked-elsewhere', 4_000, `click-stop-${attempt}`);
        const elapsedMs = Date.now() - tClick;
        await sleep(120);
        const afterInspect = await inspectExternalController();
        const stashRead = await readStash();
        const fgAfterRaw = win32.fg();
        const clickLogAfter = readClickLogCount(clickLogPath);
        const rawSignals = await readSignalCapture();
        const signals = sanitizeSignalEntries(rawSignals);
        const fgRecord = makeFgRecord(`click-elsewhere-${attempt}`, fgBeforeRaw, fgAfterRaw, {
          beforeMain: fgBeforeRaw === mainInfo.hwnd, afterMain: fgAfterRaw === mainInfo.hwnd,
        });
        foregroundRecords.push(fgRecord);
        if (!stopped.matched && attempt < 2) {
          interruptions.push({
            attempt, stopReason: stopped.stopReason ?? null, timedOut: stopped.timedOut === true,
            clickSent: click.sent === true, guard: click.guard ?? null,
          });
          await safeClearApproach();
          continue;
        }
        const checks = {
          commandOk: res.status === 200 && res.json?.ok === true,
          activationOk: guardBefore.ok === true && click.sent === true && click.guard?.ok === true,
          hookInstalledDuringSession: activeInspect?.active === true && activeInspect?.monitor?.hookPresent === true && stash?.hadHook === true,
          clickDeliveredToFixture: clickLogAfter === clickLogBefore + 1,
          stoppedByUserClickedElsewhere: stopped.matched && stopped.stopReason === 'user-clicked-elsewhere',
          signalPayloadWhitelist: signals.length === 1 && signals[0].whitelist === true &&
            signals[0].type === 'invalidation' && signals[0].reason === 'user-clicked-elsewhere' &&
            signals[0].sessionKey === lookingSessionKey && signals[0].nonStringKeys.length === 0,
          controllerInactiveAfter: afterInspect?.active === false && afterInspect?.hasBinding === false,
          hookStopCalledOnce: stashRead?.stopCalls === 1,
          monitorCleaned: stashRead?.monitor?.active === false && stashRead?.monitor?.hookNull === true &&
            stashRead?.monitor?.pollTimerNull === true,
          foregroundRemainsFixture: fgRecord.afterKind === 'fixture-main' && fgRecord.unchanged === true,
          noHookErrorsLogged: Array.isArray(activeInspect?.loggedCodes) && activeInspect.loggedCodes.length === 0,
        };
        success = {
          attempts: attempt,
          externalInterruptions: interruptions,
          checks,
          command: { status: res.status, ok: res.json?.ok ?? false },
          placement,
          lookingEvent: summarizeEvent(looking),
          stoppedEvent: summarizeEvent(stopped.event),
          elapsedFromClickMs: elapsedMs,
          signals,
          activeInspect,
          afterInspect,
          stashRead,
          foreground: fgRecord,
          clickLog: { before: clickLogBefore, after: clickLogAfter },
          click: { sent: click.sent === true, guard: click.guard ?? null, label: click.label ?? null },
          targetRect: roundRect(dipRect),
        };
        break;
      }
      if (!success) {
        return {
          status: interruptions.length ? 'UNCOVERED' : 'FAIL',
          details: {
            reason: interruptions.length
              ? '连续受宿主/外部前台干扰，未完成真实点击别处验证；不放宽断言'
              : '真实点击别处验证失败',
            lastFailure, interruptions,
          },
        };
      }
      observations.clickElsewhere = success;
      return { status: Object.values(success.checks).every(Boolean) ? 'PASS' : 'FAIL', details: success };
    });

    // ── 6) 点击桌宠矩形内：命中测试忽略（会话保持 + 真实点击送达） ──────────
    await step('external-signal-click-inside-pet-ignored', async () => {
      if (!win32 || !fgHelper) return { status: 'UNCOVERED', details: { reason: 'koffi/Win32 不可用，无法执行真实点击' } };
      const interruptions = [];
      let success = null;
      let lastFailure = null;
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        await safeClearApproach();
        await resetStash();
        await clearSignalCapture();
        const fresh = await readFreshRealElement();
        const el = fresh.el;
        if (!el?.spatialRect || !rectValid(el.spatialRect)) {
          lastFailure = { reason: '未取得 fixture Primary Action 真实 UIA 元素' };
          break;
        }
        const { target, dipRect, centerPhysical } = targetFromElement(el, primaryDisplay, `v79-t6-signals-inpet-${attempt}`);
        recordInputPoint(centerPhysical, 'click-inside-pet');
        const cover = await placePetCoveringTarget(primaryDisplay, dipRect);
        if (!cover.matched || !cover.coversTarget) {
          lastFailure = { reason: '无法将桌宠矩形覆盖目标中心', cover };
          await placePetBottomLeft(primaryDisplay).catch(() => null);
          break;
        }
        const owned = await ensureForegroundAndOwn(mainInfo.hwnd, centerPhysical);
        if (!owned.ok) {
          interruptions.push({ attempt, stage: 'point-not-owned-or-activation', owned, cover });
          await placePetBottomLeft(primaryDisplay).catch(() => null);
          continue;
        }
        const clickLogBefore = readClickLogCount(clickLogPath);
        const res = await callPet('/pet/command', { action: 'approach', target: { action: 'set', target, roamingAllowed: false } });
        const looking = await waitEvent((e) =>
          e.snapshot?.phase === 'looking' && e.snapshot?.target?.targetId === target.targetId, 5_000, 'inpet-looking');
        const lookingGen = looking.generation ?? 0;
        const lookingSessionKey = `${looking.snapshot?.sessionId ?? ''}:${looking.snapshot?.epoch ?? ''}`;
        await sleep(360);
        const fgBeforeRaw = win32.fg();
        const click = await guardedRealClick({ hwnd: mainInfo.hwnd, point: centerPhysical, restoreCursor: true, label: `click-inside-pet-${attempt}` });
        await sleep(380);
        const stillEvent = await mainEvent();
        const signals = sanitizeSignalEntries(await readSignalCapture());
        const clickLogAfter = readClickLogCount(clickLogPath);
        const activeAfter = await inspectExternalController();
        const fgAfterRaw = win32.fg();
        const fgRecord = makeFgRecord(`click-inside-pet-${attempt}`, fgBeforeRaw, fgAfterRaw, {
          beforeMain: fgBeforeRaw === mainInfo.hwnd, afterMain: fgAfterRaw === mainInfo.hwnd,
        });
        foregroundRecords.push(fgRecord);
        // 清理本会话
        const clearRes = await callPet('/pet/command', { action: 'approach', target: { action: 'clear' } });
        const stopped = await waitStopped(lookingGen, 'cleared', 4_000, 'inpet-clear');
        await placePetBottomLeft(primaryDisplay).catch(() => null);
        const checks = {
          commandOk: res.status === 200 && res.json?.ok === true,
          petBoundsCoversTarget: cover.coversTarget === true,
          pointOwnedByFixture: owned.ok === true && click.sent === true && click.guard?.ok === true,
          clickDeliveredToFixture: clickLogAfter === clickLogBefore + 1,
          sessionStayedActive: stillEvent?.snapshot?.phase === 'looking' &&
            stillEvent?.snapshot?.sessionId === looking.snapshot?.sessionId &&
            stillEvent?.snapshot?.target?.targetId === target.targetId &&
            `${stillEvent?.snapshot?.sessionId ?? ''}:${stillEvent?.snapshot?.epoch ?? ''}` === lookingSessionKey,
          noSignalEmitted: signals.length === 0,
          controllerStillActive: activeAfter?.active === true && activeAfter?.monitor?.hookPresent === true,
          clearedAfter: clearRes.status === 200 && clearRes.json?.ok === true && stopped.matched,
          foregroundRemainsFixture: fgRecord.afterKind === 'fixture-main' && fgRecord.unchanged === true,
        };
        success = {
          attempts: attempt,
          externalInterruptions: interruptions,
          checks,
          placement: cover,
          targetRect: roundRect(dipRect),
          clickPointPhysicalDigest: digestText(`${centerPhysical.x},${centerPhysical.y}`),
          lookingEvent: summarizeEvent(looking),
          stillEvent: summarizeEvent(stillEvent),
          clearedEvent: summarizeEvent(stopped.event),
          signals,
          click: { sent: click.sent === true, guard: click.guard ?? null },
          clickLog: { before: clickLogBefore, after: clickLogAfter },
          foreground: fgRecord,
          activeAfter,
        };
        break;
      }
      if (!success) {
        return {
          status: interruptions.length ? 'UNCOVERED' : 'FAIL',
          details: {
            reason: interruptions.length
              ? '桌宠矩形覆盖目标时自有 fixture 未能成为命中/前台窗口（可能被桌宠/overlay 拦截或宿主干扰）'
              : '点击桌宠内命中测试验证失败',
            lastFailure, interruptions,
          },
        };
      }
      observations.clickInsidePet = success;
      return { status: Object.values(success.checks).every(Boolean) ? 'PASS' : 'FAIL', details: success };
    });

    // ── 7) 遮挡：自有 topmost blocker + 真实 UIA 遮挡命中 + 轮询探针 → occluded ──
    await step('external-signal-occlusion-poll-invalidation', async () => {
      if (!win32 || !fgHelper) return { status: 'UNCOVERED', details: { reason: 'koffi/Win32 不可用' } };
      const interruptions = [];
      let success = null;
      let lastFailure = null;
      const blockerReady = path.join(rawDir, 'fixture-blocker.ready');
      const blockerLaunch = {
        x: Math.round(primaryDisplay.boundsPhysical.x + 120),
        y: Math.round(primaryDisplay.boundsPhysical.y + 120),
      };
      fixtureBlocker = launchFixture({
        mode: 'blocker', title: BLOCKER_TITLE, x: blockerLaunch.x, y: blockerLaunch.y,
        readyFile: blockerReady, rawDir, label: 'fixture-blocker',
      });
      blockerInfo = await waitFixtureReady(fixtureBlocker);
      rawSensitive.push({ label: 'fixture-blocker-hwnd', value: String(blockerInfo.handle), numeric: true });
      rawSensitive.push({ label: 'fixture-blocker-pid', value: String(blockerInfo.pid), numeric: true });
      await sleep(420);
      try {
        for (let attempt = 1; attempt <= 2; attempt += 1) {
          await safeClearApproach();
          // 把 blocker 先移离目标区域
          win32.setPos(blockerInfo.hwnd, win32.HWND_NOTOPMOST, blockerLaunch.x, blockerLaunch.y, 0, 0,
            win32.SWP_NOSIZE | win32.SWP_NOACTIVATE);
          await sleep(260);
          const placement = await placePetBottomLeft(primaryDisplay);
          if (!placement.matched) { lastFailure = { reason: '无法将桌宠放置到主屏左下' }; break; }
          await resetStash();
          await clearSignalCapture();
          await clearProbeSpy();
          const fresh = await readFreshRealElement();
          const el = fresh.el;
          if (!el?.spatialRect || !rectValid(el.spatialRect)) {
            lastFailure = { reason: '未取得 fixture Primary Action 真实 UIA 元素' };
            break;
          }
          const { target, dipRect, centerPhysical } = targetFromElement(el, primaryDisplay, `v79-t6-signals-occlude-${attempt}`);
          recordInputPoint(centerPhysical, 'occlusion-point');
          const fxRect = win32.windowRect(mainInfo.hwnd);
          if (!fxRect) { lastFailure = { reason: '无法读取 fixture 窗口矩形' }; break; }
          const fgInit = await ensureForegroundAndOwn(mainInfo.hwnd, centerPhysical);
          const res = await callPet('/pet/command', { action: 'approach', target: { action: 'set', target, roamingAllowed: false } });
          const looking = await waitEvent((e) =>
            e.snapshot?.phase === 'looking' && e.snapshot?.target?.targetId === target.targetId, 5_000, 'occlusion-looking');
          const lookingGen = looking.generation ?? 0;
          const lookingSessionKey = `${looking.snapshot?.sessionId ?? ''}:${looking.snapshot?.epoch ?? ''}`;
          const activeInspect = await inspectExternalController();
          const stash = await stashActiveMonitor();
          await sleep(300);
          const fgBeforeRaw = win32.fg();
          await clearProbeSpy();
          const px = Math.round(fxRect.x - 40);
          const py = Math.round(fxRect.y - 40);
          const pw = Math.round(fxRect.width + 80);
          const ph = Math.round(fxRect.height + 80);
          win32.setPos(blockerInfo.hwnd, win32.HWND_TOPMOST, px, py, pw, ph,
            win32.SWP_SHOWWINDOW | win32.SWP_NOACTIVATE);
          await sleep(420);
          const coveredRoot = win32.rootAt(centerPhysical.x, centerPhysical.y);
          const coveredByBlocker = coveredRoot === blockerInfo.hwnd;
          const occlusionAt = Date.now();
          const stopped = await waitStopped(lookingGen, 'occluded', 30_000, 'occlusion-stop');
          const stopAt = Date.now();
          const elapsedMs = stopAt - occlusionAt;
          await sleep(120);
          const signals = sanitizeSignalEntries(await readSignalCapture());
          const probeSpy = await readProbeSpy();
          const afterInspect = await inspectExternalController();
          const stashRead = await readStash();
          const fgAfterRaw = win32.fg();
          // 掩盖期间直接只读 /uia/list 验证真实元素 occlusion
          let uiaDuring = null;
          try {
            const uiaRes = await callChannel('/uia/list', { windowHandle: mainInfo.handle, maxNodes: 200 });
            const elements = Array.isArray(uiaRes.json?.elements) ? uiaRes.json.elements : [];
            const elNow = elements.find((item) => item?.controlType === 'Button' && item?.name === 'Primary Action') ?? null;
            uiaDuring = elNow ? { found: true, occlusion: elNow.occlusion ?? null } : { found: false, occlusion: null };
          } catch (error) {
            uiaDuring = { found: false, error: sanitizeError(error) };
          }
          const fgRecord = makeFgRecord(`occlusion-${attempt}`, fgBeforeRaw, fgAfterRaw, {
            beforeMain: fgBeforeRaw === mainInfo.hwnd, afterMain: fgAfterRaw === mainInfo.hwnd,
          });
          foregroundRecords.push(fgRecord);
          if (!stopped.matched && attempt < 2) {
            interruptions.push({
              attempt, stopReason: stopped.stopReason ?? null, timedOut: stopped.timedOut === true,
              coveredByBlocker, signals, probeCalls: probeSpy?.calls?.length ?? null,
            });
            win32.setPos(blockerInfo.hwnd, win32.HWND_NOTOPMOST, blockerLaunch.x, blockerLaunch.y, 0, 0,
              win32.SWP_NOSIZE | win32.SWP_NOACTIVATE);
            await safeClearApproach();
            continue;
          }
          const probeCalls = probeSpy?.calls ?? [];
          const probeTimestamps = probeCalls.map((c) => c.at);
          const checks = {
            commandOk: res.status === 200 && res.json?.ok === true,
            fixtureActivated: fgInit.ok === true,
            hookInstalledDuringSession: activeInspect?.active === true && activeInspect?.monitor?.hookPresent === true && stash?.hadHook === true,
            blockerCoversTarget: coveredByBlocker === true,
            stoppedByOccluded: stopped.matched && stopped.stopReason === 'occluded',
            signalPayloadWhitelist: signals.length === 1 && signals[0].whitelist === true &&
              signals[0].reason === 'occluded' && signals[0].sessionKey === lookingSessionKey,
            pollingProbeCalledAtLeastTwice: probeCalls.length >= 2,
            confirmCountTwoNotSinglePoll: probeCalls.length >= 2 && probeCalls.every((c) => c.phase === 'pre-arrival'),
            uiaObservedOccludedWhileCovered: uiaDuring?.occlusion === 'occluded',
            controllerInactiveAfter: afterInspect?.active === false && afterInspect?.hasBinding === false,
            hookStopCalledOnce: stashRead?.stopCalls === 1,
            monitorCleaned: stashRead?.monitor?.active === false && stashRead?.monitor?.hookNull === true &&
              stashRead?.monitor?.pollTimerNull === true,
          };
          success = {
            attempts: attempt,
            externalInterruptions: interruptions,
            checks,
            placement,
            targetRect: roundRect(dipRect),
            blockerCoverRectPhysical: { x: px, y: py, width: pw, height: ph },
            coveredRootDigest: digestHandle(coveredRoot),
            blockerHwndDigest: digestHandle(blockerInfo.hwnd),
            elapsedFromCoverMs: elapsedMs,
            probeCalls: probeCalls.map((c) => ({ at: c.at, phase: c.phase, sessionId: c.sessionId })),
            probeTimestampsRelativeMs: probeTimestamps.map((t) => t - probeTimestamps[0]),
            uiaDuring,
            signals,
            lookingEvent: summarizeEvent(looking),
            stoppedEvent: summarizeEvent(stopped.event),
            foreground: fgRecord,
            activeInspect, afterInspect, stashRead,
          };
          break;
        }
      } finally {
        if (blockerInfo && win32) {
          try {
            win32.setPos(blockerInfo.hwnd, win32.HWND_NOTOPMOST, blockerLaunch.x, blockerLaunch.y, 0, 0,
              win32.SWP_NOSIZE | win32.SWP_NOACTIVATE);
          } catch { /* ignore */ }
        }
        if (fixtureBlocker) {
          const cleanupBlocker = await closeFixture(fixtureBlocker, blockerInfo, win32);
          observations.blockerCleanup = cleanupBlocker;
          if (cleanupBlocker.aliveAfter === true) findings.push({ id: 'blocker-not-closed', severity: 'medium', message: 'blocker fixture 关闭后仍存活' });
          fixtureBlocker = null;
          blockerInfo = null;
        }
        await sleep(260);
      }
      if (!success) {
        return {
          status: interruptions.length ? 'UNCOVERED' : 'FAIL',
          details: {
            reason: interruptions.length
              ? '遮挡轮询期间受宿主/外部交互干扰，未按 occluded 结束；不放宽断言'
              : '遮挡轮询未取得预期结果',
            lastFailure, interruptions,
          },
        };
      }
      observations.occlusion = success;
      return { status: Object.values(success.checks).every(Boolean) ? 'PASS' : 'FAIL', details: success };
    });

    // ── 8) 滚轮滚动目标消失/移动：真实 wheel + 真实 reobserve → scroll-gone ──
    await step('external-signal-scroll-gone-wheel-invalidation', async () => {
      if (!win32 || !fgHelper) return { status: 'UNCOVERED', details: { reason: 'koffi/Win32 不可用' } };
      const interruptions = [];
      let success = null;
      let lastFailure = null;
      const virtualReady = path.join(rawDir, 'fixture-virtual.ready');
      const virtualX = Math.round(primaryDisplay.boundsPhysical.x + primaryDisplay.boundsPhysical.width * 0.28);
      const virtualY = Math.round(primaryDisplay.boundsPhysical.y + primaryDisplay.boundsPhysical.height * 0.10);
      fixtureVirtual = launchFixture({
        mode: 'virtualized', title: VIRTUAL_TITLE, x: virtualX, y: virtualY,
        readyFile: virtualReady, rawDir, label: 'fixture-virtual',
      });
      virtualInfo = await waitFixtureReady(fixtureVirtual);
      rawSensitive.push({ label: 'fixture-virtual-hwnd', value: String(virtualInfo.handle), numeric: true });
      rawSensitive.push({ label: 'fixture-virtual-pid', value: String(virtualInfo.pid), numeric: true });
      await sleep(450);
      win32.setPos(virtualInfo.hwnd, win32.HWND_TOP, virtualX, virtualY, 0, 0,
        win32.SWP_NOSIZE | win32.SWP_NOZORDER | win32.SWP_NOACTIVATE);
      await sleep(450);
      try {
        {
          const deadline = Date.now() + 12_000;
          let listed = false;
          while (Date.now() < deadline) {
            const listRes = await callChannel('/windows/list', {});
            const wins = Array.isArray(listRes.json?.windows) ? listRes.json.windows : [];
            if (wins.some((w) => String(w.handle) === String(virtualInfo.handle))) { listed = true; break; }
            await sleep(320);
          }
          if (!listed) throw new Error('虚拟列表 fixture 未出现在 /windows/list');
        }
        const readVirtualTarget = async () => {
          const uiaRes = await callChannel('/uia/list', { windowHandle: virtualInfo.handle, maxNodes: 400 });
          const elements = Array.isArray(uiaRes.json?.elements) ? uiaRes.json.elements : [];
          const items = elements.filter((item) =>
            item?.controlType === 'ListItem' &&
            typeof item?.name === 'string' && /^Fixture Virtual Item \d+$/.test(item.name) &&
            item?.virtualized !== true && rectValid(item?.spatialRect));
          items.sort((a, b) => String(a.name).localeCompare(String(b.name)));
          return { uiaRes, items, el: items[0] ?? null };
        };
        for (let attempt = 1; attempt <= 2; attempt += 1) {
          await safeClearApproach();
          await resetStash();
          await clearSignalCapture();
          await placePetBottomLeft(primaryDisplay);
          const freshVirtual = await readVirtualTarget();
          const el = freshVirtual.el;
          if (!el) {
            lastFailure = { reason: '虚拟列表 fixture 未返回真实可见 ListItem', uiaStatus: freshVirtual.uiaRes.status };
            break;
          }
          const itemName = el.name;
          const beforeRectPhysical = { ...el.rect };
          const dipRect = dipRectToDip(el.spatialRect, primaryDisplay);
          const centerPhysical = {
            x: Math.round(el.spatialRect.x + el.spatialRect.width / 2),
            y: Math.round(el.spatialRect.y + el.spatialRect.height / 2),
          };
          recordInputPoint(centerPhysical, 'scroll-wheel');
          const virtualDip = await screenToDipPoint(centerPhysical);
          const ownedInit = await ensureForegroundAndOwn(virtualInfo.hwnd, centerPhysical);
          if (!ownedInit.ok) {
            interruptions.push({ attempt, stage: 'activation', ownedInit });
            continue;
          }
          const now = Date.now();
          const target = makeTarget({
            targetId: `v79-t6-signals-scroll-${attempt}`,
            rect: dipRect, display: primaryDisplay,
            observedAt: now, expiresAt: now + 60_000,
            kind: 'file',
            providerIdentity: {
              provider: 'uia',
              windowHandle: String(virtualInfo.handle),
              processId: el.processId,
              uiaPath: `RuntimeId:${el.runtimeId}`.slice(0, 512),
            },
          });
          await clearProbeSpy();
          const res = await callPet('/pet/command', { action: 'approach', target: { action: 'set', target, roamingAllowed: false } });
          const looking = await waitEvent((e) =>
            e.snapshot?.phase === 'looking' && e.snapshot?.target?.targetId === target.targetId, 5_000, 'scroll-looking');
          const lookingGen = looking.generation ?? 0;
          const lookingSessionKey = `${looking.snapshot?.sessionId ?? ''}:${looking.snapshot?.epoch ?? ''}`;
          const activeInspect = await inspectExternalController();
          const stash = await stashActiveMonitor();
          await sleep(340);
          const fgBeforeRaw = win32.fg();
          const wheel = await guardedRealWheel({
            hwnd: virtualInfo.hwnd, point: centerPhysical, delta: -120, notches: 3,
            restoreCursor: true, label: `scroll-wheel-${attempt}`,
          });
          const wheelAt = wheel.at ?? Date.now();
          const stopped = await waitStopped(lookingGen, 'scroll-gone', 15_000, `scroll-stop-${attempt}`);
          const stopAt = Date.now();
          await sleep(120);
          const signals = sanitizeSignalEntries(await readSignalCapture());
          const probeSpy = await readProbeSpy();
          const afterInspect = await inspectExternalController();
          const stashRead = await readStash();
          const fgAfterRaw = win32.fg();
          const fgRecord = makeFgRecord(`scroll-${attempt}`, fgBeforeRaw, fgAfterRaw, {
            beforeVirtual: fgBeforeRaw === virtualInfo.hwnd, afterVirtual: fgAfterRaw === virtualInfo.hwnd,
          });
          foregroundRecords.push(fgRecord);
          // 确认真实滚动生效：同名 ListItem 消失或物理矩形变化
          let afterList = { items: [], error: null };
          try {
            const uiaAfter = await callChannel('/uia/list', { windowHandle: virtualInfo.handle, maxNodes: 400 });
            afterList = {
              items: Array.isArray(uiaAfter.json?.elements) ? uiaAfter.json.elements : [],
              error: null,
            };
          } catch (error) {
            afterList = { items: [], error: sanitizeError(error) };
          }
          const sameAfter = afterList.items.find((item) => item?.controlType === 'ListItem' && item?.name === itemName) ?? null;
          const afterRectPhysical = sameAfter?.rect ?? null;
          const itemMissing = !sameAfter;
          const itemMoved = Boolean(sameAfter && afterRectPhysical &&
            (afterRectPhysical.x !== beforeRectPhysical.x || afterRectPhysical.y !== beforeRectPhysical.y));
          const scrollObserved = itemMissing || itemMoved;
          if (!stopped.matched && attempt < 2) {
            interruptions.push({
              attempt, stopReason: stopped.stopReason ?? null, timedOut: stopped.timedOut === true,
              wheelSent: wheel.sent === true, scrollObserved, signals,
              probeCalls: probeSpy?.calls?.length ?? null,
            });
            await safeClearApproach();
            continue;
          }
          const probeCalls = probeSpy?.calls ?? [];
          const firstProbeAfterWheelMs = probeCalls.length ? probeCalls[0].at - wheelAt : null;
          const checks = {
            commandOk: res.status === 200 && res.json?.ok === true,
            targetIsRealListItem: Boolean(el.runtimeId) && el.processId === virtualInfo.pid &&
              Boolean(virtualDip && virtualDip.x >= dipRect.x && virtualDip.x <= dipRect.x + dipRect.width &&
                virtualDip.y >= dipRect.y && virtualDip.y <= dipRect.y + dipRect.height),
            activationAndWheelSent: ownedInit.ok === true && wheel.sent === true,
            hookInstalledDuringSession: activeInspect?.active === true && activeInspect?.monitor?.hookPresent === true && stash?.hadHook === true,
            wheelReallyScrolledList: scrollObserved,
            stoppedByScrollGone: stopped.matched && stopped.stopReason === 'scroll-gone',
            signalPayloadWhitelist: signals.length === 1 && signals[0].whitelist === true &&
              signals[0].reason === 'scroll-gone' && signals[0].sessionKey === lookingSessionKey,
            wheelTriggeredProbeImmediately: firstProbeAfterWheelMs !== null &&
              firstProbeAfterWheelMs >= -150 && firstProbeAfterWheelMs <= 900,
            probeBeforeFirstPollConfirmation: probeCalls.length >= 1 && probeCalls.some((c) => c.phase === 'pre-arrival'),
            controllerInactiveAfter: afterInspect?.active === false && afterInspect?.hasBinding === false,
            hookStopCalledOnce: stashRead?.stopCalls === 1,
            monitorCleaned: stashRead?.monitor?.active === false && stashRead?.monitor?.hookNull === true &&
              stashRead?.monitor?.pollTimerNull === true,
          };
          success = {
            attempts: attempt,
            externalInterruptions: interruptions,
            checks,
            targetRect: roundRect(dipRect),
            targetItemName: itemName,
            targetItemBeforeRectPhysical: beforeRectPhysical,
            targetItemAfter: {
              present: Boolean(sameAfter), rectPhysical: afterRectPhysical,
              itemMissing, itemMoved, scrollObserved,
            },
            wheelSentAtMs: wheelAt,
            wheelResult: { sent: wheel.sent === true, guardDigest: wheel.pointRootDigest ?? null },
            elapsedFromWheelMs: stopAt - wheelAt,
            firstProbeAfterWheelMs,
            probeCalls: probeCalls.map((c) => ({ at: c.at, phase: c.phase, sessionId: c.sessionId })),
            signals,
            lookingEvent: summarizeEvent(looking),
            stoppedEvent: summarizeEvent(stopped.event),
            foreground: fgRecord,
            activeInspect, afterInspect, stashRead,
          };
          break;
        }
      } finally {
        if (fixtureVirtual) {
          const cleanupVirtual = await closeFixture(fixtureVirtual, virtualInfo, win32);
          observations.virtualFixtureCleanup = cleanupVirtual;
          if (cleanupVirtual.aliveAfter === true) findings.push({ id: 'virtual-fixture-not-closed', severity: 'medium', message: '虚拟列表 fixture 关闭后仍存活' });
          fixtureVirtual = null;
          virtualInfo = null;
        }
        await sleep(220);
      }
      if (!success) {
        return {
          status: interruptions.length ? 'UNCOVERED' : 'FAIL',
          details: {
            reason: interruptions.length
              ? '滚轮滚动目标期间受宿主/外部交互干扰，未按 scroll-gone 结束；不放宽断言'
              : '滚轮滚动目标验证未取得预期结果',
            lastFailure, interruptions,
          },
        };
      }
      observations.scrollGone = success;
      return { status: Object.values(success.checks).every(Boolean) ? 'PASS' : 'FAIL', details: success };
    });

    // ── 9) 250ms 节流 + 同 reason 去重（独立生产控制器实例 + 真实钩子/输入/时钟） ──
    await step('external-signal-throttle-250ms-dedupe', async () => {
      if (!win32 || !fgHelper) return { status: 'UNCOVERED', details: { reason: 'koffi/Win32 不可用' } };
      const interruptions = [];
      let success = null;
      let lastFailure = null;
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        await safeClearApproach();
        await placePetBottomLeft(primaryDisplay);
        const fresh = await readFreshRealElement();
        const el = fresh.el;
        if (!el?.spatialRect || !rectValid(el.spatialRect)) {
          lastFailure = { reason: '未取得 fixture Primary Action 真实 UIA 元素' };
          break;
        }
        const { target, centerPhysical } = targetFromElement(el, primaryDisplay, `v79-t6-signals-throttle-${attempt}`);
        recordInputPoint(centerPhysical, 'throttle-click-wheel');
        const guardInit = await ensureForegroundAndOwn(mainInfo.hwnd, centerPhysical);
        if (!guardInit.ok) { interruptions.push({ attempt, stage: 'activation', guardInit }); continue; }
        const clickLogBefore = readClickLogCount(clickLogPath);
        const windowGeneration = petInitial?.ctx?.windowGeneration ?? 1;
        const createPayload = {
          target,
          targetRect: target.targetRect,
          windowGeneration,
          sessionId: 'v79-t62-throttle-a',
        };
        const created = await app.evaluate((_electron, p) => {
          const pm = globalThis.__wbfmPetManager;
          const Ctor = pm?.approachExternalSignals?.constructor;
          if (!Ctor) return { ok: false, reason: 'controller-constructor-missing' };
          const state = {
            sent: [], logs: [], probeCalls: [], oldStop: 0, newStop: 0,
          };
          const insideTarget = (x, y) => {
            const r = p.targetRect;
            return x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;
          };
          const c = new Ctor({
            send: (signal) => state.sent.push({ at: Date.now(), signal }),
            isPointInsidePet: () => false,
            isPointInsideTarget: insideTarget,
            probe: ({ now }) => {
              state.probeCalls.push(Date.now());
              return { available: false, reason: 'target-not-found', observedAt: typeof now === 'number' ? now : Date.now() };
            },
            log: (code) => state.logs.push(code),
          });
          const eventA = {
            windowGeneration: p.windowGeneration,
            snapshot: { phase: 'looking', sessionId: p.sessionId, epoch: 1, target: p.target },
          };
          c.sync(eventA);
          const binding = c.binding ?? null;
          const monitor = binding?.monitor ?? null;
          const hook = monitor?.hook ?? null;
          if (hook && typeof hook.stop === 'function') {
            const origStop = hook.stop.bind(hook);
            hook.stop = () => { state.oldStop += 1; origStop(); };
          }
          globalThis.__t62Ctl = {
            c, state, payload: p, oldMonitor: monitor, oldToken: binding?.token ?? null,
          };
          let logged = [];
          try { logged = c.logged ? [...c.logged] : []; } catch { logged = []; }
          return {
            ok: true,
            active: c.isActive() === true,
            sessionKey: typeof c.currentSessionKey === 'function' ? c.currentSessionKey() : null,
            hasHook: Boolean(hook),
            monitorActive: monitor?.active === true,
            pollTimerPresent: monitor?.pollTimer !== null && monitor?.pollTimer !== undefined,
            logged,
          };
        }, createPayload);
        if (!created?.ok || created.hasHook !== true) {
          lastFailure = { reason: '独立控制器未安装真实钩子', created };
          await app.evaluate(() => { try { globalThis.__t62Ctl?.c?.dispose?.(); } catch { /* ignore */ } delete globalThis.__t62Ctl; return true; });
          break;
        }
        const readHarness = () => app.evaluate(() => {
          const h = globalThis.__t62Ctl;
          if (!h) return null;
          return {
            sent: h.state.sent.map((entry) => ({ at: entry.at, signal: entry.signal })),
            probeCalls: [...h.state.probeCalls],
            logs: [...h.state.logs],
            oldStop: h.state.oldStop,
            newStop: h.state.newStop,
            active: h.c.isActive() === true,
            sessionKey: typeof h.c.currentSessionKey === 'function' ? h.c.currentSessionKey() : null,
          };
        });
        const waitHarness = async (predicate, timeoutMs = 1_200) => {
          const deadline = Date.now() + timeoutMs;
          let last = null;
          for (;;) {
            last = await readHarness();
            if (last && predicate(last)) return { ok: true, state: last };
            if (Date.now() > deadline) return { ok: false, state: last };
            await sleep(20);
          }
        };
        try {
          const click1 = await guardedRealClick({ hwnd: mainInfo.hwnd, point: centerPhysical, restoreCursor: false, label: `throttle-click-${attempt}` });
          if (!click1.sent) {
            interruptions.push({ attempt, stage: 'click-guard', guard: click1.guard });
            await app.evaluate(() => { try { globalThis.__t62Ctl?.c?.dispose?.(); } catch { /* ignore */ } delete globalThis.__t62Ctl; return true; });
            continue;
          }
          const afterClick = await waitHarness((s) => s.sent.length >= 1);
          if (!afterClick.ok) {
            lastFailure = { reason: '真实点击后独立控制器未发出 user-clicked-elsewhere', state: afterClick.state };
            await app.evaluate(() => { try { globalThis.__t62Ctl?.c?.dispose?.(); } catch { /* ignore */ } delete globalThis.__t62Ctl; return true; });
            break;
          }
          const sent0At = afterClick.state.sent[0].at;
          // 窗口内立刻真实滚轮（光标仍在目标点，命中 isPointInsideTarget → 受控探针 → scroll-gone，应被 250ms 节流抑制）
          const fgNow1 = win32.fg();
          if (fgNow1 !== mainInfo.hwnd) {
            interruptions.push({ attempt, stage: 'wheel-guard-fg', fgDigest: digestHandle(fgNow1) });
            await app.evaluate(() => { try { globalThis.__t62Ctl?.c?.dispose?.(); } catch { /* ignore */ } delete globalThis.__t62Ctl; return true; });
            continue;
          }
          win32.mouseWheel(-120);
          inputCounts.wheelNotches += 1;
          const afterWheel1 = await waitHarness((s) => s.probeCalls.length >= 1, 1_000);
          await sleep(70);
          const midState = await readHarness();
          const firstProbeDeltaMs = afterWheel1.state?.probeCalls?.length
            ? afterWheel1.state.probeCalls[0] - sent0At : null;
          const suppressedWithinWindow = Boolean(afterWheel1.ok && midState?.sent?.length === 1 &&
            firstProbeDeltaMs !== null && firstProbeDeltaMs >= 0 && firstProbeDeltaMs < 250);
          // 等到节流窗口之后再次滚轮 → 应发出 scroll-gone
          const waitUntil = sent0At + 330;
          const remaining = waitUntil - Date.now();
          if (remaining > 0) await sleep(remaining);
          const fgNow2 = win32.fg();
          if (fgNow2 !== mainInfo.hwnd) {
            interruptions.push({ attempt, stage: 'wheel2-guard-fg', fgDigest: digestHandle(fgNow2) });
            await app.evaluate(() => { try { globalThis.__t62Ctl?.c?.dispose?.(); } catch { /* ignore */ } delete globalThis.__t62Ctl; return true; });
            continue;
          }
          win32.mouseWheel(-120);
          inputCounts.wheelNotches += 1;
          const afterWheel2 = await waitHarness((s) => s.sent.length >= 2, 1_200);
          const secondDeltaMs = afterWheel2.state?.sent?.length >= 2 ? afterWheel2.state.sent[1].at - sent0At : null;
          // 超过窗口后再次点击：同 reason 已去重，不应再发第三条约
          await sleep(120);
          const fgNow3 = win32.fg();
          const secondClick = await guardedRealClick({ hwnd: mainInfo.hwnd, point: centerPhysical, restoreCursor: true, label: `throttle-click2-${attempt}` });
          await sleep(220);
          const finalState = await readHarness();
          const clickLogAfter = readClickLogCount(clickLogPath);
          const signals = (finalState?.sent ?? []).map((entry) => entry.signal);
          const signalsSanitized = signals.map((signal) => ({
            keys: signal && typeof signal === 'object' ? Object.keys(signal).sort() : null,
            whitelist: Boolean(signal && typeof signal === 'object' &&
              Object.keys(signal).sort().join(',') === SIGNAL_KEYS.join(',') &&
              signal.type === 'invalidation' && INVALIDATION_REASONS.includes(signal.reason) &&
              typeof signal.sessionKey === 'string'),
            type: signal?.type ?? null, reason: signal?.reason ?? null, sessionKey: signal?.sessionKey ?? null,
          }));
          const checks = {
            hookInstalledReal: created.hasHook === true && created.monitorActive === true && created.pollTimerPresent === true,
            sessionBoundA: created.active === true && created.sessionKey === `${createPayload.sessionId}:1`,
            firstClickSignal: signalsSanitized.length >= 1 && signalsSanitized[0].whitelist === true &&
              signalsSanitized[0].reason === 'user-clicked-elsewhere' && signalsSanitized[0].sessionKey === `${createPayload.sessionId}:1`,
            wheelProbeTriggeredInWindow: afterWheel1.ok === true && firstProbeDeltaMs !== null && firstProbeDeltaMs < 250,
            suppressedWithinThrottle250: suppressedWithinWindow && midState?.sent?.length === 1,
            secondEmittedAfterThrottleWindow: afterWheel2.ok === true && secondDeltaMs !== null && secondDeltaMs >= 250 &&
              signalsSanitized.length >= 2 && signalsSanitized[1].reason === 'scroll-gone' &&
              signalsSanitized[1].sessionKey === `${createPayload.sessionId}:1`,
            sameReasonDeduped: finalState?.sent?.length === 2 && secondClick.sent === true,
            logsClean: Array.isArray(created.logged) && created.logged.length === 0 &&
              Array.isArray(finalState?.logs) && finalState.logs.length === 0,
            foregroundRemainedFixture: fgNow1 === mainInfo.hwnd && fgNow2 === mainInfo.hwnd && fgNow3 === mainInfo.hwnd,
            clickDeliveredBoth: clickLogAfter >= clickLogBefore + 2,
          };
          const pass = Object.values(checks).every(Boolean);
          success = {
            attempts: attempt,
            externalInterruptions: interruptions,
            checks,
            created,
            createdNote: '独立生产 ApproachExternalSignalsController 实例（真实 koffi 钩子 + 真实 Win32 点击/滚轮 + 真实 Date.now 时钟）；探针为受控确定性实现（返回 target-not-found → scroll-gone），仅用于可重复验证 250ms 节流；真实 reobserve 链路在遮挡/滚动步骤独立验证。',
            timings: {
              clickSignalAt: sent0At,
              firstProbeDeltaMs,
              secondSignalDeltaMs: secondDeltaMs,
            },
            signals: signalsSanitized,
            probeCallsCount: finalState?.probeCalls?.length ?? null,
            clickLog: { before: clickLogBefore, after: clickLogAfter },
            sessionKeptForNextStep: true,
          };
          if (pass) break;
          // 失败尝试清理后重试
          await app.evaluate(() => { try { globalThis.__t62Ctl?.c?.dispose?.(); } catch { /* ignore */ } delete globalThis.__t62Ctl; return true; });
          if (attempt === 2) lastFailure = { reason: '250ms 节流断言未全部通过', details: success };
        } catch (error) {
          lastFailure = { reason: '节流测点异常', error: sanitizeError(error) };
          await app.evaluate(() => { try { globalThis.__t62Ctl?.c?.dispose?.(); } catch { /* ignore */ } delete globalThis.__t62Ctl; return true; });
          break;
        }
      }
      if (!success) {
        return {
          status: interruptions.length ? 'UNCOVERED' : 'FAIL',
          details: {
            reason: interruptions.length ? '宿主/外部前台干扰导致节流测点未完成；不放宽断言' : '250ms 节流验证失败',
            lastFailure, interruptions,
          },
        };
      }
      observations.throttle = success;
      return { status: Object.values(success.checks).every(Boolean) ? 'PASS' : 'FAIL', details: success };
    });

    // ── 10) 旧 session 忽略 + 切换/停止钩子卸载无残留（复用独立控制器） ────────
    await step('external-signal-old-session-ignore-cleanup', async () => {
      if (!win32 || !fgHelper) return { status: 'UNCOVERED', details: { reason: 'koffi/Win32 不可用' } };
      const hasCtl = await app.evaluate(() => Boolean(globalThis.__t62Ctl));
      if (!hasCtl) return { status: 'FAIL', details: { reason: '缺少上一步保留的独立生产控制器实例' } };
      const clickPoint = await app.evaluate(() => {
        const h = globalThis.__t62Ctl;
        const r = h?.payload?.targetRect;
        if (!r) return null;
        return { dipX: r.x + r.width / 2, dipY: r.y + r.height / 2 };
      });
      if (!clickPoint) return { status: 'FAIL', details: { reason: '缺少目标矩形' } };
      const phys = await dipToScreenPoint({ x: clickPoint.dipX, y: clickPoint.dipY });
      const targetPhysical = phys ? { x: Math.round(phys.x), y: Math.round(phys.y) } : null;
      if (!targetPhysical) return { status: 'FAIL', details: { reason: '无法计算目标物理坐标' } };
      recordInputPoint(targetPhysical, 'old-session-click');
      const switched = await app.evaluate(() => {
        const h = globalThis.__t62Ctl;
        const c = h.c;
        const oldMonitor = h.oldMonitor;
        const eventB = {
          windowGeneration: h.payload.windowGeneration,
          snapshot: { phase: 'looking', sessionId: 'v79-t62-throttle-b', epoch: 1, target: h.payload.target },
        };
        c.sync(eventB);
        const newBinding = c.binding ?? null;
        const newMonitor = newBinding?.monitor ?? null;
        const newHook = newMonitor?.hook ?? null;
        if (newHook && typeof newHook.stop === 'function') {
          const origStop = newHook.stop.bind(newHook);
          newHook.stop = () => { h.state.newStop += 1; origStop(); };
        }
        h.newMonitor = newMonitor;
        let logged = [];
        try { logged = c.logged ? [...c.logged] : []; } catch { logged = []; }
        const sentBefore = h.state.sent.length;
        return {
          ok: true,
          active: c.isActive() === true,
          sessionKey: typeof c.currentSessionKey === 'function' ? c.currentSessionKey() : null,
          oldMonitor: {
            active: oldMonitor?.active === true,
            hookNull: oldMonitor?.hook === null,
            pollTimerNull: oldMonitor?.pollTimer === null,
          },
          oldStopCalls: h.state.oldStop,
          newHookPresent: Boolean(newHook),
          newMonitorActive: newMonitor?.active === true,
          newTokenDistinct: newBinding?.token !== undefined && newBinding.token !== h.oldToken,
          sentBefore,
          logged,
        };
      });
      // 切换后真实点击：应只以新 session key 发信号
      const click1 = await guardedRealClick({ hwnd: mainInfo.hwnd, point: targetPhysical, restoreCursor: true, label: 'old-session-new-click' });
      const deadline = Date.now() + 1_500;
      let stateAfterClick = null;
      for (;;) {
        stateAfterClick = await app.evaluate(() => {
          const h = globalThis.__t62Ctl;
          if (!h) return null;
          return {
            sent: h.state.sent.map((entry) => ({ at: entry.at, signal: entry.signal })),
            probeCalls: [...h.state.probeCalls],
            logs: [...h.state.logs],
            oldStop: h.state.oldStop,
            newStop: h.state.newStop,
          };
        });
        if ((stateAfterClick?.sent?.length ?? 0) > (switched.sentBefore ?? 0)) break;
        if (Date.now() > deadline) break;
        await sleep(25);
      }
      const newSignals = (stateAfterClick?.sent ?? []).slice(switched.sentBefore);
      const newSignalsSanitized = newSignals.map((entry) => ({
        keys: entry.signal && typeof entry.signal === 'object' ? Object.keys(entry.signal).sort() : null,
        whitelist: Boolean(entry.signal && entry.signal.type === 'invalidation' &&
          INVALIDATION_REASONS.includes(entry.signal.reason) && typeof entry.signal.sessionKey === 'string'),
        type: entry.signal?.type ?? null, reason: entry.signal?.reason ?? null, sessionKey: entry.signal?.sessionKey ?? null,
      }));
      // 停止并核对清理
      const stopResult = await app.evaluate(() => {
        const h = globalThis.__t62Ctl;
        const c = h.c;
        const newMonitor = h.newMonitor;
        c.stop();
        const monitor = newMonitor ? {
          active: newMonitor.active === true,
          hookNull: newMonitor.hook === null,
          pollTimerNull: newMonitor.pollTimer === null,
          pollInFlight: newMonitor.pollInFlight === true,
          wheelInFlight: newMonitor.wheelInFlight === true,
          candidateReason: newMonitor.candidateReason ?? null,
          candidateCount: typeof newMonitor.candidateCount === 'number' ? newMonitor.candidateCount : null,
        } : null;
        let logged = [];
        try { logged = c.logged ? [...c.logged] : []; } catch { logged = []; }
        return {
          active: c.isActive() === true,
          sessionKey: typeof c.currentSessionKey === 'function' ? c.currentSessionKey() : null,
          hasBinding: Boolean(c.binding),
          monitor,
          oldStopCalls: h.state.oldStop,
          newStopCalls: h.state.newStop,
          sentCount: h.state.sent.length,
          probeCallsCount: h.state.probeCalls.length,
          logs: [...h.state.logs],
          logged,
        };
      });
      await sleep(140);
      const clickBeforeStop = readClickLogCount(clickLogPath);
      const click2 = await guardedRealClick({ hwnd: mainInfo.hwnd, point: targetPhysical, restoreCursor: true, label: 'post-stop-late-click' });
      await sleep(320);
      const afterLateClick = await app.evaluate(() => {
        const h = globalThis.__t62Ctl;
        if (!h) return null;
        const c = h.c;
        c.dispose();
        const out = {
          sentCount: h.state.sent.length,
          probeCallsCount: h.state.probeCalls.length,
          logs: [...h.state.logs],
          oldStopCalls: h.state.oldStop,
          newStopCalls: h.state.newStop,
          active: c.isActive() === true,
          hasBinding: Boolean(c.binding),
        };
        delete globalThis.__t62Ctl;
        return out;
      });
      const clickAfterStop = readClickLogCount(clickLogPath);
      const checks = {
        oldSessionHookStoppedOnce: switched.oldStopCalls === 1,
        oldMonitorCleaned: switched.oldMonitor?.active === false && switched.oldMonitor?.hookNull === true &&
          switched.oldMonitor?.pollTimerNull === true,
        sessionKeySwitched: switched.active === true && switched.sessionKey === 'v79-t62-throttle-b:1' &&
          switched.newTokenDistinct === true && switched.newHookPresent === true && switched.newMonitorActive === true,
        newSignalUsesOnlyNewSessionKey: click1.sent === true && newSignalsSanitized.length === 1 &&
          newSignalsSanitized[0].whitelist === true && newSignalsSanitized[0].reason === 'user-clicked-elsewhere' &&
          newSignalsSanitized[0].sessionKey === 'v79-t62-throttle-b:1',
        stopCleansController: stopResult.active === false && stopResult.hasBinding === false && stopResult.sessionKey === null,
        newHookStoppedOnce: stopResult.newStopCalls === 1,
        newMonitorCleaned: stopResult.monitor?.active === false && stopResult.monitor?.hookNull === true &&
          stopResult.monitor?.pollTimerNull === true && stopResult.monitor?.pollInFlight === false &&
          stopResult.monitor?.wheelInFlight === false && stopResult.monitor?.candidateReason === null &&
          stopResult.monitor?.candidateCount === 0,
        lateClickDeliveredAndIgnored: click2.sent === true && clickAfterStop === clickBeforeStop + 1 &&
          afterLateClick?.sentCount === stopResult.sentCount &&
          afterLateClick?.probeCallsCount === stopResult.probeCallsCount,
        logsClean: switched.logged?.length === 0 && stopResult.logs?.length === 0 &&
          stopResult.logged?.length === 0 && afterLateClick?.logs?.length === 0,
      };
      const details = {
        checks, switched, newSignals: newSignalsSanitized, stopResult, afterLateClick,
        lateClick: { sent: click2.sent === true, clickBeforeStop, clickAfterStop },
      };
      observations.oldSessionCleanup = details;
      return { status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL', details };
    });

    // ── 11) 主会话链路：preload/renderer 丢弃旧 sessionKey 与含坐标额外字段 ──
    await step('external-signal-renderer-stale-malformed-ignore', async () => {
      if (!win32 || !fgHelper) return { status: 'UNCOVERED', details: { reason: 'koffi/Win32 不可用' } };
      const interruptions = [];
      let success = null;
      let lastFailure = null;
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        await safeClearApproach();
        await placePetBottomLeft(primaryDisplay);
        await resetStash();
        await clearSignalCapture();
        const fresh = await readFreshRealElement();
        const el = fresh.el;
        if (!el?.spatialRect || !rectValid(el.spatialRect)) {
          lastFailure = { reason: '未取得 fixture Primary Action 真实 UIA 元素' };
          break;
        }
        const { target, dipRect, centerPhysical } = targetFromElement(el, primaryDisplay, `v79-t6-signals-renderer-${attempt}`);
        recordInputPoint(centerPhysical, 'renderer-validation-click');
        const guardInit = await ensureForegroundAndOwn(mainInfo.hwnd, centerPhysical);
        if (!guardInit.ok) { interruptions.push({ attempt, stage: 'activation', guardInit }); continue; }
        const clickLogBefore = readClickLogCount(clickLogPath);
        const res = await callPet('/pet/command', { action: 'approach', target: { action: 'set', target, roamingAllowed: false } });
        const looking = await waitEvent((e) =>
          e.snapshot?.phase === 'looking' && e.snapshot?.target?.targetId === target.targetId, 5_000, 'renderer-looking');
        const lookingGen = looking.generation ?? 0;
        const lookingSessionKey = `${looking.snapshot?.sessionId ?? ''}:${looking.snapshot?.epoch ?? ''}`;
        await sleep(420);
        const stillLooking = (ev) => Boolean(ev && ev.snapshot?.phase === 'looking' &&
          ev.snapshot?.target?.targetId === target.targetId && ev.snapshot?.sessionId === looking.snapshot?.sessionId &&
          ev.snapshot?.epoch === looking.snapshot?.epoch);
        // (a) 旧 sessionKey：preload 会转发，renderer 必须按当前 sessionKey 丢弃
        const injStale = await injectRawSignal({
          type: 'invalidation', sessionKey: 'v79-stale-session:99', reason: 'occluded',
        });
        await sleep(300);
        const evAfterStale = await mainEvent();
        // (b) 含坐标额外字段：preload 严格解析必须整条丢弃
        const injCoords = await injectRawSignal({
          type: 'invalidation', sessionKey: lookingSessionKey, reason: 'occluded',
          x: centerPhysical.x, y: centerPhysical.y,
        });
        await sleep(300);
        const evAfterCoords = await mainEvent();
        // (c) 非白名单 reason：preload 严格解析必须整条丢弃
        const injBadReason = await injectRawSignal({
          type: 'invalidation', sessionKey: lookingSessionKey, reason: 'expired',
        });
        await sleep(280);
        const evAfterBadReason = await mainEvent();
        const signalsBeforeReal = sanitizeSignalEntries(await readSignalCapture());
        // 随后真实点击：当前 session 链路仍正常
        const click = await guardedRealClick({ hwnd: mainInfo.hwnd, point: centerPhysical, restoreCursor: true, label: `renderer-real-click-${attempt}` });
        const stopped = await waitStopped(lookingGen, 'user-clicked-elsewhere', 4_000, `renderer-stop-${attempt}`);
        await sleep(120);
        const signalsAfter = sanitizeSignalEntries(await readSignalCapture());
        const clickLogAfter = readClickLogCount(clickLogPath);
        const afterInspect = await inspectExternalController();
        const fgAfterRaw = win32.fg();
        if (!stopped.matched && attempt < 2) {
          interruptions.push({
            attempt, stopReason: stopped.stopReason ?? null, timedOut: stopped.timedOut === true,
            injections: { injStale, injCoords, injBadReason },
          });
          await safeClearApproach();
          continue;
        }
        const checks = {
          commandOk: res.status === 200 && res.json?.ok === true,
          staleSessionKeyIgnored: injStale === true && stillLooking(evAfterStale),
          malformedExtraFieldsRejected: injCoords === true && stillLooking(evAfterCoords),
          invalidReasonRejected: injBadReason === true && stillLooking(evAfterBadReason),
          noSignalDeliveredForRejectedPayloads: signalsBeforeReal?.length === 0,
          realHookSignalStillWorks: click.sent === true && stopped.matched &&
            stopped.stopReason === 'user-clicked-elsewhere',
          payloadWhitelist: signalsAfter?.length === 1 && signalsAfter[0].whitelist === true &&
            signalsAfter[0].reason === 'user-clicked-elsewhere' && signalsAfter[0].sessionKey === lookingSessionKey,
          clickDelivered: clickLogAfter === clickLogBefore + 1,
          controllerInactiveAfter: afterInspect?.active === false && afterInspect?.hasBinding === false,
          foregroundRemainsFixture: fgAfterRaw === mainInfo.hwnd,
        };
        success = {
          attempts: attempt,
          externalInterruptions: interruptions,
          checks,
          targetRect: roundRect(dipRect),
          lookingSessionKey,
          injections: {
            staleOldSession: { sent: injStale, stillLooking: stillLooking(evAfterStale) },
            extraCoordinateFields: { sent: injCoords, stillLooking: stillLooking(evAfterCoords) },
            invalidReason: { sent: injBadReason, stillLooking: stillLooking(evAfterBadReason) },
          },
          signalsBeforeReal,
          signalsAfterReal: signalsAfter,
          stoppedEvent: summarizeEvent(stopped.event),
          clickDelivered: { sent: click.sent === true, before: clickLogBefore, after: clickLogAfter },
          afterInspect,
        };
        break;
      }
      if (!success) {
        return {
          status: interruptions.length ? 'UNCOVERED' : 'FAIL',
          details: {
            reason: interruptions.length ? '宿主/外部交互干扰了 renderer 校验测点；不放宽断言' : 'renderer 校验测点失败',
            lastFailure, interruptions,
          },
        };
      }
      observations.rendererValidation = success;
      return { status: Object.values(success.checks).every(Boolean) ? 'PASS' : 'FAIL', details: success };
    });

    // ── 12) game 外部源边界（无生产源；不伪造信号） ─────────────────────────
    await step('boundary-game-external-source', async () => {
      const scan = scanGameExternalBoundary();
      const capturedCurrent = sanitizeSignalEntries(await readSignalCapture());
      const captured = [...archivedProductSignals, ...capturedCurrent];
      const gateSignals = captured.filter((entry) => entry.type === 'gate').length;
      const violated = scan.productionGameSourcePresent || gateSignals > 0 ||
        !scan.sharedOnlyInvalidation || !scan.webStageMapsMeeting;
      return {
        status: violated ? 'FAIL' : 'UNCOVERED',
        details: {
          reason: violated
            ? '发现 game 生产源/伪造 gate 信号或契约核对失败'
            : '生产代码无 game 外部只读源（web 仅把既有 meeting 工作信号映射为门控，game 恒 false）；按契约不伪造 game gate 信号；本项为明确登记的边界，不冒充通过。',
          scan,
          observedCapturedSignals: captured.length,
          observedGateSignals: gateSignals,
          boundaryDeclared: true,
          noFakeSignals: gateSignals === 0,
        },
      };
    });

    // 汇总主进程 → preload 信号载荷（用于脱敏/坐标扫描与证据；跨 Phase 累积）
    const phaseASignalsNow = sanitizeSignalEntries(await readSignalCapture());
    if (phaseASignalsNow.length) archivedProductSignals.push(...phaseASignalsNow);
    signalPayloadSummary = {
      captured: [...archivedProductSignals],
      note: '仅统计主进程经 webContents.send("pet:approach-external-signal") 发出的真实挂钩信号；harness 注入的非法/旧 session 载荷直接走原始 send 且被 preload/renderer 丢弃，不计入产品信号。',
    };
    finalStats = await readStats();

    // ── 13) Phase A 清理 Electron（保留 Next dev 与 main fixture 供降级阶段复用） ──
    const phaseA = await cleanupRuntime({
      electron: resourceState?.electron,
      next: null,
      fixtureServer: null,
      ports: [DEBUG_PORT],
      electronPid: resourceState?.electron?.pid ?? null,
    });
    phaseACleanup = phaseA;
    resourceState = null;
    app = null;
    await sleep(500);

    // ── 14) Phase B：koffi 动态加载失败降级（全新隔离 Electron，仅本进程 Module._load 注入失败） ──
    try {
      const channelFile = path.join(dataRoot, 'computer-channel.json');
      if (existsSync(channelFile)) rmSync(channelFile, { force: true });
      const electron2 = await launchElectronTask7({
        dataRoot, userDataDir: degradedUserDataDir, rawDir, devUrl, debugPort: DEBUG_PORT,
        electronExe: tempElectronExe, label: 'v79-t6-t2-electron-degraded',
      });
      electronState2 = { ...electron2, phase: 'degraded' };
      logPaths.push(electron2.logPath);
      if (electron2.pid) rawSensitive.push({ label: 'electron2-pid', value: String(electron2.pid), numeric: true });
      app = electron2.app;
      await app.evaluate(task7MainPatch, Date.now());
      await setCapture({ captureWrites: true, captureStacks: true });
      koffiPatchInfo = await app.evaluate(() => {
        const tryGetModule = () => {
          try {
            if (typeof process.getBuiltinModule === 'function') {
              const mod = process.getBuiltinModule('module');
              if (mod) return { mod, via: 'process.getBuiltinModule' };
            }
          } catch { /* ignore */ }
          try {
            const mod = process.mainModule?.constructor;
            if (mod) return { mod, via: 'process.mainModule.constructor' };
          } catch { /* ignore */ }
          return { mod: null, via: null };
        };
        const got = tryGetModule();
        const Module = got.mod;
        if (!Module || typeof Module._load !== 'function') {
          return { ok: false, via: got.via, hasGetBuiltinModule: typeof process.getBuiltinModule };
        }
        const origLoad = Module._load;
        Module._load = function patchedLoad(request, _parent, _isMain) {
          if (request === 'koffi') {
            const err = new Error('T6-2 harness: simulated koffi load failure for isolated degraded electron');
            err.code = 'MODULE_NOT_FOUND';
            throw err;
          }
          return origLoad.apply(this, arguments);
        };
        globalThis.__t62KoffiPatch = { origLoad, installed: true };
        return { ok: true, via: got.via, patched: Module._load !== origLoad };
      });
      discovery = await waitForDiscovery(dataRoot, 90_000);
      await refreshGeometry();
      if (!primaryDisplay) throw new Error('降级阶段缺少显示器几何信息');
      probeSpyInstallInfo = await installProbeSpy();
      await step('external-signal-degraded-koffi-main-chain', async () => {
        const openRes = await callPet('/pet/command', { action: 'open', modelId: MODEL_ID });
        const found = await waitPetPage(app, 45_000);
        if (!found) throw new Error('降级阶段桌宠页面未就绪');
        await sleep(500);
        captureInstallInfo = await installSignalCapture();
        const controllerBefore = await inspectExternalController();
        await placePetBottomLeft(primaryDisplay);
        await clearSignalCapture();
        await clearProbeSpy();
        const fresh = await readFreshRealElement();
        const el = fresh.el;
        if (!el?.spatialRect || !rectValid(el.spatialRect)) {
          return { status: 'FAIL', details: { reason: '降级阶段未取得 fixture Primary Action UIA 元素' } };
        }
        const { target, dipRect, centerPhysical } = targetFromElement(el, primaryDisplay, 'v79-t6-signals-degraded-click');
        recordInputPoint(centerPhysical, 'degraded-click');
        const clickLogBefore = readClickLogCount(clickLogPath);
        const res = await callPet('/pet/command', { action: 'approach', target: { action: 'set', target, roamingAllowed: false } });
        const looking = await waitEvent((e) =>
          e.snapshot?.phase === 'looking' && e.snapshot?.target?.targetId === target.targetId, 5_000, 'degraded-looking');
        const lookingGen = looking.generation ?? 0;
        const activeInspect = await inspectExternalController();
        await resetStash();
        const stash = await stashActiveMonitor();
        await sleep(320);
        // 无钩子时真实点击不应被拦截或发信号；点击仍应送达 fixture
        const click = await guardedRealClick({ hwnd: mainInfo.hwnd, point: centerPhysical, restoreCursor: true, label: 'degraded-click' });
        await sleep(520);
        const stillEvent = await mainEvent();
        const clickLogAfter = readClickLogCount(clickLogPath);
        const signals = sanitizeSignalEntries(await readSignalCapture());
        const clearRes = await callPet('/pet/command', { action: 'approach', target: { action: 'clear' } });
        const stopped = await waitStopped(lookingGen, 'cleared', 4_000, 'degraded-clear');
        await sleep(160);
        const afterInspect = await inspectExternalController();
        const stashRead = await readStash();
        const checks = {
          moduleLoadPatchApplied: koffiPatchInfo?.ok === true && koffiPatchInfo?.patched === true,
          hookDegradedNoHandle: activeInspect?.active === true && activeInspect?.monitor?.hookPresent === false &&
            stash?.hadHook === false,
          degradedCodeLogged: Array.isArray(activeInspect?.loggedCodes) &&
            activeInspect.loggedCodes.includes('hook-nodebridge-unavailable'),
          monitorPollingScheduled: activeInspect?.monitor?.active === true && activeInspect?.monitor?.pollTimerPresent === true,
          mainChainApproachWorks: res.status === 200 && res.json?.ok === true &&
            looking.snapshot?.phase === 'looking',
          clickNotInterceptedNoSignal: click.sent === true && stillEvent?.snapshot?.phase === 'looking' &&
            stillEvent?.snapshot?.target?.targetId === target.targetId && signals.length === 0,
          clickDeliveredToFixture: clickLogAfter === clickLogBefore + 1,
          clearWorks: clearRes.status === 200 && clearRes.json?.ok === true && stopped.matched,
          controllerInactiveAfter: afterInspect?.active === false && afterInspect?.hasBinding === false,
          monitorCleanedWithoutHook: stashRead?.stopCalls === 0 && stashRead?.monitor?.active === false &&
            stashRead?.monitor?.hookNull === true && stashRead?.monitor?.pollTimerNull === true,
        };
        const details = {
          checks,
          koffiPatchInfo,
          controllerBefore,
          openCommand: { status: openRes.status, ok: openRes.json?.ok ?? false },
          captureInstallInfo,
          probeSpyInstallInfo,
          activeInspect, afterInspect, stash, stashRead,
          lookingEvent: summarizeEvent(looking),
          stillEvent: summarizeEvent(stillEvent),
          stoppedEvent: summarizeEvent(stopped.event),
          signals,
          click: { sent: click.sent === true, guard: click.guard ?? null },
          clickLog: { before: clickLogBefore, after: clickLogAfter },
          targetRect: roundRect(dipRect),
        };
        observations.degradedMainChain = details;
        return { status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL', details };
      });

      // 清空探测计数后，关闭 fixture 触发轮询探针 → window-closed
      await step('external-signal-degraded-koffi-poll-window-closed', async () => {
        await safeClearApproach();
        await clearSignalCapture();
        await clearProbeSpy();
        await resetStash();
        await placePetBottomLeft(primaryDisplay);
        const fresh = await readFreshRealElement();
        const el = fresh.el;
        if (!el?.spatialRect || !rectValid(el.spatialRect)) {
          return { status: 'FAIL', details: { reason: '降级轮询阶段未取得 fixture Primary Action UIA 元素' } };
        }
        const { target, dipRect } = targetFromElement(el, primaryDisplay, 'v79-t6-signals-degraded-close');
        const res = await callPet('/pet/command', { action: 'approach', target: { action: 'set', target, roamingAllowed: false } });
        const looking = await waitEvent((e) =>
          e.snapshot?.phase === 'looking' && e.snapshot?.target?.targetId === target.targetId, 5_000, 'degraded-close-looking');
        const lookingGen = looking.generation ?? 0;
        const lookingSessionKey = `${looking.snapshot?.sessionId ?? ''}:${looking.snapshot?.epoch ?? ''}`;
        const activeInspect = await inspectExternalController();
        const stash = await stashActiveMonitor();
        await sleep(220);
        const closeAt = Date.now();
        const closeByMessage = win32.postClose(mainInfo.hwnd);
        const closeDeadline = Date.now() + 5_000;
        let fixtureExited = false;
        while (Date.now() < closeDeadline) {
          if (fixtureMain?.exited || !pidAlive(fixturePid)) { fixtureExited = true; break; }
          await sleep(120);
        }
        fixtureMainExit = {
          closedByMessage: closeByMessage,
          exited: fixtureExited,
          aliveAfter: Boolean(fixturePid && pidAlive(fixturePid)),
          elapsedMs: Date.now() - closeAt,
          closedIn: 'external-signal-degraded-koffi-poll-window-closed',
        };
        if (fixtureExited) {
          fixtureMain = null;
          mainInfo = null;
        }
        const stopped = await waitStopped(lookingGen, 'window-closed', 30_000, 'degraded-window-closed');
        const stopAt = Date.now();
        await sleep(160);
        const signals = sanitizeSignalEntries(await readSignalCapture());
        const probeSpy = await readProbeSpy();
        const afterInspect = await inspectExternalController();
        const stashRead = await readStash();
        const probeCalls = probeSpy?.calls ?? [];
        const checks = {
          commandOk: res.status === 200 && res.json?.ok === true,
          fixtureClosedByOwnMessage: closeByMessage === true && fixtureExited === true && fixtureMainExit?.aliveAfter === false,
          hookAbsentDuringDegradedSession: activeInspect?.active === true && activeInspect?.monitor?.hookPresent === false,
          stoppedByWindowClosed: stopped.matched && stopped.stopReason === 'window-closed',
          signalPayloadWhitelist: signals.length === 1 && signals[0].whitelist === true &&
            signals[0].reason === 'window-closed' && signals[0].sessionKey === lookingSessionKey,
          pollingProbeCalledAtLeastTwice: probeCalls.length >= 2 && probeCalls.every((c) => c.phase === 'pre-arrival'),
          controllerInactiveAfter: afterInspect?.active === false && afterInspect?.hasBinding === false,
          monitorCleanedWithoutHook: stashRead?.stopCalls === 0 && stashRead?.monitor?.active === false &&
            stashRead?.monitor?.hookNull === true && stashRead?.monitor?.pollTimerNull === true,
        };
        const details = {
          checks,
          elapsedFromCloseMs: stopAt - closeAt,
          probeCalls: probeCalls.map((c) => ({ at: c.at, phase: c.phase, sessionId: c.sessionId })),
          probeTimestampsRelativeMs: probeCalls.length ? probeCalls.map((c) => c.at - probeCalls[0].at) : [],
          fixtureMainExit,
          lookingEvent: summarizeEvent(looking),
          stoppedEvent: summarizeEvent(stopped.event),
          signals,
          activeInspect, afterInspect, stash, stashRead,
          targetRect: roundRect(dipRect),
        };
        observations.degradedPollWindowClosed = details;
        return { status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL', details };
      });

      // 归档降级阶段（当前日志）产品信号，随后恢复模块加载补丁并关闭
      try {
        const degradedSignalsNow = sanitizeSignalEntries(await readSignalCapture());
        if (degradedSignalsNow.length) archivedProductSignals.push(...degradedSignalsNow);
      } catch { /* ignore */ }
      // 恢复主进程模块加载补丁（仅本隔离进程；即将关闭）
      await app.evaluate(() => {
        const patch = globalThis.__t62KoffiPatch;
        if (patch?.installed && patch.origLoad) {
          const Module = (typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('module') : null) ||
            process.mainModule?.constructor;
          if (Module) Module._load = patch.origLoad;
        }
        return true;
      });

      // Phase B 清理（关闭 Electron2 + Next + 端口）
      phaseBCleanup = await cleanupRuntime({
        electron: electronState2,
        next: nextResource,
        fixtureServer: null,
        ports,
        electronPid: electronState2?.pid ?? null,
      });
      electronState2 = null;
      nextResource = null;
      app = null;
    } catch (error) {
      // 降级阶段阻塞：记录 findings，稍后在 cleanup 中兜底
      findings.push({ id: 'degraded-stage-error', severity: 'high', message: sanitizeError(error) });
      record('degraded-koffi-stage', 'FAIL', { stageError: sanitizeError(error) });
    }

    // 兜底：若 Phase B 未成功清理，继续清理残留资源
    if (electronState2 || nextResource) {
      try {
        phaseBCleanup = await cleanupRuntime({
          electron: electronState2,
          next: nextResource,
          fixtureServer: null,
          ports,
          electronPid: electronState2?.pid ?? null,
        });
      } catch (error) {
        phaseBCleanup = { error: sanitizeError(error) };
      }
      electronState2 = null;
      nextResource = null;
      app = null;
    }
    // 兜底关闭残留 fixture
    if (fixtureMain) {
      const cleanupMain = await closeFixture(fixtureMain, mainInfo, win32);
      fixtureMainExit = { ...(fixtureMainExit ?? {}), fallbackCleanup: cleanupMain, aliveAfter: cleanupMain.aliveAfter };
      fixtureMain = null;
    }
    if (fixtureBlocker) {
      const cleanupBlocker = await closeFixture(fixtureBlocker, blockerInfo, win32);
      observations.blockerCleanup = observations.blockerCleanup ?? cleanupBlocker;
      fixtureBlocker = null;
    }
    if (fixtureVirtual) {
      const cleanupVirtual = await closeFixture(fixtureVirtual, virtualInfo, win32);
      observations.virtualFixtureCleanup = observations.virtualFixtureCleanup ?? cleanupVirtual;
      fixtureVirtual = null;
    }

    signalPayloadSummary = {
      captured: [...archivedProductSignals],
      note: signalPayloadSummary?.note ?? '仅统计主进程经 webContents.send("pet:approach-external-signal") 发出的真实挂钩信号；harness 注入的非法/旧 session 载荷直接走原始 send 且被 preload/renderer 丢弃，不计入产品信号。',
    };

    // ── 15) 主进程日志扫描：无点击/滚轮坐标与目标文本/内容 ────────────────────
    await step('external-signal-no-coordinate-content-logging', async () => {
      const logs = logPaths.map((logPath) => ({
        label: path.basename(logPath),
        exists: existsSync(logPath),
        bytes: existsSync(logPath) ? readFileSync(logPath).length : 0,
        text: existsSync(logPath) ? readFileSync(logPath, 'utf8') : '',
      }));
      const coordinateFindings = [];
      for (const log of logs) {
        if (!log.text) continue;
        for (const point of inputPoints) {
          const x = String(point.x);
          const y = String(point.y);
          const patterns = [
            new RegExp(`(?:^|[^0-9])${escapeRegExp(x)}[^0-9]{1,24}${escapeRegExp(y)}(?:[^0-9]|$)`),
            new RegExp(`(?:^|[^0-9])${escapeRegExp(y)}[^0-9]{1,24}${escapeRegExp(x)}(?:[^0-9]|$)`),
          ];
          if (patterns.some((pattern) => pattern.test(log.text))) {
            coordinateFindings.push({ log: log.label, pointKey: point.key });
          }
        }
      }
      const contentNeedles = [
        MAIN_TITLE, VIRTUAL_TITLE, BLOCKER_TITLE, 'Primary Action', 'fixture editable text',
        'Fixture Virtual Item 000', 'Fixture Virtual Item',
      ];
      const contentFindings = [];
      for (const log of logs) {
        if (!log.text) continue;
        for (const needle of contentNeedles) {
          if (log.text.includes(needle)) contentFindings.push({ log: log.label, needle });
        }
      }
      const payloads = signalPayloadSummary?.captured ?? [];
      const payloadsWhitelisted = payloads.length > 0 && payloads.every((entry) =>
        entry.whitelist === true && entry.nonStringKeys.length === 0 &&
        entry.keys.length === SIGNAL_KEYS.length && SIGNAL_KEYS.every((key) => entry.keys.includes(key)));
      const noCoordinateFields = payloads.every((entry) =>
        !entry.keys.some((key) => /^(?:x|y|pos|cursor|point|key|text|title|path|handle|pid)$/i.test(key)));
      const logsByLabel = logs.map((log) => ({ label: log.label, exists: log.exists, bytes: log.bytes }));
      const passed = logs.every((log) => log.exists) &&
        coordinateFindings.length === 0 && contentFindings.length === 0 &&
        payloadsWhitelisted && noCoordinateFields;
      return {
        status: passed ? 'PASS' : 'FAIL',
        details: {
          logs: logsByLabel,
          inputPointsScanned: inputPoints.map((p) => ({ key: p.key, label: p.label })),
          coordinateFindings,
          contentNeedlesScanned: contentNeedles.length,
          contentFindings,
          payloadSummary: {
            totalProductSignals: payloads.length,
            allWhitelisted: payloadsWhitelisted,
            noCoordinateOrContentFields: noCoordinateFields,
            keysObserved: [...new Set(payloads.map((entry) => entry.keys.join('|')))],
            reasonsObserved: payloads.reduce((acc, entry) => {
              const key = String(entry.reason);
              acc[key] = (acc[key] ?? 0) + 1;
              return acc;
            }, {}),
          },
        },
      };
    });

    // ── 16) 只读路由与写路由计数 ─────────────────────────────────────────────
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
          note: '桌面控制通道仅调用只读 /displays/list、/windows/list、/uia/list；桌宠命令仅 /pet/status 与 /pet/command 白名单；未调用 focus/mouse/keyboard/appLaunch/browser* 写路由（真实点击/滚轮由 harness Win32 对自有 fixture 执行，不经过桌面控制通道）。',
        },
      };
    });

    // ── 17) 清理确认 ────────────────────────────────────────────────────────
    cleanupEvidence = {
      phaseA: phaseACleanup,
      phaseB: phaseBCleanup,
      fixtureMainExit,
      blockerCleanup: observations.blockerCleanup ?? null,
      virtualFixtureCleanup: observations.virtualFixtureCleanup ?? null,
      allPortsFree: Boolean(phaseACleanup?.allPortsFree && phaseBCleanup?.allPortsFree),
      electronProcessAlive: Boolean(phaseACleanup?.electronProcessAlive || phaseBCleanup?.electronProcessAlive),
    };
    await step('cleanup-resources-released', async () => {
      const checksCleanup = {
        phaseAElectronCloseOk: phaseACleanup?.steps?.electronClose === 'ok',
        phaseAElectronProcessAliveFalse: phaseACleanup?.electronProcessAlive === false,
        phaseADebugPortFree: phaseACleanup?.portStates?.[String(DEBUG_PORT)] === 'free',
        phaseBElectronCloseOk: phaseBCleanup?.steps?.electronClose === 'ok',
        phaseBElectronProcessAliveFalse: phaseBCleanup?.electronProcessAlive === false,
        phaseBNextStopOk: phaseBCleanup?.steps?.nextStop === 'ok',
        allPortsFree: cleanupEvidence.allPortsFree === true,
        fixtureMainNotAlive: fixtureMainExit ? fixtureMainExit.aliveAfter === false : true,
        blockerNotAlive: (observations.blockerCleanup?.aliveAfter ?? false) === false,
        virtualFixtureNotAlive: (observations.virtualFixtureCleanup?.aliveAfter ?? false) === false,
      };
      return { status: Object.values(checksCleanup).every(Boolean) ? 'PASS' : 'FAIL', details: { checks: checksCleanup, cleanup: cleanupEvidence } };
    });

    // 汇总前台/焦点记录
    const productForegroundSteal = foregroundRecords.some((r) => r.beforeKind === 'pet' || r.afterKind === 'pet');
    observations.foregroundStability = {
      records: foregroundRecords,
      productForegroundSteal,
      externalInterferenceRecords: foregroundRecords.filter((r) => r.beforeKind === 'other' || r.afterKind === 'other').length,
    };
    observations.writeStats = summarizeStats(finalStats);
    observations.inputCounts = { ...inputCounts, inputPoints };
    observations.routeCalls = routeLog;
    observations.mouseHookStatic = scanMouseHookStatic();
    observations.rawTiming = rawTiming;

    notes.push('隔离运行时：独立 Next dev 42357 / Electron CDP 43157 / data、user-data 与 degraded user-data 均位于 D:/caches/temp/wbfm-v79-task6-signals；未改 hosts/依赖/ACL/系统环境；沿用复制 Electron 二进制到隔离临时目录启动。');
    notes.push('只读边界：桌面控制通道只调用 /displays/list、/windows/list、/uia/list；桌宠只调用 /pet/status 与 /pet/command 白名单（真实 pet Bearer）；未调用任何写/激活/输入路由；真实点击/滚轮由 harness Win32 仅对自有 WPF fixture 执行并在发送前核对前台与 WindowFromPoint 命中。');
    notes.push('真实输入与探针：点击别处/桌宠内命中/遮挡/滚动均由真实 Win32 mouse_event 与真实产品 WH_MOUSE_LL 钩子/只读 reobserve 驱动；遮挡通过自有 topmost blocker 覆盖 fixture 并由真实 /uia/list 遮挡命中（WindowFromPoint）与轮询确认；滚动通过自有 WPF 虚拟列表真实滚轮滚动使 ListItem 移动/消失触发 scroll-gone；未操作用户应用或读取用户文件。');
    notes.push('250ms 节流：在隔离 Electron 主进程实例化生产 ApproachExternalSignalsController（同一构造器）进行独立测点：真实 koffi 钩子 + 真实 Win32 点击/滚轮 + 真实 Date.now 时钟；探针为受控确定性实现（返回 target-not-found → scroll-gone）以保证窗口内/窗口后可重复测量，真实 reobserve 链路由遮挡/滚动测点独立验证。');
    notes.push('koffi 失败降级：Phase B 为全新隔离 Electron 进程，在本进程 Module._load 仅对 "koffi" 动态加载注入失败（不改依赖/环境）；验证控制器 logged 捕获 hook-nodebridge-unavailable、monitor 无钩子但轮询探针可用、真实点击不误报、关闭 fixture 后 2 次轮询确认 window-closed 取消会话，主链路（open/set/clear/close）仍可用；真实系统权限拒绝（SetWindowsHookEx 被拒）未单独强制，其降级分支与 koffi 加载失败同属 hook-unavailable/轮询降级路径，已由控制器单测覆盖。');
    notes.push('不监听键盘：未向系统注入真实键盘输入（避免影响宿主/用户应用）；对产品源码与编译主进程 bundle 作静态扫描：唯一 SetWindowsHookExW 调用为 WH_MOUSE_LL=14，无 WH_KEYBOARD*/键盘 API，回调仅区分白名单 click/wheel 消息。');
    notes.push('game 外部源：生产无 game 外部只读源，不伪造 gate 信号；web 仅将既有 meeting 工作信号映射为门控（game 恒 false）；已登记为边界 UNCOVERED。');
    notes.push('证据仅保留合成 fixture 名称、矩形/代际/计数、时序与句柄/PID/token 摘要；未保存原始 HWND、PID、pet token 或本地路径；脱敏扫描结果见 redaction。');

    const cleanupNow = cleanupEvidence;
    const failures = checks.filter((c) => c.status === 'FAIL');
    const uncovered = checks.filter((c) => c.status === 'UNCOVERED');
    const blocked = checks.filter((c) => c.status === 'BLOCKED');
    const evidence = {
      schema: '7.9-task6-signals-matrix-evidence-v1',
      task: 'v7.9 Task 6 T6-2',
      capturedAt: new Date().toISOString(),
      startedAt,
      script: 'scripts/avatar/v79-task6-signals-matrix.mjs',
      fixtureScript: 'scripts/avatar/v79-task2-uia-fixture.ps1',
      runCommand: 'node scripts/avatar/v79-task6-signals-matrix.mjs',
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
        electron: electronEnvForEvidence?.version ?? null,
        isPackaged: electronEnvForEvidence?.isPackaged ?? null,
        fixtureKind: 'powershell-wpf-standard-controls',
        fixtureTitleSynthetic: MAIN_TITLE,
        fixtureVirtualTitleSynthetic: VIRTUAL_TITLE,
        fixtureBlockerTitleSynthetic: BLOCKER_TITLE,
        fixturePidDigest: digestPid(fixturePid),
        modelId: MODEL_ID,
        displayCount: displays.length,
        geometryVersion: geometry?.geometryVersion ?? null,
        displays: displays.map((d) => ({
          displayId: d.displayId, isPrimary: d.isPrimary, scaleFactor: d.scaleFactor,
          boundsDip: d.boundsDip, boundsPhysical: d.boundsPhysical,
          workAreaPhysical: d.workAreaPhysical, geometryVersion: d.geometryVersion,
        })),
        localHour: new Date().getHours(),
        dataRootLabel: 'D:/caches/temp/wbfm-v79-task6-signals/data',
        rawDirLabel: 'D:/caches/temp/wbfm-v79-task6-signals',
        desktopDistNote: '由本轮运行前 pnpm --filter @wbfm/shared build 与 pnpm --filter @wbfm/desktop build 更新的 ignored dist',
        degradedPhase: {
          moduleLoadPatch: koffiPatchInfo,
        },
      },
      ports: { nextDev: DEV_PORT, electronDebug: DEBUG_PORT },
      isolation: {
        dataRootLabel: 'D:/caches/temp/wbfm-v79-task6-signals/data',
        userDataLabel: 'D:/caches/temp/wbfm-v79-task6-signals/user-data',
        degradedUserDataLabel: 'D:/caches/temp/wbfm-v79-task6-signals/user-data-degraded',
        rawDirLabel: 'D:/caches/temp/wbfm-v79-task6-signals',
        tempElectronCopyDirLabel: 'D:/caches/temp/wbfm-v79-task6-signals/electron-dist',
        hostResolverRulesUsed: false,
        hostsOrEnvModified: false,
        aclOrDepsModified: false,
        petEndpointTokenRedacted: true,
        launchMode: 'direct (no WBFM_SANDBOX_HOST; isolated cwd rawDir)',
      },
      observations: {
        ...observations,
        signalPayloadSummary,
      },
      cleanup: cleanupNow,
      failures,
      uncovered,
      blockers: [],
      findings,
      notes,
    };
    // 机器脱敏扫描（token/原始 HWND/PID/canary/本地用户路径）
    const preRedactionJson = JSON.stringify(evidence);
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
        message: '证据脱敏扫描失败（原始句柄/PID/token/本地用户路径检出）。',
      });
    }
    await writeFile(path.join(rawDir, 'task6-signals-raw-details.json'), `${JSON.stringify({
      checks, observations,
    }, null, 2)}\n`, 'utf8');
    await mkdir(path.dirname(outPath), { recursive: true });
    await writeFile(outPath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify({
      outPath, passed: evidence.passed, status: evidence.status, summary: evidence.summary,
      failures: evidence.failures.map((f) => ({ id: f.id, error: f.error ?? null })),
      uncovered: evidence.uncovered.map((u) => u.id),
      redaction: { passed: redaction.passed, rawFindings: rawChecks.filter((r) => r.present) },
      cleanup: cleanupNow,
    }, null, 2));
    if (evidence.failures.length) process.exitCode = 1;
  } catch (error) {
    const message = sanitizeError(error);
    findings.push({ stage: 'task6-t2-run', severity: 'blocker', message });
    const cleanupNow = await (async () => {
      if (fixtureMain) {
        try { fixtureMainExit = { ...(fixtureMainExit ?? {}), fallbackCleanup: await closeFixture(fixtureMain, mainInfo, win32) }; } catch { /* ignore */ }
        fixtureMain = null;
      }
      if (fixtureBlocker) {
        try { observations.blockerCleanup = observations.blockerCleanup ?? await closeFixture(fixtureBlocker, blockerInfo, win32); } catch { /* ignore */ }
        fixtureBlocker = null;
      }
      if (fixtureVirtual) {
        try { observations.virtualFixtureCleanup = observations.virtualFixtureCleanup ?? await closeFixture(fixtureVirtual, virtualInfo, win32); } catch { /* ignore */ }
        fixtureVirtual = null;
      }
      let out = null;
      if (resourceState) {
        try {
          out = await cleanupRuntime({
            electron: resourceState.electron,
            next: resourceState.next,
            fixtureServer: null,
            ports,
            electronPid: resourceState.electron?.pid ?? null,
          });
        } catch (cleanupError) { out = { error: sanitizeError(cleanupError) }; }
        resourceState = null;
      } else if (electronState2 || nextResource) {
        try {
          out = await cleanupRuntime({
            electron: electronState2,
            next: nextResource,
            fixtureServer: null,
            ports,
            electronPid: electronState2?.pid ?? null,
          });
        } catch (cleanupError) { out = { error: sanitizeError(cleanupError) }; }
      }
      return out;
    })();
    cleanupEvidence = cleanupNow;
    const failures = checks.filter((c) => c.status === 'FAIL');
    const uncovered = checks.filter((c) => c.status === 'UNCOVERED');
    const evidence = {
      schema: '7.9-task6-signals-matrix-evidence-v1',
      task: 'v7.9 Task 6 T6-2',
      capturedAt: new Date().toISOString(),
      startedAt,
      script: 'scripts/avatar/v79-task6-signals-matrix.mjs',
      fixtureScript: 'scripts/avatar/v79-task2-uia-fixture.ps1',
      runCommand: 'node scripts/avatar/v79-task6-signals-matrix.mjs',
      repoHeadAtStart: currentHeadShort(),
      passed: false,
      status: /端口已被占用/.test(message) ? 'blocked-port-busy' : 'blocked',
      summary: {
        total: checks.length,
        passed: checks.filter((c) => c.status === 'PASS').length,
        failed: failures.length,
        uncovered: uncovered.length,
        blocked: 0,
      },
      matrix: checks,
      environment: {
        os: os.platform(),
        osRelease: os.release(),
        node: process.version,
        electron: null,
        fixtureKind: 'powershell-wpf-standard-controls',
        fixtureTitleSynthetic: MAIN_TITLE,
        modelId: MODEL_ID,
        dataRootLabel: 'D:/caches/temp/wbfm-v79-task6-signals/data',
        rawDirLabel: 'D:/caches/temp/wbfm-v79-task6-signals',
      },
      ports: { nextDev: DEV_PORT, electronDebug: DEBUG_PORT },
      observations,
      cleanup: cleanupNow,
      failures,
      uncovered,
      blockers: [{ stage: 'task6-t2-run', message }],
      findings,
      notes: ['真机流程未完整执行；详见 blockers/cleanup。未伪造任何 PASS 数据。'],
    };
    await mkdir(path.dirname(outPath), { recursive: true });
    await writeFile(outPath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify({ outPath, status: evidence.status, blockers: evidence.blockers, cleanup: cleanupNow }, null, 2));
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error('[v79-t6-t2] fatal:', sanitizeError(error));
  process.exitCode = 1;
});
