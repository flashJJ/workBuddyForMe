#!/usr/bin/env node
/**
 * v7.9 Task 7 AC-5 扩展真机验收矩阵：
 * 1) 真实 WPF fixture 多位置（高处/中部/底部/左边缘/右侧高处）真实只读观察 + 规范化 + approach 移动/指示 + 不覆盖目标中心；
 * 2) 遮挡/非前台/关闭：真实只读观察、tsx 加载产品 WindowUiaObservationProvider 复核、平台标记不可信目标零移动/降级；
 * 3) 渲染层真实操作：CDP Input.dispatchMouseEvent 点击 pet 窗口内取消/重选/确认按钮，核对主进程会话/清理/0 写/不复活；
 * 4) 前台/焦点/只读边界：前台句柄摘要不变、pet 未聚焦、写路由调用 0；
 * 5) 清理与脱敏：allPortsFree/electronProcessAlive/fixtureProcessAlive/blockerProcessAlive 与脱敏扫描。
 *
 * 隔离运行：独立 Next dev 42351 / Electron CDP 43151 / 数据根 D:/caches/temp/wbfm-v79-task7-ac5/data；
 * 不改 hosts/依赖/ACL/系统环境；不操作用户应用。
 *
 * 边界：
 * - 桌面控制通道只调用只读路由 /displays/list、/windows/list、/uia/list；
 * - 桌宠命令只走 /pet/command 白名单（真实 pet Bearer，等价 MCP pet_approach 映射路径）；
 * - 不调用 /windows/focus、/input/*、/app/launch、/browser/* 等写/激活路由；
 * - 临时 WPF fixture/blocker 由本脚本启动/关闭；Win32 只安排自有 fixture/blocker/自有 pet 工装窗口；
 * - 渲染层点击仅通过 CDP Input.dispatchMouseEvent 注入到 pet 窗口自身页面坐标（非 OS 硬件点击、不向目标应用发送输入）；
 * - 证据仅保留脱敏摘要（句柄/PID/token/用户路径均不落盘）。
 *
 * 用法（运行前先 pnpm --filter @wbfm/shared build 与 pnpm --filter @wbfm/desktop build）：
 *   node scripts/avatar/v79-task7-ac5-matrix.mjs
 *     [--out=docs/plan/archive/v7/v7.9/evidence/task7-ac5-matrix-20261218.json]
 *     [--raw-dir=D:/caches/temp/wbfm-v79-task7-ac5]
 */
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

const DEV_PORT = 42351;
const DEBUG_PORT = 43151;
const DEFAULT_RAW_DIR = 'D:/caches/temp/wbfm-v79-task7-ac5';
const DEFAULT_OUT = 'docs/plan/archive/v7/v7.9/evidence/task7-ac5-matrix-20261218.json';
const FIXTURE_SCRIPT = path.join(REPO_ROOT, 'scripts', 'avatar', 'v79-task2-uia-fixture.ps1');
function currentHeadShort() {
  try {
    const out = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true });
    return out.status === 0 ? String(out.stdout).trim() : null;
  } catch { return null; }
}
const TSX_CLI = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const MAIN_TITLE = 'WBFM V79 Task2 UIA Fixture';
const BLOCKER_TITLE = 'WBFM V79 Task7 AC5 Occluder';
const MODEL_ID = 'vrm:builtin:feibi';
const APPROACH_TOLERANCE_DIP = 4;
const PROVIDER_TTL_MS = 30_000;
const READ_ONLY_CHANNEL_ROUTES = new Set(['/displays/list', '/windows/list', '/uia/list']);
const PET_ROUTES = new Set(['/pet/status', '/pet/command']);
const FORBIDDEN_ROUTES = new Set([
  '/windows/focus', '/input/mouse-move', '/input/mouse-click', '/input/mouse-scroll',
  '/input/keyboard-type', '/input/keyboard-press', '/app/launch',
  '/browser/open', '/browser/read', '/browser/snapshot', '/browser/click', '/browser/type', '/browser/close',
  '/screen/snapshot',
]);
const EXPIRY_REASONS = new Set(['target-expired', 'expired']);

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
function sessionKeyMatches(sessionKey, snapshot) {
  if (!sessionKey || !snapshot?.sessionId || !Number.isInteger(snapshot?.epoch)) return false;
  const base = `${snapshot.sessionId}:${snapshot.epoch}`;
  return sessionKey === base || String(sessionKey).startsWith(`${base}:`);
}
function validSpatialRectPhysical(spatialRect, displayIds, geometryVersion) {
  return Boolean(spatialRect && spatialRect.space === 'physicalGlobal' &&
    displayIds.has(spatialRect.displayId) && spatialRect.geometryVersion === geometryVersion &&
    rectValid(spatialRect));
}
function powershellExe() {
  return `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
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
    const ShowWindow = user32.func('int __stdcall ShowWindow(uintptr_t h, int cmd)');
    const SetWindowPos = user32.func('bool __stdcall SetWindowPos(uintptr_t h, intptr_t after, int x, int y, int cx, int cy, uint flags)');
    const SetForegroundWindow = user32.func('bool __stdcall SetForegroundWindow(uintptr_t h)');
    const PostMessageW = user32.func('bool __stdcall PostMessageW(uintptr_t h, uint msg, uintptr_t w, intptr_t l)');
    const GetWindowRect = user32.func('bool __stdcall GetWindowRect(uintptr_t h, _Out_ int32_t* rect)');
    const GetAncestor = user32.func('uintptr_t __stdcall GetAncestor(uintptr_t h, uint flags)');
    const BringWindowToTop = user32.func('bool __stdcall BringWindowToTop(uintptr_t h)');
    const AttachThreadInput = user32.func('bool __stdcall AttachThreadInput(uint32_t attach, uint32_t attachTo, bool on)');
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
      WM_CLOSE: 0x0010,
      WM_SYSCOMMAND: 0x0112,
      SC_MINIMIZE: 0xF020,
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
      showWindow: (h, cmd) => ShowWindow(h, cmd) !== 0,
      setPos: (h, after, x, y, cx, cy, flags) => Boolean(SetWindowPos(h, after, x, y, cx, cy, flags)),
      setForeground: (h) => Boolean(SetForegroundWindow(h)),
      bringToTop: (h) => Boolean(BringWindowToTop(h)),
      switchToWindow: (h) => { try { SwitchToThisWindow(h, true); } catch { /* ignore */ } },
      postClose: (h) => Boolean(PostMessageW(h, 0x0010, 0, 0)),
      sendSysCommand: (h, cmd) => Boolean(PostMessageW(h, 0x0112, cmd, 0)),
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
  } catch (error) {
    console.error('[v79-t7-ac5] loadWin32 failed:', String(error?.message ?? error));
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
  const t = s.target ?? null;
  const targetSummary = t ? {
    targetId: t.targetId ?? null,
    observationGeneration: t.observationGeneration ?? null,
    providerIdentity: t.providerIdentity ? {
      provider: t.providerIdentity.provider ?? null,
      windowHandleDigest: digestHandle(t.providerIdentity.windowHandle),
      processIdDigest: digestPid(t.providerIdentity.processId),
      uiaPathDigest: digestText(t.providerIdentity.uiaPath),
      runId: t.providerIdentity.runId ?? undefined,
    } : null,
    kind: t.kind ?? null,
    verificationState: t.verificationState ?? null,
    actionable: t.actionable ?? null,
    confidence: t.confidence ?? null,
    targetRect: t.targetRect ?? null,
    approachAnchor: t.approachAnchor ?? null,
    observedAt: t.observedAt ?? null,
    expiresAt: t.expiresAt ?? null,
  } : null;
  return {
    windowGeneration: ev.windowGeneration ?? null,
    geometryVersion: ev.geometryVersion ?? null,
    generation: ev.generation ?? null,
    display: ev.display ? { displayId: ev.display.displayId, geometryVersion: ev.display.geometryVersion, scaleFactor: ev.display.scaleFactor } : null,
    snapshot: {
      phase: s.phase ?? null,
      epoch: s.epoch ?? null,
      sessionId: s.sessionId ?? null,
      activityId: s.activityId ?? null,
      stopReason: s.stopReason ?? null,
      movementId: s.movementId ?? null,
      windowGeneration: s.windowGeneration ?? null,
      target: targetSummary,
      plan: s.plan ? {
        status: s.plan.status ?? null,
        reason: s.plan.reason ?? null,
        anchor: s.plan.anchor ?? null,
        movement: s.plan.movement ?? null,
        gaze: s.plan.gaze ?? null,
      } : null,
      indication: s.indication ? {
        targetId: s.indication.targetId,
        observationGeneration: s.indication.observationGeneration,
        epoch: s.indication.epoch,
        sessionId: s.indication.sessionId,
        anchor: s.indication.anchor,
        gaze: s.indication.gaze,
      } : null,
      lastPosition: s.lastPosition ?? null,
      intents: Array.isArray(s.intents)
        ? s.intents.map((i) => ({ kind: i.kind, channels: i.channels, movementId: i.movementId ?? null, windowGeneration: i.windowGeneration ?? null }))
        : [],
    },
    decision: ev.decision ? {
      outcome: ev.decision.outcome ?? null,
      accepted: ev.decision.accepted ?? null,
      phase: ev.decision.phase ?? null,
      reason: ev.decision.reason ?? null,
      epoch: ev.decision.epoch ?? null,
      sessionId: ev.decision.sessionId ?? null,
      targetId: ev.decision.targetId ?? null,
      observationGeneration: ev.decision.observationGeneration ?? null,
      movementId: ev.decision.movementId ?? null,
      windowGeneration: ev.decision.windowGeneration ?? null,
      planStatus: ev.decision.plan?.status ?? null,
      anchor: ev.decision.plan?.anchor ?? null,
    } : null,
  };
}

function summarizeRendererEvents(events) {
  if (!Array.isArray(events)) return [];
  return events.slice(-80).map((e) => ({
    generation: e.generation ?? null,
    phase: e.phase ?? null,
    sessionId: e.sessionId ?? null,
    epoch: e.epoch ?? null,
    stopReason: e.stopReason ?? null,
    decisionOutcome: e.decisionOutcome ?? null,
    decisionReason: e.decisionReason ?? null,
    movementId: e.movementId ?? null,
    windowGeneration: e.windowGeneration ?? null,
  }));
}

function summarizeTarget(t) {
  if (!t) return null;
  return {
    targetId: t.targetId ?? null,
    observationGeneration: t.observationGeneration ?? null,
    kind: t.kind ?? null,
    verificationState: t.verificationState ?? null,
    actionable: t.actionable ?? null,
    confidence: t.confidence ?? null,
    targetRect: t.targetRect ?? null,
    approachAnchor: t.approachAnchor ?? null,
    observedAt: t.observedAt ?? null,
    expiresAt: t.expiresAt ?? null,
    providerIdentity: t.providerIdentity ? {
      provider: t.providerIdentity.provider ?? null,
      windowHandleDigest: digestHandle(t.providerIdentity.windowHandle),
      processIdDigest: digestPid(t.providerIdentity.processId),
      uiaPathDigest: digestText(t.providerIdentity.uiaPath),
    } : null,
  };
}

function predictApproachAnchor(targetRect, workAreaDip, petSize) {
  const margin = 8;
  const clearance = 32;
  const gap = Math.max(24, clearance);
  const area = {
    x: workAreaDip.x + margin, y: workAreaDip.y,
    width: Math.max(0, workAreaDip.width - margin * 2), height: workAreaDip.height,
  };
  const baseY = area.y + area.height - gap;
  const width = petSize.width;
  const height = petSize.height;
  if (!(width > 0 && height > 0) || width > area.width || height > area.height) return { status: 'unavailable', anchor: null };
  if (baseY - height < area.y) return { status: 'look_in_place', anchor: null };
  const overlaps = (ax, ay) => {
    const left = ax - width / 2;
    const right = ax + width / 2;
    const top = ay - height;
    return right > targetRect.x - clearance && left < targetRect.x + targetRect.width + clearance &&
      ay > targetRect.y - clearance && top < targetRect.y + targetRect.height + clearance;
  };
  const candidates = [
    targetRect.x + targetRect.width / 2,
    targetRect.x - width / 2 - gap,
    targetRect.x + targetRect.width + width / 2 + gap,
  ];
  const minX = area.x + width / 2;
  const maxX = area.x + area.width - width / 2;
  for (const candidate of candidates) {
    const x = Math.min(maxX, Math.max(minX, candidate));
    if (!overlaps(x, baseY)) return { status: 'reachable', anchor: { x: round(x, 3), y: baseY } };
  }
  return { status: 'look_in_place', anchor: null };
}

async function inspectIndicatorDom(petPage) {
  return petPage.evaluate(() => {
    const layer = document.querySelector('[data-testid="pet-target-highlight-layer"]');
    const prompt = document.querySelector('[data-testid="pet-target-confirm-prompt"]');
    const describe = (el) => {
      if (!el) return null;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return {
        testid: el.getAttribute('data-testid'),
        ariaHidden: el.getAttribute('aria-hidden'),
        pointerEvents: cs.pointerEvents,
        className: String(el.className ?? '').slice(0, 220),
        rect: { x: Math.round(r.x * 10) / 10, y: Math.round(r.y * 10) / 10, width: Math.round(r.width * 10) / 10, height: Math.round(r.height * 10) / 10 },
      };
    };
    let layerInfo = null;
    let pointerAllNone = null;
    let layerDescendants = 0;
    let focusableInLayer = 0;
    let decorations = [];
    let label = null;
    let marker = null;
    let frame = false;
    let leader = false;
    if (layer) {
      layerInfo = {
        ...describe(layer),
        session: layer.getAttribute('data-indicator-session'),
        tone: layer.getAttribute('data-indicator-tone'),
      };
      const all = [layer, ...layer.querySelectorAll('*')];
      layerDescendants = all.length;
      pointerAllNone = all.every((el) => getComputedStyle(el).pointerEvents === 'none');
      const focusSelector = 'button,a[href],input,select,textarea,[tabindex]:not([tabindex="-1"]),[contenteditable="true"]';
      focusableInLayer = all.filter((el) => el.matches(focusSelector)).length;
      decorations = all.slice(0, 14).map(describe);
      label = layer.querySelector('[data-testid="pet-target-highlight-label"]')?.textContent ?? null;
      const markerEl = layer.querySelector('[data-testid="pet-target-highlight-marker"]');
      marker = markerEl ? { side: markerEl.getAttribute('data-edge'), ...describe(markerEl) } : null;
      frame = Boolean(layer.querySelector('[data-testid="pet-target-highlight-frame"]'));
      leader = Boolean(layer.querySelector('[data-testid="pet-target-highlight-leader"]'));
    }
    let promptInfo = null;
    if (prompt) {
      const buttons = Array.from(prompt.querySelectorAll('button')).map((b) => ({
        testid: b.getAttribute('data-testid'),
        tabIndex: b.tabIndex,
        disabled: b.disabled,
        pointerEvents: getComputedStyle(b).pointerEvents,
        rect: (() => {
          const r = b.getBoundingClientRect();
          return { x: Math.round(r.x * 10) / 10, y: Math.round(r.y * 10) / 10, width: Math.round(r.width * 10) / 10, height: Math.round(r.height * 10) / 10 };
        })(),
      }));
      promptInfo = {
        ...describe(prompt),
        session: prompt.getAttribute('data-indicator-session'),
        tone: prompt.getAttribute('data-indicator-tone'),
        requiresSelection: prompt.getAttribute('data-indicator-requires-selection'),
        interactive: prompt.getAttribute('data-pet-indicator-interactive'),
        role: prompt.getAttribute('role'),
        title: prompt.querySelector('[data-testid="pet-target-confirm-title"]')?.textContent ?? null,
        hint: prompt.querySelector('[data-testid="pet-target-confirm-hint"]')?.textContent ?? null,
        buttons,
      };
    }
    let activeElement = 'none';
    try {
      const ae = document.activeElement;
      activeElement = ae ? (ae.getAttribute('data-testid') || ae.tagName) : 'none';
    } catch { /* ignore */ }
    return {
      present: Boolean(layer),
      layer: layerInfo,
      pointerAllNone,
      layerDescendants,
      focusableInLayer,
      decorations,
      label,
      marker,
      frame,
      leader,
      prompt: promptInfo,
      activeElement,
      inner: [window.innerWidth, window.innerHeight],
    };
  });
}

const PROVIDER_PROBE_SOURCE = `import path from 'node:path';
import { pathToFileURL } from 'node:url';

const input = JSON.parse(process.argv[2]);
const repoRoot = input.repoRoot;
const { createComputerChannelClient } = await import(pathToFileURL(path.join(repoRoot, 'packages/core/src/computer/channel-client.ts')).href);
const { WindowUiaObservationProvider } = await import(pathToFileURL(path.join(repoRoot, 'packages/core/src/computer/observation-provider.ts')).href);
const client = createComputerChannelClient({ infoPath: input.infoPath, timeoutMs: 25000 });
const channel = {
  windowList: (signal) => client.windowList(signal),
  uiaList: (args, signal) => client.uiaList(args, signal),
};
const provider = new WindowUiaObservationProvider({ channel, ttlMs: input.ttlMs ?? 30000 });
const results = [];
for (const item of input.calls) {
  try {
    const result = await provider.observe(item.query, item.options ?? undefined);
    results.push({ id: item.id, ok: true, result });
  } catch (error) {
    results.push({ id: item.id, ok: false, error: String(error?.message ?? error).slice(0, 200) });
  }
}
process.stdout.write(JSON.stringify(results));
`;

function runProcessCapture(exe, args, { cwd = REPO_ROOT, timeoutMs = 45_000 } = {}) {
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
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
}

async function runProviderCallsRaw({ rawDir, discovery, calls, ttlMs = PROVIDER_TTL_MS }) {
  const probeFile = path.join(rawDir, 'provider-probe.mts');
  if (!existsSync(probeFile)) await writeFile(probeFile, PROVIDER_PROBE_SOURCE, 'utf8');
  const payload = JSON.stringify({ repoRoot: REPO_ROOT, infoPath: discovery.file, calls, ttlMs });
  const out = await runProcessCapture(process.execPath, [TSX_CLI, probeFile, payload]);
  if (out.code !== 0) throw new Error(`provider probe exit=${out.code} stderr=${sanitizeError(out.stderr)}`);
  try {
    const parsed = JSON.parse(out.stdout.trim());
    if (!Array.isArray(parsed)) throw new Error('not-array');
    return parsed;
  } catch (error) {
    throw new Error(`provider probe 输出无法解析：${sanitizeError(error)}`);
  }
}

function sanitizeProviderResult(item, fixturePid) {
  if (!item) return null;
  if (!item.ok) return { id: item.id, ok: false, error: item.error ?? 'unknown' };
  const r = item.result ?? {};
  if (r.status === 'unique') {
    const t = r.target ?? {};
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
          uiaPathDigest: digestText(t.providerIdentity?.uiaPath),
        },
        observedAt: t.observedAt,
        expiresAt: t.expiresAt,
      },
      audit: r.audit ?? null,
    };
  }
  return {
    id: item.id,
    ok: true,
    status: r.status,
    reason: r.reason ?? null,
    candidateCount: Array.isArray(r.candidates) ? r.candidates.length : 0,
    audit: r.audit ?? null,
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
  for (const clean of [dataRoot, userDataDir, path.join(rawDir, 'electron-dist')]) {
    if (existsSync(clean)) rmSync(clean, { recursive: true, force: true });
  }
  const ports = [DEV_PORT, DEBUG_PORT];
  const startedAt = new Date().toISOString();
  const checks = [];
  const routeLog = [];
  const findings = [];
  const notes = [];
  const providerCallsLog = [];
  const clickEventsLog = [];
  const foregroundRecords = [];
  const flowsSummary = [];
  let fixtureMain = null;
  let mainInfo = null;
  let fixtureBlocker = null;
  let blockerInfo = null;
  let fixtureMainCleanup = null;
  let blockerCleanup = null;
  let discovery = null;
  let petToken = null;
  let win32 = null;
  let fgHelper = null;
  let petPage = null;
  let cdpSession = null;
  let app = null;
  let resourceState = null;
  let geometry = null;
  let displays = [];
  let displayIds = new Set();
  let geometryVersion = null;
  let primaryDisplay = null;
  let petInitial = null;
  let initialCtx = null;
  let workAreaDip = null;
  let petWidth = 270;
  let petHeight = 480;
  let workAreaPhys = null;
  let calibration = null;
  let positions = [];
  let fixtureObsCount = 0;
  let rawMainHandle = null;
  let rawMainPid = null;
  let rawBlockerHandle = null;
  let rawBlockerPid = null;
  let localHourAtStart = new Date().getHours();
  let environment = null;
  let electronWindowsDiag = null;

  const record = (id, status, details, error = null) => {
    const entry = { id, status, details: details ?? null, ...(error ? { error } : {}) };
    checks.push(entry);
    console.log(`[v79-t7-ac5] ${id}: ${status}${error ? ` err=${error}` : ''}`);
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

  const callChannel = async (route, body = {}) => {
    const kind = FORBIDDEN_ROUTES.has(route) ? 'forbidden' : (READ_ONLY_CHANNEL_ROUTES.has(route) ? 'readonly' : 'other');
    routeLog.push({ at: new Date().toISOString(), route, kind });
    return channelPost(discovery, route, body);
  };
  const callPet = async (route, body = {}) => {
    const kind = route === '/pet/status' ? 'pet-readonly' : 'pet-command';
    routeLog.push({ at: new Date().toISOString(), route, kind, action: typeof body?.action === 'string' ? body.action : null });
    try {
      const res = await fetch(`${discovery.url}${route}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${petToken}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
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
  const petRoamSnapshot = () => app.evaluate(() => {
    const pm = globalThis.__wbfmPetManager;
    if (!pm) return null;
    try { return pm.getRoamSnapshot?.() ?? null; } catch { return null; }
  });
  const petMotionSnapshot = () => app.evaluate(() => {
    const pm = globalThis.__wbfmPetManager;
    if (!pm) return null;
    try { return pm.getMotionSnapshot?.() ?? null; } catch { return null; }
  });
  const petIsOpen = () => app.evaluate(() => {
    const pm = globalThis.__wbfmPetManager;
    if (!pm) return null;
    try { return pm.isOpen?.() ?? null; } catch { return null; }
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
    return { stats: t.snapshot(), writes: t.writesSnapshot() };
  });
  const readRendererEvents = () => petPage ? petPage.evaluate(() => (window.__t7ApproachEvents ?? []).slice()).catch(() => []) : Promise.resolve([]);
  const resetRendererEvents = () => petPage ? petPage.evaluate(() => { window.__t7ApproachEvents = []; }).catch(() => null) : Promise.resolve(null);

  const waitEvent = async (predicate, timeoutMs, label) => {
    const deadline = Date.now() + timeoutMs;
    let last = null;
    for (;;) {
      last = await mainEvent().catch(() => null);
      if (last && predicate(last)) return last;
      if (Date.now() > deadline) {
        throw new Error(`等待 approach 事件超时 ${label}: ${JSON.stringify({
          phase: last?.snapshot?.phase ?? null, stopReason: last?.snapshot?.stopReason ?? null,
          sessionId: last?.snapshot?.sessionId ?? null, targetId: last?.snapshot?.target?.targetId ?? null,
        })}`);
      }
      await sleep(90);
    }
  };
  const waitLayer = async (present, timeoutMs, label) => {
    if (!petPage) return false;
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const seen = await petPage.evaluate(() => Boolean(document.querySelector('[data-testid="pet-target-highlight-layer"]'))).catch(() => false);
      if (seen === present) return true;
      if (Date.now() > deadline) return false;
      await sleep(90);
    }
  };
  const waitPrompt = async (present, timeoutMs, label) => {
    if (!petPage) return false;
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const seen = await petPage.evaluate(() => Boolean(document.querySelector('[data-testid="pet-target-confirm-prompt"]'))).catch(() => false);
      if (seen === present) return true;
      if (Date.now() > deadline) return false;
      await sleep(90);
    }
  };

  const activeElementNow = () => petPage ? petPage.evaluate(() => {
    const ae = document.activeElement;
    return ae ? (ae.getAttribute('data-testid') || ae.tagName) : 'none';
  }).catch(() => 'none') : Promise.resolve('none');

  async function describeForegroundWindow(hwnd) {
    if (!hwnd) return null;
    const digest = digestHandle(hwnd);
    const electronWin = (electronWindowsDiag ?? []).find((x) => x.handleDigest === digest) ?? null;
    let match = null;
    try {
      const res = await callChannel('/windows/list', {});
      const wins = Array.isArray(res.json?.windows) ? res.json.windows : [];
      const w = wins.find((x) => digestHandle(x.handle) === digest) ?? null;
      if (w) {
        match = {
          titleDigest: digestText(w.title),
          titleSyntheticFixture: w.title === MAIN_TITLE,
          titleSyntheticBlocker: w.title === BLOCKER_TITLE,
          processIdMatchesFixture: w.processId === mainInfo?.pid,
          processIdMatchesElectron: Boolean(resourceState?.electron?.pid) && w.processId === resourceState.electron.pid,
          rect: w.rect ?? null,
        };
      }
    } catch { /* ignore */ }
    return { digest, matchesElectronWindowAtPetOpenUrlPath: electronWin?.urlPath ?? null, windowListMatch: match };
  }

  // v7.9 D2/环境诊断：区分隔离桌面外部的宿主/用户窗口抢占（不用于放宽单次产品断言，仅用于重试与如实标注）
  function isExternalForegroundMeta(meta) {
    const m = meta?.windowListMatch;
    if (!m) return false;
    if (m.titleSyntheticFixture || m.titleSyntheticBlocker) return false;
    if (m.processIdMatchesFixture || m.processIdMatchesElectron) return false;
    return true;
  }

  const clearApproach = async (label) => {
    const cur = await mainEvent().catch(() => null);
    const active = Boolean(cur && cur.snapshot?.phase !== 'stopped' && cur.snapshot?.phase !== 'idle' && cur.snapshot?.sessionId !== null);
    if (!active) {
      const layerGone = await waitLayer(false, 1500, `${label}-layer-gone`);
      return { skipped: true, currentEvent: summarizeEvent(cur), layerGone };
    }
    const res = await callPet('/pet/command', { action: 'approach', target: { action: 'clear' } });
    let stopped = null;
    try {
      stopped = await waitEvent((ev) => ev.snapshot?.phase === 'stopped' && ev.snapshot?.sessionId === null, 3500, `${label}-stopped`);
    } catch {
      stopped = await mainEvent().catch(() => null);
    }
    const layerGone = await waitLayer(false, 3000, `${label}-layer-gone`);
    const promptGone = await waitPrompt(false, 1500, `${label}-prompt-gone`);
    return {
      status: res.status, ok: res.json?.ok ?? false,
      stopped: summarizeEvent(stopped), layerGone, promptGone,
    };
  };

  async function waitFixtureListed(handle, timeoutMs = 15_000) {
    const deadline = Date.now() + timeoutMs;
    let last = null;
    while (Date.now() < deadline) {
      const res = await callChannel('/windows/list', {});
      const wins = Array.isArray(res.json?.windows) ? res.json.windows : [];
      const own = wins.find((w) => String(w.handle) === String(handle)) ?? null;
      if (own) return own;
      last = own;
      await sleep(300);
    }
    return last;
  }

  async function observeFixture(label) {
    fixtureObsCount += 1;
    const displaysRes = await callChannel('/displays/list', {});
    const geom = displaysRes.json ?? {};
    const displaysNow = Array.isArray(geom.displays) ? geom.displays : [];
    const dIds = new Set(displaysNow.map((d) => d.displayId));
    const gVer = geom.geometryVersion ?? null;
    const windowsRes = await callChannel('/windows/list', {});
    const wins = Array.isArray(windowsRes.json?.windows) ? windowsRes.json.windows : [];
    const win = wins.find((w) => String(w.handle) === String(mainInfo.handle)) ?? null;
    const uiaStartedAt = Date.now();
    const uiaRes = await callChannel('/uia/list', { windowHandle: mainInfo.handle, maxNodes: 200 });
    const uiaLatencyMs = Date.now() - uiaStartedAt;
    const json = uiaRes.json ?? {};
    const elements = Array.isArray(json.elements) ? json.elements : [];
    const el = elements.find((e) => e?.controlType === 'Button' && e?.name === 'Primary Action') ?? null;
    const controlTypes = {};
    for (const e of elements) {
      const t = String(e?.controlType ?? 'unknown');
      controlTypes[t] = (controlTypes[t] ?? 0) + 1;
    }
    const rawSpatial = el?.spatialRect ?? null;
    const spatialValid = validSpatialRectPhysical(rawSpatial, dIds, gVer);
    const display = rawSpatial ? (displaysNow.find((d) => d.displayId === rawSpatial.displayId) ?? null) : null;
    let dipRect = null;
    if (rawSpatial && display && spatialValid &&
        Math.abs(display.scaleFactor - rawSpatial.scaleFactor) < 1e-9 && display.geometryVersion === gVer) {
      dipRect = {
        x: round(display.boundsDip.x + (rawSpatial.x - display.boundsPhysical.x) / display.scaleFactor, 3),
        y: round(display.boundsDip.y + (rawSpatial.y - display.boundsPhysical.y) / display.scaleFactor, 3),
        width: round(rawSpatial.width / display.scaleFactor, 3),
        height: round(rawSpatial.height / display.scaleFactor, 3),
      };
    }
    const summary = {
      label,
      at: new Date().toISOString(),
      window: win ? {
        listed: true,
        processIdMatchesFixture: win.processId === mainInfo.pid,
        titleSyntheticMatch: win.title === MAIN_TITLE,
        rect: win.rect ?? null,
        spatialRect: win.spatialRect ?? null,
        spatialRectValid: validSpatialRectPhysical(win.spatialRect, dIds, gVer),
        isForeground: win.isForeground === true,
      } : { listed: false },
      route: {
        displaysStatus: displaysRes.status,
        windowsStatus: windowsRes.status,
        uiaStatus: uiaRes.status,
        uiaOk: uiaRes.status === 200 && typeof json.windowTitle === 'string' && Array.isArray(json.elements),
        windowTitleSyntheticMatch: json.windowTitle === MAIN_TITLE,
        rootHandleMatches: String(json.windowHandle ?? '') === String(mainInfo.handle),
        totalNodes: typeof json.totalNodes === 'number' ? json.totalNodes : null,
        elementCount: elements.length,
        controlTypes,
        uiaLatencyMs,
      },
      element: el ? {
        controlType: el.controlType,
        name: el.name,
        automationId: el.automationId ?? null,
        runtimeIdDigest: digestText(el.runtimeId),
        runtimeIdPresent: Boolean(el.runtimeId),
        processIdMatchesFixture: el.processId === mainInfo.pid,
        windowHandleDigest: digestHandle(el.windowHandle),
        windowHandleMatchesRoot: String(el.windowHandle ?? '') === String(mainInfo.handle),
        rect: el.rect ?? null,
        spatialRect: rawSpatial,
        spatialRectValid: spatialValid,
        interactable: el.interactable === true,
      } : null,
      rawSpatialRect: rawSpatial,
      dipRect,
      displayRef: display ? {
        displayId: display.displayId, scaleFactor: display.scaleFactor, geometryVersion: display.geometryVersion,
        boundsDip: display.boundsDip, boundsPhysical: display.boundsPhysical,
      } : null,
    };
    return {
      summary,
      raw: {
        rawSpatialRect: rawSpatial,
        runtimeId: el?.runtimeId ?? null,
        processId: el?.processId ?? null,
        windowHandle: el?.windowHandle ?? null,
        display,
      },
    };
  }

  async function moveFixtureTo(windowPos, label) {
    const before = win32.windowRect(mainInfo.hwnd);
    win32.setPos(mainInfo.hwnd, win32.HWND_TOP, windowPos.x, windowPos.y, 0, 0,
      win32.SWP_NOSIZE | win32.SWP_NOZORDER | win32.SWP_NOACTIVATE);
    const deadline = Date.now() + 6000;
    let rect = null;
    for (;;) {
      const res = await callChannel('/windows/list', {});
      const wins = Array.isArray(res.json?.windows) ? res.json.windows : [];
      const own = wins.find((w) => String(w.handle) === String(mainInfo.handle)) ?? null;
      rect = own?.rect ?? null;
      if (rect && Math.abs(rect.x - windowPos.x) <= 3 && Math.abs(rect.y - windowPos.y) <= 3) break;
      if (Date.now() > deadline) break;
      await sleep(180);
    }
    await sleep(220);
    return { label, before, requested: windowPos, after: rect };
  }

  function buildHarnessTarget({ targetId, observationGeneration, obs, observedAt, expiresAt }) {
    const raw = obs.raw;
    return {
      targetId,
      observationGeneration,
      providerIdentity: {
        provider: 'uia',
        windowHandle: String(raw.windowHandle || mainInfo.handle),
        processId: typeof raw.processId === 'number' && raw.processId > 0 ? raw.processId : mainInfo.pid,
        uiaPath: `RuntimeId:${raw.runtimeId || 'primaryButton'}`.slice(0, 512),
      },
      kind: 'button',
      verificationState: 'verified',
      actionable: true,
      confidence: 0.8,
      targetRect: {
        space: 'dipGlobal',
        x: obs.summary.dipRect.x, y: obs.summary.dipRect.y,
        width: obs.summary.dipRect.width, height: obs.summary.dipRect.height,
        displayId: initialCtx.displayId,
        scaleFactor: initialCtx.scaleFactor ?? (obs.summary.displayRef?.scaleFactor ?? 1),
        geometryVersion: initialCtx.geometryVersion,
        observedAt,
      },
      approachAnchor: null,
      observedAt,
      expiresAt,
    };
  }

  function harnessNormalizationFor(obs) {
    return {
      source: 'real /uia/list Primary Action element (temporary WPF fixture)',
      rawSpatialRect: obs.summary.rawSpatialRect,
      dipRect: obs.summary.dipRect,
      formula: 'dipGlobal = display.boundsDip + (physicalGlobal - display.boundsPhysical) / display.scaleFactor',
      transformations: [
        'physicalGlobal→dipGlobal（按同一 DisplayGeometry/scaleFactor 换算）',
        'verificationState=verified（harness 按真实唯一观测构造）',
        'actionable=true（仅移动/指示验收场景显式升级；遮挡/关闭分支使用未经升级的产品 provider 原始输出）',
      ],
      note: 'harness 规范化；不是原始 /uia/list 或 provider 的直接输出。',
    };
  }

  function foregroundSnapshot(fgBefore, fgAfter, petFocusBefore, petFocusAfter, activeBefore, activeAfter, activation) {
    return {
      activation,
      fgBeforeDigest: digestHandle(fgBefore),
      fgAfterDigest: digestHandle(fgAfter),
      fixtureForegroundBefore: fgBefore === mainInfo.hwnd,
      fixtureForegroundAfter: fgAfter === mainInfo.hwnd,
      fgUnchanged: fgBefore !== null && fgBefore === fgAfter,
      petFocusedBefore: petFocusBefore?.focused ?? null,
      petFocusedAfter: petFocusAfter?.focused ?? null,
      petFocusedStayedFalse: petFocusBefore?.focused === false && petFocusAfter?.focused === false,
      petVisibleBefore: petFocusBefore?.visible ?? null,
      petVisibleAfter: petFocusAfter?.visible ?? null,
      activeElementBefore: activeBefore,
      activeElementAfter: activeAfter,
      activeElementUnchanged: activeBefore === activeAfter,
      activeElementNotPromptButton: !String(activeAfter ?? '').startsWith('pet-target-'),
    };
  }

  async function runApproachFlowOnce({ key, label, fixturePos, targetId, settleMs = 950 }) {
    const preClear = await clearApproach(`preclear-${key}`);
    const moved = await moveFixtureTo(fixturePos, `${key}-fixture-move`);
    const obs = await observeFixture(`${key}-fixture-observe`);
    const s = obs.summary;
    const normalize = harnessNormalizationFor(obs);
    if (!s.window.listed || !s.element || !s.dipRect || !s.element.spatialRectValid) {
      const failed = { ok: false, reason: 'fixture-observation-failed', preClear, moved, observation: s, harnessNormalization: normalize };
      flowsSummary.push({ key, label, observationFailed: true, observation: s });
      return failed;
    }
    const predicted = predictApproachAnchor(s.dipRect, workAreaDip, { width: petWidth, height: petHeight });
    let startRect = null;
    if (predicted.status === 'reachable') {
      const anchorTopY = Math.round(predicted.anchor.y - petHeight);
      const targetCenterX = s.dipRect.x + s.dipRect.width / 2;
      const minCenter = workAreaDip.x + 8 + petWidth / 2;
      const maxCenter = workAreaDip.x + workAreaDip.width - 8 - petWidth / 2;
      const rawCenter = predicted.anchor.x <= targetCenterX ? predicted.anchor.x - 260 : predicted.anchor.x + 260;
      const centerX = Math.min(maxCenter, Math.max(minCenter, rawCenter));
      const startY = Math.min(workAreaDip.y + workAreaDip.height - petHeight - 8, Math.max(workAreaDip.y + 8, anchorTopY));
      startRect = { x: Math.round(centerX - petWidth / 2), y: Math.round(startY), width: petWidth, height: petHeight };
    }
    if (!startRect) {
      const failed = {
        ok: false, reason: 'predicted-unreachable', preClear, moved, observation: s,
        harnessNormalization: normalize, predictedAnchor: predicted,
      };
      flowsSummary.push({ key, label, predictedUnreachable: true, predicted, targetRect: s.dipRect });
      return failed;
    }
    const placed = await setupPetBounds(startRect);
    await sleep(300);
    const boundsBefore = await petBoundsNow();
    const activation = await fgHelper.activateOwn(mainInfo.hwnd);
    await sleep(220);
    const fgBefore = win32.fg();
    const petFocusBefore = await petWindowFocused();
    const activeBefore = await activeElementNow();
    await resetStats();
    await setCapture({ captureWrites: true, captureStacks: true });
    await resetRendererEvents();
    const fgPreCommand = win32.fg();
    const now = Date.now();
    const target = buildHarnessTarget({ targetId, observationGeneration: 1, obs, observedAt: now, expiresAt: now + 60_000 });
    const tCmd = Date.now();
    const res = await callPet('/pet/command', { action: 'approach', target: { action: 'set', target, roamingAllowed: true } });
    const fgPostCommand = win32.fg();
    const trace = [];
    let lastKey = null;
    let arrivedEvent = null;
    let boundsAtArrival = null;
    let layerSeenAtArrival = false;
    let firstLayerMs = null;
    let terminalPhase = null;
    const deadline = Date.now() + 28_000;
    while (Date.now() < deadline) {
      const t = Date.now() - tCmd;
      const ev = await mainEvent().catch(() => null);
      const b = await petBoundsNow().catch(() => null);
      const layerSeen = await petPage.evaluate(() => Boolean(document.querySelector('[data-testid="pet-target-highlight-layer"]'))).catch(() => false);
      if (layerSeen && firstLayerMs === null) firstLayerMs = t;
      const key2 = `${ev?.generation ?? 'none'}:${ev?.snapshot?.phase ?? 'none'}:${ev?.snapshot?.movementId ?? ''}`;
      if (key2 !== lastKey) {
        trace.push({
          atMs: t, phase: ev?.snapshot?.phase ?? null, generation: ev?.generation ?? null,
          sessionId: ev?.snapshot?.sessionId ?? null, movementId: ev?.snapshot?.movementId ?? null,
          decisionOutcome: ev?.decision?.outcome ?? null, decisionReason: ev?.decision?.reason ?? null,
          fgDigest: digestHandle(win32?.fg?.() ?? null),
          bounds: b, layerSeen,
        });
        lastKey = key2;
      }
      const phase = ev?.snapshot?.phase ?? null;
      if ((phase === 'indicating' && ev?.snapshot?.indication && ev?.snapshot?.target?.targetId === targetId) ||
          (phase === 'stopped' && ev?.snapshot?.sessionId === null) ||
          (phase === 'looking' && ev?.snapshot?.target?.targetId === targetId)) {
        arrivedEvent = ev;
        boundsAtArrival = b;
        layerSeenAtArrival = layerSeen;
        terminalPhase = phase;
        break;
      }
      await sleep(90);
    }
    const arrivedAt = Date.now();
    await sleep(settleMs);
    const finalEv = await mainEvent();
    const boundsAfterWait = await petBoundsNow();
    const roam = await petRoamSnapshot();
    const motion = await petMotionSnapshot();
    const statsNow = await readStats();
    const dom = await inspectIndicatorDom(petPage);
    const rendererEvents = await readRendererEvents();
    const fgAfter = win32.fg();
    const petFocusAfter = await petWindowFocused();
    const fgAfterMeta = (fgAfter && fgAfter !== mainInfo.hwnd) ? await describeForegroundWindow(fgAfter) : null;
    const foreground = foregroundSnapshot(fgBefore, fgAfter, petFocusBefore, petFocusAfter, activeBefore, dom.activeElement, activation);
    foreground.fgPreCommandDigest = digestHandle(fgPreCommand);
    foreground.fgPostCommandDigest = digestHandle(fgPostCommand);
    foreground.fgAfterMeta = fgAfterMeta;
    foreground.fixtureActivationOk = activation?.ok === true;
    foreground.externalForegroundInterference = isExternalForegroundMeta(fgAfterMeta);
    if (foreground.fixtureForegroundBefore) foregroundRecords.push({ id: `flow:${key}`, ...foreground });

    const finalSnap = finalEv?.snapshot ?? null;
    const httpOk = res.status === 200 && res.json?.ok === true;
    const approachingSeen = trace.some((x) => x.phase === 'approaching') || rendererEvents.some((e) => e.phase === 'approaching');
    const indicatingEvent = finalSnap?.phase === 'indicating' && Boolean(finalSnap?.indication);
    const indicationMatches = Boolean(indicatingEvent && finalSnap.indication.targetId === targetId &&
      finalSnap.indication.observationGeneration === 1);
    const plan = finalSnap?.plan ?? null;
    const planReachable = plan?.status === 'reachable' && Boolean(plan?.anchor);
    const movementIdOk = typeof finalSnap?.movementId === 'string' &&
      /^approach-\d+-\d+:s\d+$/.test(finalSnap.movementId) &&
      finalSnap.movementId.startsWith(`approach-${initialCtx.windowGeneration}-`);
    const winGenOk = finalEv?.windowGeneration === initialCtx.windowGeneration &&
      finalSnap?.windowGeneration === initialCtx.windowGeneration;
    const decisionOk = finalEv?.decision?.outcome === 'indicate' && finalEv?.decision?.accepted === true &&
      finalEv?.decision?.reason === 'arrival-confirmed';
    const actualAnchor = plan?.anchor ?? null;
    const anchorMatchesPredicted = Boolean(actualAnchor && predicted.anchor &&
      Math.abs(actualAnchor.x - predicted.anchor.x) <= 0.01 && Math.abs(actualAnchor.y - predicted.anchor.y) <= 0.01 &&
      actualAnchor.displayId === initialCtx.displayId && actualAnchor.geometryVersion === initialCtx.geometryVersion);
    const deltaToAnchor = boundsAfterWait && actualAnchor ? {
      centerDx: round(boundsAfterWait.x + boundsAfterWait.width / 2 - actualAnchor.x, 2),
      bottomDy: round(boundsAfterWait.y + boundsAfterWait.height - actualAnchor.y, 2),
    } : null;
    const arrivedAtAnchor = Boolean(deltaToAnchor &&
      Math.abs(deltaToAnchor.centerDx) <= APPROACH_TOLERANCE_DIP &&
      Math.abs(deltaToAnchor.bottomDy) <= APPROACH_TOLERANCE_DIP);
    const displacement = boundsBefore && boundsAfterWait ? {
      dx: round(boundsAfterWait.x - boundsBefore.x, 2),
      dy: round(boundsAfterWait.y - boundsBefore.y, 2),
      distance: round(Math.hypot(boundsAfterWait.x - boundsBefore.x, boundsAfterWait.y - boundsBefore.y), 2),
    } : null;
    const movedEnough = Boolean(displacement && displacement.distance >= 50);
    const targetCenter = { x: round(s.dipRect.x + s.dipRect.width / 2, 3), y: round(s.dipRect.y + s.dipRect.height / 2, 3) };
    const targetCenterCoveredByPet = Boolean(boundsAfterWait &&
      targetCenter.x >= boundsAfterWait.x && targetCenter.x <= boundsAfterWait.x + boundsAfterWait.width &&
      targetCenter.y >= boundsAfterWait.y && targetCenter.y <= boundsAfterWait.y + boundsAfterWait.height);
    const centerClearance = boundsAfterWait ? {
      horizontalGap: targetCenter.x < boundsAfterWait.x
        ? round(boundsAfterWait.x - targetCenter.x, 2)
        : (targetCenter.x > boundsAfterWait.x + boundsAfterWait.width
          ? round(targetCenter.x - (boundsAfterWait.x + boundsAfterWait.width), 2) : 0),
      verticalGap: targetCenter.y < boundsAfterWait.y
        ? round(boundsAfterWait.y - targetCenter.y, 2)
        : (targetCenter.y > boundsAfterWait.y + boundsAfterWait.height
          ? round(targetCenter.y - (boundsAfterWait.y + boundsAfterWait.height), 2) : 0),
    } : null;
    const stats = statsNow?.stats ?? null;
    const writes = Array.isArray(statsNow?.writes) ? statsNow.writes : [];
    const sizeKey = `${petWidth}x${petHeight}`;
    const arbiterSources = new Set(['roam', 'arbiter-coalesced']);
    const writeStatsOk = Boolean(stats && stats.productCount > 0 && stats.outsideArbiter === 0 &&
      stats.setPositionCount === 0 &&
      Object.keys(stats.sources ?? {}).length > 0 &&
      Object.keys(stats.sources ?? {}).every((k) => arbiterSources.has(k)) &&
      (stats.sources?.roam ?? 0) > 0 &&
      Object.keys(stats.sizeKeys ?? {}).length === 1 && Object.keys(stats.sizeKeys ?? {})[0] === sizeKey &&
      writes.length === stats.productCount &&
      writes.every((w) => arbiterSources.has(w.source) && w.arbiter === true));
    const writesAfterArrival = writes.filter((w) => w.t >= arrivedAt);
    const postArrivalZero = writesAfterArrival.length === 0;
    const roamStopped = Boolean(roam && ['stopped', 'idle'].includes(roam.state) &&
      roam.stopReason === 'arrived' && (roam.writeCount ?? 0) > 0);
    const motionIdle = motion ? (motion.active ?? null) === null : true;
    const boundsStableAfter = sameRect(boundsAtArrival, boundsAfterWait, 0.5);
    const layerSession = dom.layer?.session ?? null;
    const buttonIds = (dom.prompt?.buttons ?? []).map((b) => b.testid);
    const domOk = Boolean(dom.present && dom.layer && dom.pointerAllNone === true && dom.focusableInLayer === 0 &&
      dom.layer.ariaHidden === 'true' && dom.layer.tone === 'confident' && dom.label === '目标位置' &&
      sessionKeyMatches(layerSession, finalSnap) &&
      dom.prompt && dom.prompt.title === '是这个吗？' && dom.prompt.buttons.length >= 3 &&
      dom.prompt.buttons.every((b) => b.tabIndex === -1) &&
      ['pet-target-confirm', 'pet-target-reselect', 'pet-target-cancel'].every((id) => buttonIds.includes(id)));
    const rendererOk = rendererEvents.some((e) => e.phase === 'approaching') &&
      rendererEvents.some((e) => e.phase === 'indicating' && e.decisionOutcome === 'indicate') &&
      rendererEvents[rendererEvents.length - 1]?.phase === 'indicating';
    const foregroundOk = foreground.fixtureForegroundBefore
      ? foreground.fgUnchanged && foreground.petFocusedStayedFalse &&
        foreground.activeElementUnchanged && foreground.activeElementNotPromptButton
      : null;
    const checksObj = {
      httpOk, approachingSeen, indicatingEvent, indicationMatches, planReachable, movementIdOk, winGenOk,
      decisionOk, anchorMatchesPredicted, arrivedAtAnchor, movedEnough, targetCenterNotCovered: !targetCenterCoveredByPet,
      writeStatsOk, postArrivalZero, roamStopped, motionIdle, boundsStableAfter, domOk, rendererOk,
    };
    const pass = Object.values(checksObj).every(Boolean);
    const lookDegradeZero = Boolean(httpOk && finalSnap?.phase === 'looking' && plan?.anchor === null &&
      stats && stats.productCount === 0 && sameRect(boundsBefore, boundsAfterWait, 0.01));
    const details = {
      preClear,
      fixtureMove: moved,
      fixtureObservation: s,
      harnessNormalization: normalize,
      targetSummary: summarizeTarget(target),
      predictedAnchor: predicted,
      startRect,
      boundsBefore,
      setupPlaced: placed === true,
      command: { status: res.status, ok: res.json?.ok ?? false, modelId: res.json?.modelId ?? null },
      trace,
      firstLayerSeenAtMs: firstLayerMs,
      layerSeenAtArrival,
      terminalPhase,
      boundsAtArrival,
      boundsAfterWait,
      displacement,
      actualAnchor,
      deltaToAnchor,
      anchorMatchesPredicted,
      targetCenter,
      targetCenterCoveredByPet,
      centerClearance,
      movementId: finalSnap?.movementId ?? null,
      windowGeneration: { initial: initialCtx.windowGeneration, event: finalEv?.windowGeneration ?? null },
      writes: {
        productWrites: stats?.productCount ?? null,
        setupCount: stats?.setupCount ?? null,
        setPositionCount: stats?.setPositionCount ?? null,
        outsideArbiter: stats?.outsideArbiter ?? null,
        sources: stats?.sources ?? null,
        sizeKeys: stats?.sizeKeys ?? null,
        minGapMs: round(stats?.minGapMs ?? null, 2),
        maxWritesIn1s: stats?.maxWritesIn1s ?? null,
        writesAfterArrival: writesAfterArrival.length,
        sampleWrites: writes.length ? [writes[0], writes[Math.floor(writes.length / 2)], writes[writes.length - 1]].map((w) => ({
          tOffsetMs: w.t - tCmd, kind: w.kind, x: w.x, y: w.y, width: w.width, height: w.height, source: w.source, arbiter: w.arbiter,
        })) : [],
      },
      roamAfter: roam ? { state: roam.state, stopReason: roam.stopReason, writeCount: roam.writeCount, distanceMovedDip: round(roam.distanceMovedDip, 2), movementId: roam.movementId } : null,
      motionActive: motion?.active ?? null,
      finalEvent: summarizeEvent(finalEv),
      dom,
      rendererEvents: summarizeRendererEvents(rendererEvents),
      foreground,
      checks: checksObj,
    };
    flowsSummary.push({
      key, label, targetId, targetRectDip: s.dipRect, actualAnchor, movementId: finalSnap?.movementId ?? null,
      phase: finalSnap?.phase ?? null, targetCenterCoveredByPet, status: pass ? 'PASS' : (planReachable ? 'FAIL' : (lookDegradeZero ? 'LOOK_DEGRADED' : 'FAIL')),
    });
    return {
      ok: pass, lookDegradeZero, httpOk, planReachable, terminalPhase,
      details, obs, target, startRect, boundsBefore, boundsAfterWait, finalEvent: finalEv,
      dom, rendererEvents, foreground, res, statsNow, actualAnchor, predicted, targetCenter,
      foregroundOk, targetCenterCoveredByPet,
    };
  }

  // 隔离桌面可能被宿主/用户窗口临时抢占：仅对可归因的外部抢占做有限重试，逐次记录尝试与摘要
  async function runApproachFlow(args) {
    const externalAttempts = [];
    let out = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const summaryBefore = flowsSummary.length;
      out = await runApproachFlowOnce(args);
      const fg = out?.details?.foreground;
      if (out?.ok || !fg) break;
      const activationFailed = fg.fixtureActivationOk !== true;
      const externalAfter = fg.externalForegroundInterference === true;
      if (!activationFailed && !externalAfter) break;
      externalAttempts.push({
        attempt,
        activation: fg.activation ?? null,
        fgBeforeDigest: fg.fgBeforeDigest ?? null,
        fgAfterDigest: fg.fgAfterDigest ?? null,
        fgAfterMeta: fg.fgAfterMeta ?? null,
        terminalPhase: out.details?.terminalPhase ?? null,
        checks: out.details?.checks ?? null,
      });
      flowsSummary.length = summaryBefore;
      if (attempt < 3) await sleep(1200);
    }
    if (out?.details && externalAttempts.length > 0) {
      out.details.externalForegroundAttempts = externalAttempts;
      out.details.externalForegroundRetryCount = externalAttempts.length;
    }
    return out;
  }

  // v7.9 T5-2：真实 approach 进行中变更 fixture/前台/遮挡/最小化/关闭，验证到达前只读 reobserve 取消且无指示/无继续写入。
  async function runReobserveMutationScenario({
    key, label, targetId, fixturePos, mutate, allowedReasons, settleBeforeMs = 280,
    waitForMovement = false, mutationCheck = null,
  }) {
    const preClear = await clearApproach(`reobs-${key}-preclear`);
    if (fixturePos) await moveFixtureTo(fixturePos, `reobs-${key}-fixture-move`);
    const obs = await observeFixture(`reobs-${key}-observe`);
    const s = obs.summary;
    if (!s.window.listed || !s.element || !s.dipRect) {
      return { ok: false, details: { key, label, targetId, reason: 'fixture-observation-failed', preClear, observation: s } };
    }
    const predicted = predictApproachAnchor(s.dipRect, workAreaDip, { width: petWidth, height: petHeight });
    if (predicted.status !== 'reachable' || !predicted.anchor) {
      return { ok: false, details: { key, label, targetId, reason: 'predicted-unreachable', preClear, observation: s, predicted } };
    }
    const anchorTopY = Math.round(predicted.anchor.y - petHeight);
    const targetCenterX = s.dipRect.x + s.dipRect.width / 2;
    const minCenter = workAreaDip.x + 8 + petWidth / 2;
    const maxCenter = workAreaDip.x + workAreaDip.width - 8 - petWidth / 2;
    const rawCenter = predicted.anchor.x <= targetCenterX ? predicted.anchor.x - 260 : predicted.anchor.x + 260;
    const centerX = Math.min(maxCenter, Math.max(minCenter, rawCenter));
    const startY = Math.min(workAreaDip.y + workAreaDip.height - petHeight - 8, Math.max(workAreaDip.y + 8, anchorTopY));
    const startRect = { x: Math.round(centerX - petWidth / 2), y: Math.round(startY), width: petWidth, height: petHeight };
    const placed = await setupPetBounds(startRect);
    await sleep(280);
    const boundsBefore = await petBoundsNow();
    const activationAttempts = [];
    let activation = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      activation = await fgHelper.activateOwn(mainInfo.hwnd);
      await sleep(240);
      const fg = win32.fg();
      activationAttempts.push({
        attempt, activation, fgDigest: digestHandle(fg),
        fixtureForeground: fg === mainInfo.hwnd,
      });
      if (activation?.ok === true && fg === mainInfo.hwnd) break;
      await sleep(900);
    }
    const fgBefore = win32.fg();
    const fixtureForegroundBefore = fgBefore === mainInfo.hwnd;
    await resetStats();
    await setCapture({ captureWrites: true, captureStacks: true });
    await resetRendererEvents();
    const fixtureRectBefore = win32.windowRect(mainInfo.hwnd);
    const now = Date.now();
    const target = buildHarnessTarget({ targetId, observationGeneration: 1, obs, observedAt: now, expiresAt: now + 60_000 });
    const tCmd = Date.now();
    const res = await callPet('/pet/command', {
      action: 'approach', target: { action: 'set', target, roamingAllowed: true },
    });
    const trace = [];
    let lastKey = null;
    const pushTrace = async (ev) => {
      const key2 = `${ev?.snapshot?.phase ?? 'none'}:${ev?.snapshot?.sessionId ?? ''}:${ev?.snapshot?.stopReason ?? ''}`;
      if (key2 === lastKey) return;
      lastKey = key2;
      trace.push({
        atMs: Date.now() - tCmd, phase: ev?.snapshot?.phase ?? null,
        sessionId: ev?.snapshot?.sessionId ?? null,
        decisionReason: ev?.decision?.reason ?? null,
        stopReason: ev?.snapshot?.stopReason ?? null,
        targetId: ev?.snapshot?.target?.targetId ?? null,
        observationGeneration: ev?.snapshot?.target?.observationGeneration ?? null,
        fgDigest: digestHandle(win32.fg()), bounds: await petBoundsNow().catch(() => null),
      });
    };
    let approachedAt = null;
    const approachDeadline = Date.now() + 8000;
    while (Date.now() < approachDeadline) {
      const ev = await mainEvent().catch(() => null);
      await pushTrace(ev);
      if (ev?.snapshot?.phase === 'approaching') { approachedAt = Date.now(); break; }
      if (ev?.snapshot?.phase === 'stopped' && ev?.snapshot?.sessionId === null) break;
      await sleep(80);
    }
    if (approachedAt === null) {
      return {
        ok: false,
        details: {
          key, label, targetId, reason: 'approach-not-started', preClear, observation: s,
          activationAttempts, fixtureForegroundBefore, trace,
          command: { status: res.status, ok: res.json?.ok ?? false },
        },
      };
    }
    let movementStart = { waited: false, started: false };
    if (waitForMovement) {
      const moveDeadline = Date.now() + 8000;
      while (Date.now() < moveDeadline) {
        const ev = await mainEvent().catch(() => null);
        await pushTrace(ev);
        if (ev?.snapshot?.phase !== 'approaching') {
          movementStart = { waited: true, started: false, phase: ev?.snapshot?.phase ?? null };
          break;
        }
        const statsNow = await readStats();
        const writesNow = statsNow?.stats?.productCount ?? 0;
        if (writesNow > 0) {
          movementStart = {
            waited: true, started: true, productWritesBeforeMutation: writesNow,
            boundsBeforeMutation: await petBoundsNow().catch(() => null),
          };
          break;
        }
        await sleep(70);
      }
    }
    if (waitForMovement) await sleep(40);
    else await sleep(settleBeforeMs);
    const mutatedAt = Date.now();
    const mutation = await mutate();
    const mutationAccepted = mutationCheck ? Boolean(mutationCheck(mutation)) : true;
    const movementStartedOk = !waitForMovement || movementStart.started === true;
    let terminal = null;
    const stopDeadline = Date.now() + 14_000;
    while (Date.now() < stopDeadline) {
      const ev = await mainEvent().catch(() => null);
      await pushTrace(ev);
      if (ev?.snapshot?.phase === 'stopped' && ev?.snapshot?.sessionId === null) { terminal = ev; break; }
      if (ev?.snapshot?.phase === 'indicating') { terminal = ev; break; }
      await sleep(80);
    }
    const stoppedAt = Date.now();
    const boundsAtStop = await petBoundsNow();
    const statsAtStop = await readStats();
    const fgAtStop = win32.fg();
    await sleep(900);
    const boundsAfterWait = await petBoundsNow();
    const statsAfterWait = await readStats();
    const fgAfterWait = win32.fg();
    const dom = await inspectIndicatorDom(petPage);
    const rendererEvents = await readRendererEvents();
    const finalPhase = terminal?.snapshot?.phase ?? null;
    const stopReason = terminal?.snapshot?.stopReason ?? terminal?.decision?.reason ?? null;
    const stoppedCleanly = finalPhase === 'stopped' && terminal?.snapshot?.sessionId === null;
    const reasonAccepted = stoppedCleanly && allowedReasons.includes(stopReason);
    const noIndicating = !trace.some((x) => x.phase === 'indicating');
    const productCountAtStop = statsAtStop?.stats?.productCount ?? null;
    const productCountAfterWait = statsAfterWait?.stats?.productCount ?? null;
    const writesAfterStopZero = productCountAtStop !== null && productCountAtStop === productCountAfterWait;
    const boundsFrozenAfterStop = sameRect(boundsAtStop, boundsAfterWait, 0.5);
    const checks = {
      httpOk: res.status === 200 && res.json?.ok === true,
      fixtureForegroundBefore,
      movementStartedOk,
      mutationAccepted,
      stoppedCleanly,
      reasonAccepted,
      noIndicating,
      writesAfterStopZero,
      boundsFrozenAfterStop,
      layerGoneAfter: dom?.present !== true,
    };
    return {
      ok: Object.values(checks).every(Boolean),
      details: {
        key, label, targetId, preClear, observation: s, routeUiaLatencyMs: s.route?.uiaLatencyMs ?? null,
        predictedAnchor: predicted, startRect, placed, boundsBefore,
        activationAttempts, fixtureForegroundBefore, fixtureRectBefore,
        movementStart, mutationPhase: movementStart.started ? 'moving' : 'pre-move-reobserve-in-flight',
        mutation, mutationAccepted, trace: [...trace],
        finalPhase, stopReason,
        approachToStopMs: terminal ? stoppedAt - tCmd : null,
        mutationToStopMs: terminal ? stoppedAt - mutatedAt : null,
        fgAtStopDigest: digestHandle(fgAtStop), fgAfterWaitDigest: digestHandle(fgAfterWait),
        boundsAtStop, boundsAfterWait,
        writes: {
          productCountAtStop, productCountAfterWait, writesAfterStopZero,
          outsideArbiterAtStop: statsAtStop?.stats?.outsideArbiter ?? null,
          sizeKeysAtStop: statsAtStop?.stats?.sizeKeys ?? null,
        },
        domPresentAfter: dom?.present ?? null,
        rendererEventsAfter: summarizeRendererEvents(rendererEvents),
        allowedReasons, checks,
      },
    };
  }

  // v7.9 T5-2：同一 targetId 新 generation 请求替换旧会话；旧代际/旧回调不得在最终指示中复活。
  async function runStaleGenerationScenario({ key, label, targetId, fixturePos }) {
    const preClear = await clearApproach(`stale-${key}-preclear`);
    if (fixturePos) await moveFixtureTo(fixturePos, `stale-${key}-fixture-move`);
    await fgHelper.activateOwn(mainInfo.hwnd);
    await sleep(220);
    const obs = await observeFixture(`stale-${key}-observe`);
    const s = obs.summary;
    if (!s.window.listed || !s.element || !s.dipRect) {
      return { ok: false, details: { key, reason: 'fixture-observation-failed', observation: s } };
    }
    const predicted = predictApproachAnchor(s.dipRect, workAreaDip, { width: petWidth, height: petHeight });
    if (predicted.status !== 'reachable' || !predicted.anchor) {
      return { ok: false, details: { key, reason: 'predicted-unreachable', predicted } };
    }
    const anchorTopY = Math.round(predicted.anchor.y - petHeight);
    const targetCenterX = s.dipRect.x + s.dipRect.width / 2;
    const minCenter = workAreaDip.x + 8 + petWidth / 2;
    const maxCenter = workAreaDip.x + workAreaDip.width - 8 - petWidth / 2;
    const rawCenter = predicted.anchor.x <= targetCenterX ? predicted.anchor.x - 260 : predicted.anchor.x + 260;
    const centerX = Math.min(maxCenter, Math.max(minCenter, rawCenter));
    const startY = Math.min(workAreaDip.y + workAreaDip.height - petHeight - 8, Math.max(workAreaDip.y + 8, anchorTopY));
    const startRect = { x: Math.round(centerX - petWidth / 2), y: Math.round(startY), width: petWidth, height: petHeight };
    await setupPetBounds(startRect);
    await sleep(260);
    await fgHelper.activateOwn(mainInfo.hwnd);
    await sleep(220);
    await resetStats();
    await setCapture({ captureWrites: true, captureStacks: true });
    await resetRendererEvents();
    const tCmd = Date.now();
    const target1 = buildHarnessTarget({ targetId, observationGeneration: 1, obs, observedAt: tCmd, expiresAt: tCmd + 60_000 });
    const res1 = await callPet('/pet/command', { action: 'approach', target: { action: 'set', target: target1, roamingAllowed: true } });
    const timeline = [];
    let lastKey = null;
    const push = (ev) => {
      const k2 = `${ev?.generation ?? 'none'}:${ev?.snapshot?.phase ?? 'none'}:${ev?.snapshot?.sessionId ?? ''}:${ev?.snapshot?.target?.observationGeneration ?? ''}`;
      if (k2 === lastKey) return false;
      lastKey = k2;
      timeline.push({
        atMs: Date.now() - tCmd, generation: ev?.generation ?? null,
        phase: ev?.snapshot?.phase ?? null, sessionId: ev?.snapshot?.sessionId ?? null,
        targetId: ev?.snapshot?.target?.targetId ?? null,
        observationGeneration: ev?.snapshot?.target?.observationGeneration ?? null,
        decisionReason: ev?.decision?.reason ?? null,
        movementId: ev?.snapshot?.movementId ?? null,
      });
      return true;
    };
    let firstApproachingSeen = false;
    const firstDeadline = Date.now() + 7000;
    while (Date.now() < firstDeadline) {
      const ev = await mainEvent().catch(() => null);
      push(ev);
      if (ev?.snapshot?.phase === 'approaching') { firstApproachingSeen = true; break; }
      await sleep(70);
    }
    if (!firstApproachingSeen) {
      return { ok: false, details: { key, label, targetId, reason: 'first-approach-not-started', preClear, observation: s, timeline } };
    }
    await sleep(260);
    const tSecond = Date.now();
    const target2 = buildHarnessTarget({ targetId, observationGeneration: 2, obs, observedAt: tSecond, expiresAt: tSecond + 60_000 });
    const res2 = await callPet('/pet/command', { action: 'approach', target: { action: 'set', target: target2, roamingAllowed: true } });
    let terminal = null;
    const secondDeadline = Date.now() + 16_000;
    while (Date.now() < secondDeadline) {
      const ev = await mainEvent().catch(() => null);
      push(ev);
      if (ev?.snapshot?.phase === 'indicating' && ev?.snapshot?.target?.targetId === targetId &&
          ev?.snapshot?.target?.observationGeneration === 2) { terminal = ev; break; }
      if (ev?.snapshot?.phase === 'looking' || (ev?.snapshot?.phase === 'stopped' && ev?.snapshot?.sessionId === null)) {
        terminal = ev; break;
      }
      await sleep(70);
    }
    const finalAt = Date.now() - tCmd;
    await sleep(900);
    const finalEv = await mainEvent().catch(() => null);
    push(finalEv);
    const rendererEventsFinal = await readRendererEvents();
    const finalSnap = finalEv?.snapshot ?? null;
    const finalSession = finalSnap?.sessionId ?? null;
    const oldSessions = new Set(timeline
      .filter((x) => x.observationGeneration === 1 && x.sessionId && x.sessionId !== finalSession)
      .map((x) => x.sessionId));
    const finalIsGen2Indicating = finalSnap?.phase === 'indicating' &&
      finalSnap?.target?.targetId === targetId && finalSnap?.target?.observationGeneration === 2 &&
      typeof finalSession === 'string' && finalSession.includes('@2:');
    const lateEntries = timeline.filter((x) => x.atMs > finalAt);
    const noStaleAfterFinal = lateEntries.every((x) =>
      x.observationGeneration === 2 && x.sessionId === finalSession && x.phase === 'indicating');
    const sawOldSession = timeline.some((x) => x.observationGeneration === 1 && typeof x.sessionId === 'string');
    const checks = {
      httpOk: res1.status === 200 && res1.json?.ok === true && res2.status === 200 && res2.json?.ok === true,
      sawOldSession,
      finalIsGen2Indicating,
      noStaleAfterFinal,
      rendererEndsIndicating: (() => {
        const last = rendererEventsFinal[rendererEventsFinal.length - 1];
        return last?.phase === 'indicating' && last?.decisionOutcome === 'indicate';
      })(),
    };
    return {
      ok: Object.values(checks).every(Boolean),
      details: {
        key, label, targetId, preClear, observation: s, routeUiaLatencyMs: s.route?.uiaLatencyMs ?? null,
        predictedAnchor: predicted, startRect,
        firstCommand: { status: res1.status, ok: res1.json?.ok ?? false },
        secondCommand: { status: res2.status, ok: res2.json?.ok ?? false },
        timeline, oldSessions: [...oldSessions], finalSession, finalAt,
        finalSnapshot: finalSnap ? {
          phase: finalSnap.phase, sessionId: finalSnap.sessionId,
          targetId: finalSnap.target?.targetId ?? null,
          observationGeneration: finalSnap.target?.observationGeneration ?? null,
          movementId: finalSnap.movementId ?? null,
        } : null,
        rendererEventsTail: summarizeRendererEvents(rendererEventsFinal.slice(-6)),
        checks,
      },
    };
  }

  async function runUntrustedApproach({ label, rawTarget, startRect }) {
    const preClear = await clearApproach(`${label}-preclear`);
    const placed = await setupPetBounds(startRect);
    await sleep(280);
    const boundsBefore = await petBoundsNow();
    await resetStats();
    await setCapture({ captureWrites: true, captureStacks: true });
    await resetRendererEvents();
    const res = await callPet('/pet/command', { action: 'approach', target: { action: 'set', target: rawTarget, roamingAllowed: true } });
    let ev = null;
    try {
      ev = await waitEvent((e) => e.snapshot?.target?.targetId === rawTarget.targetId &&
        (e.snapshot?.phase === 'looking' || e.snapshot?.phase === 'stopped' || e.snapshot?.phase === 'idle'), 5000, `${label}-degrade`);
    } catch {
      ev = await mainEvent().catch(() => null);
    }
    await sleep(700);
    const boundsAfter = await petBoundsNow();
    const statsNow = await readStats();
    const roam = await petRoamSnapshot();
    const motion = await petMotionSnapshot();
    const dom = await inspectIndicatorDom(petPage);
    const rendererEvents = await readRendererEvents();
    const stats = statsNow?.stats ?? null;
    const writes = Array.isArray(statsNow?.writes) ? statsNow.writes : [];
    const snap = ev?.snapshot ?? null;
    const zeroWrites = Boolean(stats && stats.productCount === 0 && stats.setPositionCount === 0 &&
      stats.outsideArbiter === 0 && writes.length === 0);
    const boundsUnchanged = sameRect(boundsBefore, boundsAfter, 0.01);
    const phaseLooking = snap?.phase === 'looking';
    const planNotReachable = Boolean(snap?.plan && snap.plan.status !== 'reachable' && snap.plan.anchor === null);
    const decisionLook = ev?.decision?.outcome === 'look' && ev?.decision?.accepted === true;
    const degradedRejected = res.status === 422 && zeroWrites && boundsUnchanged;
    const degradeOk = Boolean(zeroWrites && boundsUnchanged && ((phaseLooking && planNotReachable && decisionLook) || degradedRejected));
    const details = {
      preClear,
      placed: placed === true,
      request: { roamingAllowed: true, targetSummary: summarizeTarget(rawTarget), targetSource: 'actual product WindowUiaObservationProvider output (not harness-upgraded)' },
      command: { status: res.status, ok: res.json?.ok ?? false, error: res.status === 422 ? 'approach_rejected' : null },
      event: summarizeEvent(ev),
      phase: snap?.phase ?? null,
      plan: snap?.plan ?? null,
      decision: ev?.decision ? { outcome: ev.decision.outcome, accepted: ev.decision.accepted, reason: ev.decision.reason } : null,
      boundsBefore,
      boundsAfter,
      boundsUnchanged,
      writes: {
        productWrites: stats?.productCount ?? null, setPositionCount: stats?.setPositionCount ?? null,
        outsideArbiter: stats?.outsideArbiter ?? null, writeRows: writes.length,
      },
      roamAfter: roam ? { state: roam.state, stopReason: roam.stopReason, writeCount: roam.writeCount } : null,
      motionActive: motion?.active ?? null,
      layerVisible: dom.present,
      domPromptVisible: Boolean(dom.prompt),
      rendererEvents: summarizeRendererEvents(rendererEvents),
      checks: { zeroWrites, boundsUnchanged, phaseLooking, planNotReachable, decisionLook, degradedRejected, degradeOk },
    };
    return { ok: degradeOk, details, zeroWrites, boundsUnchanged, phaseLooking, planNotReachable, decisionLook, boundsBefore, boundsAfter };
  }

  async function clickPetButton(testid) {
    if (!cdpSession) return { ok: false, reason: 'cdp-session-unavailable' };
    const info = await petPage.evaluate((tid) => {
      const btn = document.querySelector(`[data-testid="${tid}"]`);
      if (!btn) return { found: false };
      const r = btn.getBoundingClientRect();
      const x = r.x + r.width / 2;
      const y = r.y + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      const hitId = hit && typeof hit.closest === 'function'
        ? (hit.closest('[data-testid]')?.getAttribute('data-testid') ?? null) : null;
      return {
        found: true,
        rect: { x: +r.x.toFixed(2), y: +r.y.toFixed(2), width: +r.width.toFixed(2), height: +r.height.toFixed(2) },
        x: +x.toFixed(2), y: +y.toFixed(2),
        disabled: Boolean(btn.disabled),
        hitTestId: hitId,
        hitInsideButton: Boolean(hit && btn.contains(hit)),
        pointerEvents: getComputedStyle(btn).pointerEvents,
      };
    }, testid);
    if (!info.found) return { ok: false, reason: 'button-not-found', info };
    await petPage.evaluate(() => { window.__t7ClickLog = []; });
    await cdpSession.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: info.x, y: info.y, button: 'none', buttons: 0 });
    await cdpSession.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: info.x, y: info.y, button: 'left', buttons: 1, clickCount: 1 });
    await sleep(35);
    await cdpSession.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: info.x, y: info.y, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(220);
    const clickLog = await petPage.evaluate(() => (window.__t7ClickLog ?? []).slice());
    const clickDelivered = clickLog.some((e) => e.type === 'click' && e.isTrusted === true && e.targetTestId === testid);
    const record = {
      testid, method: 'CDP Input.dispatchMouseEvent', info, clickLog, clickDelivered,
      note: 'CDP 注入到 pet 窗口自身渲染进程坐标的鼠标事件（isTrusted 由 Chromium 输入管线生成）；非 OS 级硬件点击，不操作用户/目标应用。',
    };
    clickEventsLog.push({ at: new Date().toISOString(), ...record });
    return { ok: true, ...record };
  }

  const UI_SCENARIOS = {
    cancel: { button: 'pet-target-cancel', expectedStopReason: 'user-cancelled', expectStopped: true },
    reselect: { button: 'pet-target-reselect', expectedStopReason: 'reselect', expectStopped: true },
    confirm: { button: 'pet-target-confirm', expectedStopReason: null, expectStopped: false },
  };

  async function runUiClickScenario({ kind, fixturePos, targetId }) {
    const spec = UI_SCENARIOS[kind];
    const flow = await runApproachFlow({ key: `ui-${kind}`, label: `渲染层${kind}`, fixturePos, targetId, settleMs: 800 });
    const reachedIndicating = Boolean(flow.details &&
      flow.details.finalEvent?.snapshot?.phase === 'indicating' &&
      flow.details.finalEvent?.snapshot?.indication &&
      flow.details.dom?.present && flow.details.dom?.prompt);
    if (!reachedIndicating) {
      return {
        status: 'FAIL',
        details: { reason: 'approach-to-indicating-failed', flowChecks: flow.details?.checks ?? null, flow: flow.details ?? { reason: flow.reason, observation: flow.observation } },
      };
    }
    const preClickMain = await mainEvent();
    const preClickDom = await inspectIndicatorDom(petPage);
    const preClickBounds = await petBoundsNow();
    const rendererBefore = await readRendererEvents();
    const preClickFg = win32.fg();
    const preClickFocus = await petWindowFocused();
    const preClickActive = await activeElementNow();
    await resetStats();
    await setCapture({ captureWrites: true, captureStacks: true });
    const clickAt = Date.now();
    const click = await clickPetButton(spec.button);
    const fgAfterClick = win32.fg();
    const focusAfterClick = await petWindowFocused();
    const activeAfterClick = await activeElementNow();
    if (!click.ok || click.clickDelivered !== true) {
      return {
        status: 'UNCOVERED',
        details: {
          reason: click.ok ? 'cdp-click-not-delivered' : click.reason,
          click,
          fixtureObservation: flow.details.fixtureObservation,
          preClickPhase: preClickMain?.snapshot?.phase ?? null,
          preClickSessionId: preClickMain?.snapshot?.sessionId ?? null,
          note: 'CDP 真实点击未送达按钮；未使用 DOM .click() 冒充真机点击。',
        },
      };
    }
    if (spec.expectStopped) {
      let stoppedEv = null;
      try {
        stoppedEv = await waitEvent((ev) => ev.snapshot?.phase === 'stopped' && ev.snapshot?.sessionId === null &&
          ev.snapshot?.stopReason === spec.expectedStopReason, 4500, `ui-${kind}-stopped`);
      } catch {
        stoppedEv = await mainEvent().catch(() => null);
      }
      const stoppedObservedAt = Date.now();
      const layerGone = await waitLayer(false, 3000, `ui-${kind}-layer-gone`);
      const promptGone = await waitPrompt(false, 1500, `ui-${kind}-prompt-gone`);
      const domAtStop = await inspectIndicatorDom(petPage);
      const boundsAtStop = await petBoundsNow();
      const statsAtStop = await readStats();
      await sleep(900);
      const boundsAfterWait = await petBoundsNow();
      const statsAfterWait = await readStats();
      const mainAfterWait = await mainEvent();
      const rendererAfter = await readRendererEvents();
      const domAfterWait = await inspectIndicatorDom(petPage);
      const roamAfter = await petRoamSnapshot();
      const motionAfter = await petMotionSnapshot();
      const stats = statsAfterWait?.stats ?? null;
      const writesAfterWait = Array.isArray(statsAfterWait?.writes) ? statsAfterWait.writes : [];
      const stopSnap = stoppedEv?.snapshot ?? null;
      const oldSessionId = preClickMain?.snapshot?.sessionId ?? null;
      const preGen = preClickMain?.generation ?? 0;
      const stopGen = stoppedEv?.generation ?? null;
      const stopOk = Boolean(stoppedEv && stopSnap?.phase === 'stopped' && stopSnap?.sessionId === null &&
        stopSnap?.stopReason === spec.expectedStopReason && stopSnap?.target === null && stopSnap?.indication === null &&
        stoppedEv.decision?.outcome === 'stopped' && stoppedEv.decision?.accepted === true &&
        stoppedEv.decision?.reason === spec.expectedStopReason &&
        typeof stopGen === 'number' && stopGen > preGen);
      const zeroWritesAfterClick = Boolean(stats && stats.productCount === 0 && stats.setPositionCount === 0 &&
        stats.outsideArbiter === 0 && writesAfterWait.length === 0 &&
        (statsAtStop?.stats?.productCount ?? 0) === 0);
      const boundsFrozen = sameRect(boundsAtStop, boundsAfterWait, 0.01) &&
        sameRect(preClickBounds, boundsAfterWait, 0.5);
      const layerClean = layerGone === true && promptGone === true && domAtStop.present === false &&
        domAtStop.prompt === null && domAfterWait.present === false && domAfterWait.prompt === null;
      const rendererStopped = rendererAfter.some((e) => e.phase === 'stopped' &&
        e.stopReason === spec.expectedStopReason && e.decisionReason === spec.expectedStopReason &&
        e.sessionId === null);
      const stoppedIndex = rendererAfter.findIndex((e) => e.phase === 'stopped' &&
        e.stopReason === spec.expectedStopReason && e.sessionId === null);
      const noReviveRenderer = stoppedIndex >= 0 &&
        rendererAfter.slice(stoppedIndex + 1).every((e) => e.sessionId !== oldSessionId ||
          !['approaching', 'indicating', 'arrived', 'looking'].includes(e.phase));
      const noReviveMain = Boolean(mainAfterWait && mainAfterWait.snapshot?.phase === 'stopped' &&
        mainAfterWait.snapshot?.sessionId === null && mainAfterWait.generation === stopGen);
      const roamStopped = Boolean(roamAfter && ['stopped', 'idle'].includes(roamAfter.state));
      const motionIdle = motionAfter ? (motionAfter.active ?? null) === null : true;
      const fgAfter = fgAfterClick;
      const foregroundCheck = foregroundSnapshot(preClickFg, fgAfter, preClickFocus, focusAfterClick, preClickActive, activeAfterClick, flow.details.foreground.activation);
      if (foregroundCheck.fixtureForegroundBefore) foregroundRecords.push({ id: `ui:${kind}:after-click`, ...foregroundCheck });
      const checks = {
        clickDelivered: click.clickDelivered === true,
        stopOk, zeroWritesAfterClick, boundsFrozen, layerClean, rendererStopped,
        oldGenerationNotRevived: noReviveRenderer && noReviveMain, roamStopped, motionIdle,
        foregroundAfterClickUnchanged: foregroundCheck.fixtureForegroundBefore ? foregroundCheck.fgUnchanged : null,
        petFocusedAfterClickStillFalse: focusAfterClick?.focused === false,
        activeElementAfterClickNotButton: !String(activeAfterClick ?? '').startsWith('pet-target-'),
      };
      const hardChecks = ['clickDelivered', 'stopOk', 'zeroWritesAfterClick', 'boundsFrozen', 'layerClean', 'rendererStopped', 'oldGenerationNotRevived', 'roamStopped', 'motionIdle'];
      const pass = hardChecks.every((k) => checks[k] === true);
      const details = {
        kind,
        flow: {
          targetSummary: flow.details.targetSummary,
          fixtureObservation: flow.details.fixtureObservation,
          harnessNormalization: flow.details.harnessNormalization,
          movementId: flow.details.movementId,
          actualAnchor: flow.details.actualAnchor,
          deltaToAnchor: flow.details.deltaToAnchor,
          targetCenterCoveredByPet: flow.details.targetCenterCoveredByPet,
        },
        preClick: {
          phase: preClickMain?.snapshot?.phase ?? null,
          generation: preClickMain?.generation ?? null,
          sessionId: oldSessionId,
          bounds: preClickBounds,
          dom: { present: preClickDom.present, promptVisible: Boolean(preClickDom.prompt), promptTitle: preClickDom.prompt?.title ?? null, label: preClickDom.label },
        },
        click,
        stoppedEvent: summarizeEvent(stoppedEv),
        stopObservedAtOffsetMs: stoppedObservedAt - clickAt,
        layerGone, promptGone,
        domAtStop: { present: domAtStop.present, prompt: domAtStop.prompt },
        domAfterWait: { present: domAfterWait.present, prompt: domAfterWait.prompt },
        boundsAtStop, boundsAfterWait, boundsFrozen,
        writesAfterClick: {
          productWrites: stats?.productCount ?? null, setPositionCount: stats?.setPositionCount ?? null,
          outsideArbiter: stats?.outsideArbiter ?? null, writeRows: writesAfterWait.length,
          writesAtStop: statsAtStop?.stats?.productCount ?? null,
        },
        mainAfterWait: {
          phase: mainAfterWait?.snapshot?.phase ?? null, generation: mainAfterWait?.generation ?? null,
          sessionId: mainAfterWait?.snapshot?.sessionId ?? null,
        },
        rendererEventCounts: { before: rendererBefore.length, afterClick: rendererAfter.length, delta: rendererAfter.length - rendererBefore.length },
        rendererEvents: summarizeRendererEvents(rendererAfter),
        roamAfter: roamAfter ? { state: roamAfter.state, stopReason: roamAfter.stopReason, writeCount: roamAfter.writeCount } : null,
        motionActiveAfter: motionAfter?.active ?? null,
        foregroundAfterClick: foregroundCheck,
        checks,
      };
      return { status: pass ? 'PASS' : 'FAIL', details };
    }

    // confirm：在 indicating 应保持已确认/隐藏提示、不移动、不点目标应用、主进程事件不变
    await sleep(500);
    const mainAfter = await mainEvent();
    const boundsAfter = await petBoundsNow();
    const statsAfter = await readStats();
    const domAfter = await inspectIndicatorDom(petPage);
    const rendererAfter = await readRendererEvents();
    const fgAfter = fgAfterClick;
    const foregroundCheck = foregroundSnapshot(preClickFg, fgAfter, preClickFocus, focusAfterClick, preClickActive, activeAfterClick, flow.details.foreground.activation);
    if (foregroundCheck.fixtureForegroundBefore) foregroundRecords.push({ id: `ui:${kind}:after-click`, ...foregroundCheck });
    await sleep(700);
    const mainAfterWait = await mainEvent();
    const domAfterWait = await inspectIndicatorDom(petPage);
    const boundsAfterWait = await petBoundsNow();
    const statsAfterWait = await readStats();
    const stats = statsAfterWait?.stats ?? null;
    const writesAfterWait = Array.isArray(statsAfterWait?.writes) ? statsAfterWait.writes : [];
    const promptHidden = domAfter.prompt === null && domAfterWait.prompt === null;
    const layerRemains = domAfter.present === true && Boolean(domAfter.layer) &&
      domAfter.label === '目标位置' && sessionKeyMatches(domAfter.layer.session, mainAfter?.snapshot) &&
      domAfterWait.present === true && Boolean(domAfterWait.layer);
    const mainUnchanged = Boolean(mainAfter && preClickMain && mainAfter.generation === preClickMain.generation &&
      mainAfter.snapshot?.phase === 'indicating' && mainAfter.snapshot?.sessionId === preClickMain.snapshot?.sessionId &&
      mainAfter.snapshot?.target?.targetId === targetId && Boolean(mainAfter.snapshot?.indication) &&
      mainAfterWait?.generation === preClickMain.generation && mainAfterWait?.snapshot?.phase === 'indicating');
    const rendererUnchanged = rendererAfter.length === rendererBefore.length;
    const noMovement = sameRect(preClickBounds, boundsAfter, 0.01) && sameRect(preClickBounds, boundsAfterWait, 0.01);
    const zeroWritesAfterClick = Boolean(stats && stats.productCount === 0 && stats.setPositionCount === 0 &&
      stats.outsideArbiter === 0 && writesAfterWait.length === 0);
    const notTargetedApp = Boolean(foregroundCheck.fixtureForegroundBefore ? foregroundCheck.fgUnchanged : true) &&
      !String(activeAfterClick ?? '').startsWith('pet-target-') &&
      routeLog.every((r) => !FORBIDDEN_ROUTES.has(r.route));
    const checks = {
      clickDelivered: click.clickDelivered === true,
      promptHidden, layerRemains, confirmedStateIndicated: promptHidden && layerRemains && mainUnchanged,
      mainEventUnchanged: mainUnchanged, rendererEventsUnchanged: rendererUnchanged,
      noMovement, zeroWritesAfterClick, notTargetAppClicked: notTargetedApp,
      foregroundAfterClickUnchanged: foregroundCheck.fixtureForegroundBefore ? foregroundCheck.fgUnchanged : null,
      petFocusedAfterClickStillFalse: focusAfterClick?.focused === false,
    };
    const pass = checks.clickDelivered && checks.promptHidden && checks.layerRemains &&
      checks.mainEventUnchanged && checks.rendererEventsUnchanged && checks.noMovement &&
      checks.zeroWritesAfterClick && checks.notTargetAppClicked &&
      (checks.foregroundAfterClickUnchanged !== false) && checks.petFocusedAfterClickStillFalse;
    const clearAfterConfirm = await clearApproach(`ui-${kind}-postclear`);
    await sleep(650);
    const mainAfterClearWait = await mainEvent();
    const rendererAfterClear = await readRendererEvents();
    const domAfterClear = await inspectIndicatorDom(petPage);
    const clearOk = clearAfterConfirm.ok === true &&
      clearAfterConfirm.stopped?.snapshot?.phase === 'stopped' && clearAfterConfirm.layerGone === true &&
      domAfterClear.present === false && domAfterClear.prompt === null &&
      mainAfterClearWait?.snapshot?.phase === 'stopped' && mainAfterClearWait?.snapshot?.sessionId === null;
    const oldGen = preClickMain?.snapshot?.sessionId ?? null;
    const clearedIndex = rendererAfterClear.findIndex((e) => e.phase === 'stopped' && e.stopReason === 'cleared');
    const noReviveAfterClear = clearedIndex >= 0 &&
      rendererAfterClear.slice(clearedIndex + 1).every((e) => e.sessionId !== oldGen ||
        !['approaching', 'indicating', 'arrived', 'looking'].includes(e.phase));
    checks.postConfirmClearOk = clearOk;
    checks.oldGenerationNotRevivedAfterClear = noReviveAfterClear;
    const finalPass = pass && clearOk && noReviveAfterClear;
    const details = {
      kind,
      flow: {
        targetSummary: flow.details.targetSummary,
        fixtureObservation: flow.details.fixtureObservation,
        harnessNormalization: flow.details.harnessNormalization,
        movementId: flow.details.movementId,
        actualAnchor: flow.details.actualAnchor,
        deltaToAnchor: flow.details.deltaToAnchor,
        targetCenterCoveredByPet: flow.details.targetCenterCoveredByPet,
      },
      preClick: {
        phase: preClickMain?.snapshot?.phase ?? null,
        generation: preClickMain?.generation ?? null,
        sessionId: oldGen,
        bounds: preClickBounds,
        dom: { present: preClickDom.present, promptVisible: Boolean(preClickDom.prompt), promptTitle: preClickDom.prompt?.title ?? null, label: preClickDom.label },
      },
      click,
      afterClick: {
        dom: { present: domAfter.present, prompt: domAfter.prompt, label: domAfter.label, layerSession: domAfter.layer?.session ?? null, tone: domAfter.layer?.tone ?? null },
        domAfterWait: { present: domAfterWait.present, prompt: domAfterWait.prompt },
        main: {
          generation: mainAfter?.generation ?? null, phase: mainAfter?.snapshot?.phase ?? null,
          sessionId: mainAfter?.snapshot?.sessionId ?? null, targetId: mainAfter?.snapshot?.target?.targetId ?? null,
          indicationPresent: Boolean(mainAfter?.snapshot?.indication),
        },
        mainAfterWait: { generation: mainAfterWait?.generation ?? null, phase: mainAfterWait?.snapshot?.phase ?? null },
        bounds: boundsAfter, boundsAfterWait,
        writes: {
          productWrites: stats?.productCount ?? null, setPositionCount: stats?.setPositionCount ?? null,
          outsideArbiter: stats?.outsideArbiter ?? null, writeRows: writesAfterWait.length,
        },
        rendererEventCounts: { before: rendererBefore.length, afterClick: rendererAfter.length, delta: rendererAfter.length - rendererBefore.length },
        rendererEvents: summarizeRendererEvents(rendererAfter),
        foregroundAfterClick: foregroundCheck,
        confirmedInterpretationNote: 'indicating 相位点击确认：目标指示视图保持（高亮层仍在），本地 confirmed 状态隐藏确认提示；主进程 controlApproach confirm 对 indicating 直接返回 true 且不发新事件、不移动、不点击目标应用。',
      },
      postConfirmClear: {
        ...clearAfterConfirm,
        domAfterWait: { present: domAfterClear.present, prompt: domAfterClear.prompt },
        mainAfterWait: { phase: mainAfterClearWait?.snapshot?.phase ?? null, sessionId: mainAfterClearWait?.snapshot?.sessionId ?? null },
        rendererEventsAfterClear: summarizeRendererEvents(rendererAfterClear.slice(-6)),
      },
      checks,
    };
    return { status: finalPass ? 'PASS' : 'FAIL', details };
  }

  try {
    await requirePortsFree(ports);
    prepareIsolatedData(dataRoot);
    petToken = randomBytes(24).toString('hex');
    writeFileSync(path.join(dataRoot, 'pet-endpoints.json'), JSON.stringify({
      version: 1, updatedAt: new Date().toISOString(),
      mcp: { enabled: true, token: petToken },
      obs: { enabled: false, token: '', modelId: 'haru' },
    }), { encoding: 'utf8', mode: 0o600 });

    const tempElectronDir = path.join(rawDir, 'electron-dist');
    const tempElectronExe = path.join(tempElectronDir, 'electron.exe');
    mkdirSync(tempElectronDir, { recursive: true });
    cpSync(path.dirname(ELECTRON_EXE), tempElectronDir, { recursive: true });

    const next = await startNextDev({ port: DEV_PORT, dataRoot, rawDir, label: 'v79-t7-ac5' });
    resourceState = { next };
    const devUrl = `http://127.0.0.1:${DEV_PORT}`;
    const electron = await launchElectronTask7({
      dataRoot, userDataDir, rawDir, devUrl, debugPort: DEBUG_PORT, electronExe: tempElectronExe, label: 'v79-t7-ac5-electron',
    });
    resourceState.electron = electron;
    app = electron.app;
    await app.evaluate(task7MainPatch, Date.now());
    await setCapture({ captureWrites: true, captureStacks: true });
    discovery = await waitForDiscovery(dataRoot, 90_000);
    win32 = await loadWin32();
    if (!win32) throw new Error('koffi/Win32 不可用，无法安排自有 fixture 位置/前台/遮挡测点');
    fgHelper = makeForegroundHelper(win32);
    let electronEnv = null;
    try {
      electronEnv = await app.evaluate(({ app: electronApp }) => ({
        version: electronApp.getVersion(), isPackaged: electronApp.isPackaged, locale: electronApp.getLocale(),
      }));
    } catch { /* ignore */ }

    const displaysRes = await callChannel('/displays/list', {});
    geometry = displaysRes.json ?? {};
    displays = Array.isArray(geometry.displays) ? geometry.displays : [];
    displayIds = new Set(displays.map((d) => d.displayId));
    geometryVersion = geometry.geometryVersion ?? null;
    primaryDisplay = displays.find((d) => d.isPrimary) ?? displays[0] ?? null;
    if (!primaryDisplay) throw new Error('缺少显示器几何信息');

    // 启动固定 WPF UIA fixture（自有临时进程）到安全初始位置
    const initFixtureX = 700;
    const initFixtureY = 200;
    const mainReady = path.join(rawDir, 'fixture-main.ready');
    fixtureMain = launchFixture({ mode: 'main', title: MAIN_TITLE, x: initFixtureX, y: initFixtureY, readyFile: mainReady, rawDir, label: 'fixture-main' });
    mainInfo = await waitFixtureReady(fixtureMain);
    rawMainHandle = String(mainInfo.handle);
    rawMainPid = String(mainInfo.pid);
    await sleep(420);
    win32.setPos(mainInfo.hwnd, win32.HWND_TOP, initFixtureX, initFixtureY, 0, 0,
      win32.SWP_NOSIZE | win32.SWP_NOZORDER | win32.SWP_NOACTIVATE);
    await sleep(420);
    if (!(await waitFixtureListed(mainInfo.handle))) throw new Error('fixture 主窗口未出现在 /windows/list');

    // 打开隔离桌宠窗（真实 /pet/command action=open）
    let petOpenDetails = null;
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
            const url = page.url();
            if (!url.includes('/pet')) continue;
            const info = await page.evaluate(() => ({
              urlPath: location.pathname,
              petFlag: document.documentElement.dataset.pet === '1',
              hasStageRoot: Boolean(document.querySelector('[data-presence]')),
              hasBridgeOnApproachEvent: typeof window.wbfm?.pet?.onApproachEvent === 'function',
              hasBridgeGetApproachEvent: typeof window.wbfm?.pet?.getApproachEvent === 'function',
              hasBridgeControlApproach: typeof window.wbfm?.pet?.controlApproach === 'function',
            }));
            if (info.hasStageRoot) { pageFound = page; pageInfo = info; break; }
          } catch { /* page navigating */ }
        }
        if (pageFound) break;
        await sleep(300);
      }
      if (!pageFound) throw new Error(`等待 /pet 桌宠页面就绪超时（open=${JSON.stringify(openRes)}）`);
      petPage = pageFound;
      const hooked = await petPage.evaluate(() => {
        window.__t7ApproachEvents = [];
        window.__t7ClickLog = [];
        try { window.__t7ApproachUnsub?.(); } catch { /* ignore */ }
        const bridge = window.wbfm?.pet;
        if (typeof bridge?.onApproachEvent !== 'function') return false;
        window.__t7ApproachUnsub = bridge.onApproachEvent((e) => {
          try {
            window.__t7ApproachEvents.push({
              generation: e?.generation ?? null,
              phase: e?.snapshot?.phase ?? null,
              sessionId: e?.snapshot?.sessionId ?? null,
              epoch: e?.snapshot?.epoch ?? null,
              stopReason: e?.snapshot?.stopReason ?? null,
              decisionOutcome: e?.decision?.outcome ?? null,
              decisionReason: e?.decision?.reason ?? null,
              movementId: e?.snapshot?.movementId ?? null,
              windowGeneration: e?.windowGeneration ?? null,
            });
          } catch { /* ignore */ }
        });
        if (!window.__t7ClickHookInstalled) {
          window.__t7ClickHookInstalled = true;
          for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click']) {
            window.addEventListener(type, (event) => {
              try {
                const t = event.target;
                const el = t && typeof t.closest === 'function' ? t.closest('[data-testid]') : null;
                window.__t7ClickLog.push({
                  type: event.type, isTrusted: event.isTrusted,
                  targetTestId: el ? el.getAttribute('data-testid') : null,
                  clientX: Math.round(event.clientX), clientY: Math.round(event.clientY),
                });
              } catch { /* ignore */ }
            }, true);
          }
        }
        return true;
      });
      await sleep(700);
      cdpSession = await petPage.context().newCDPSession(petPage).catch(() => null);
      const bounds = await petBoundsNow();
      const ctx = await petSpatialContext();
      const isOpen = await petIsOpen();
      if (!bounds || !ctx || !ctx.windowGeneration) throw new Error(`桌宠窗上下文缺失 bounds=${JSON.stringify(bounds)} ctx=${JSON.stringify(ctx)}`);
      petInitial = { bounds, ctx };
      petWidth = bounds.width;
      petHeight = bounds.height;
      initialCtx = ctx;
      const ok = openRes.status === 200 && openRes.json?.ok === true && openRes.json?.open === true &&
        isOpen === true && bounds.width > 0 && bounds.height > 0 && ctx.windowGeneration >= 1 &&
        hooked === true && pageInfo.hasBridgeGetApproachEvent === true && pageInfo.hasBridgeControlApproach === true;
      petOpenDetails = {
        petStatusBeforeOpen: { status: statusBefore.status, ok: statusBefore.json?.ok ?? false, open: statusBefore.json?.open ?? null },
        openCommand: { status: openRes.status, ok: openRes.json?.ok ?? false, open: openRes.json?.open ?? null, modelId: openRes.json?.modelId ?? null },
        petPage: pageInfo,
        hookedRendererEvents: hooked,
        cdpSessionAvailable: Boolean(cdpSession),
        windowGeneration: ctx.windowGeneration,
        geometryVersion: ctx.geometryVersion,
        displayId: ctx.displayId,
        petBounds: bounds,
      };
      return { status: ok ? 'PASS' : 'FAIL', details: petOpenDetails };
    });
    if (!petInitial) throw new Error('桌宠窗未成功打开，后续矩阵无法执行');
    initialCtx = petInitial.ctx;
    workAreaDip = await app.evaluate(({ screen }, displayId) => {
      const list = screen.getAllDisplays();
      const d = list.find((item) => String(item.id) === String(displayId)) ?? screen.getPrimaryDisplay();
      return d.workArea;
    }, initialCtx.displayId);
    if (!workAreaDip || !(workAreaDip.width > 0 && workAreaDip.height > 0)) throw new Error('缺少主显示器工作区 DIP 信息');
    try {
      const rawWins = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => {
        let urlPath = '';
        try { urlPath = new URL(w.webContents.getURL()).pathname; } catch { urlPath = ''; }
        const buf = w.getNativeWindowHandle();
        const hwnd = buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0);
        return { id: w.id, urlPath, visible: w.isVisible(), focused: w.isFocused(), bounds: w.getBounds(), hwnd };
      }));
      const fgRawNow = win32.fg();
      electronWindowsDiag = rawWins.map((w) => ({
        id: w.id, urlPath: w.urlPath, visible: w.visible, focused: w.focused, bounds: w.bounds,
        handleDigest: digestHandle(w.hwnd), isForegroundHandle: String(w.hwnd) === String(fgRawNow),
      }));
      electronWindowsDiag.push({ foregroundDigestAtPetOpen: digestHandle(fgRawNow) });
    } catch { electronWindowsDiag = null; }

    const boundsDip = primaryDisplay.boundsDip;
    const boundsPhysical = primaryDisplay.boundsPhysical;
    const scale = primaryDisplay.scaleFactor;
    workAreaPhys = {
      x: boundsPhysical.x + (workAreaDip.x - boundsDip.x) * scale,
      y: boundsPhysical.y + (workAreaDip.y - boundsDip.y) * scale,
      width: workAreaDip.width * scale,
      height: workAreaDip.height * scale,
    };

    // 校准：真实 fixture 窗口与 Primary Action 元素的物理偏移（只读观察）
    const calibObs = await observeFixture('fixture-calibration');
    if (!calibObs.summary.window.listed || !calibObs.summary.element ||
        !calibObs.summary.element.spatialRectValid || !rectValid(calibObs.summary.element.rect)) {
      throw new Error(`fixture 校准观察失败：${JSON.stringify(calibObs.summary)}`);
    }
    const calibWinRect = calibObs.summary.window.spatialRect ?? calibObs.summary.window.rect;
    const offsetPhys = {
      x: calibObs.summary.element.rect.x - calibWinRect.x,
      y: calibObs.summary.element.rect.y - calibWinRect.y,
    };
    const windowPhysSize = { width: calibWinRect.width, height: calibWinRect.height };
    const buttonPhysSize = { width: calibObs.summary.element.rect.width, height: calibObs.summary.element.rect.height };
    calibration = {
      fixtureObservation: calibObs.summary,
      windowPhysSize,
      buttonPhysSize,
      offsetPhys,
      note: 'offsets 由真实 /windows/list + /uia/list 元素物理矩形校准；后续位置由 harness 仅移动自有 fixture 窗口实现。',
    };
    const maxWinX = Math.floor(workAreaPhys.x + workAreaPhys.width - windowPhysSize.width);
    const maxWinY = Math.floor(workAreaPhys.y + workAreaPhys.height - windowPhysSize.height);
    const clampWin = (x, y) => ({
      x: Math.min(maxWinX, Math.max(Math.round(workAreaPhys.x), Math.round(x))),
      y: Math.min(maxWinY, Math.max(Math.round(workAreaPhys.y), Math.round(y))),
    });
    const centerTargetPhysX = boundsPhysical.x + (workAreaDip.x + workAreaDip.width / 2 - boundsDip.x) * scale;
    const centerWinX = Math.round(centerTargetPhysX - offsetPhys.x - buttonPhysSize.width / 2);
    const winYForButtonDipY = (dipY) => Math.round(
      boundsPhysical.y + (dipY - boundsDip.y) * scale - offsetPhys.y,
    );
    positions = [
      { key: 'high', label: '工作区高处（上中部）', window: clampWin(centerWinX, winYForButtonDipY(140)) },
      { key: 'middle', label: '工作区中部', window: clampWin(centerWinX, winYForButtonDipY(520)) },
      { key: 'bottom', label: '工作区底部', window: clampWin(centerWinX, maxWinY) },
      { key: 'left-edge', label: '左边缘（中部高度）', window: clampWin(workAreaPhys.x + 16, winYForButtonDipY(520)) },
      { key: 'right-upper', label: '右侧高处（非边缘，补充）', window: clampWin(maxWinX, winYForButtonDipY(140)) },
    ];

    environment = {
      os: os.platform(),
      osRelease: os.release(),
      node: process.version,
      electron: electronEnv?.version ?? null,
      isPackaged: electronEnv?.isPackaged ?? null,
      fixtureKind: 'powershell-wpf-standard-controls',
      fixtureScript: 'scripts/avatar/v79-task2-uia-fixture.ps1',
      fixtureTitleSynthetic: MAIN_TITLE,
      blockerTitleSynthetic: BLOCKER_TITLE,
      win32ProbeAvailable: Boolean(win32),
      cdpSessionAvailable: Boolean(cdpSession),
      electronWindowsDiag,
      modelId: MODEL_ID,
      displayCount: displays.length,
      displays: displays.map((d) => ({
        displayId: d.displayId, isPrimary: d.isPrimary, scaleFactor: d.scaleFactor,
        boundsDip: d.boundsDip, boundsPhysical: d.boundsPhysical, geometryVersion: d.geometryVersion,
      })),
      geometryVersion,
      workAreaDip,
      workAreaPhys: {
        x: round(workAreaPhys.x, 2), y: round(workAreaPhys.y, 2),
        width: round(workAreaPhys.width, 2), height: round(workAreaPhys.height, 2),
      },
      localHour: localHourAtStart,
      dataRootLabel: 'D:/caches/temp/wbfm-v79-task7-ac5/data',
      rawDirLabel: 'D:/caches/temp/wbfm-v79-task7-ac5',
      repoHeadAtStart: currentHeadShort(),
      desktopDistNote: '由本轮运行前 pnpm --filter @wbfm/shared build 与 pnpm --filter @wbfm/desktop build 更新的 ignored dist',
    };

    // ── 1) 多目标位置（真实 WPF fixture + 真实只读观察 + approach 移动/指示）──
    for (let i = 0; i < positions.length; i += 1) {
      const pos = positions[i];
      await step(`multi-target-${pos.key}`, async () => {
        const flow = await runApproachFlow({
          key: `multi-${pos.key}`,
          label: pos.label,
          fixturePos: pos.window,
          targetId: `v79-t7-ac5-multi-${pos.key}`,
          settleMs: 950,
        });
        if (!flow.details) {
          return { status: 'FAIL', details: flow };
        }
        const details = {
          position: {
            key: pos.key, label: pos.label,
            requestedWindowPhysical: pos.window,
            actualWindowRectPhysical: flow.details.fixtureMove.after,
          },
          ...flow.details,
        };
        await clearApproach(`post-multi-${pos.key}`);
        if (flow.ok) return { status: 'PASS', details };
        if (flow.lookDegradeZero) {
          details.note = '该位置在当前工作区几何下未生成可达锚点（look_in_place/零移动），按实际降级结果记录，不强行按 PASS 处理。';
          return { status: 'UNCOVERED', details };
        }
        return { status: 'FAIL', details };
      });
    }

    // ── 3) 渲染层真实操作：CDP 点击取消/重选/确认 ─────────────────────────
    const highPos = positions.find((p) => p.key === 'high')?.window ?? positions[0].window;
    for (const kind of ['cancel', 'reselect', 'confirm']) {
      await step(`renderer-cdp-click-${kind}`, async () => {
        const out = await runUiClickScenario({ kind, fixturePos: highPos, targetId: `v79-t7-ac5-ui-${kind}` });
        return out;
      });
    }

    // ── 4) 前台/焦点不拦截汇总（来自上面真实 approach/indicating 场景）──────
    await step('indicator-non-interception-foreground-focus', async () => {
      const qualified = foregroundRecords.filter((r) => r.fixtureForegroundBefore === true);
      if (qualified.length === 0) {
        return {
          status: 'UNCOVERED',
          details: {
            reason: '未能将自有 fixture 安排为前台（前台锁限制），未对用户应用发送输入解锁',
            records: foregroundRecords,
          },
        };
      }
      const external = qualified.filter((r) => r.externalForegroundInterference === true);
      const productScoped = qualified.filter((r) => r.externalForegroundInterference !== true);
      if (productScoped.length === 0) {
        return {
          status: 'UNCOVERED',
          details: {
            reason: '全部合格场景的前台在到达后被外部窗口接管，无法评估产品自身是否保持前台（已如实记录外部窗口摘要）。',
            externalForegroundInterruptions: external,
            records: foregroundRecords,
          },
        };
      }
      const aggregate = {
        qualifiedScenarios: qualified.length,
        productScopedScenarios: productScoped.length,
        externalForegroundInterruptions: external.length,
        fgUnchangedAll: productScoped.every((r) => r.fgUnchanged === true),
        petFocusedStayedFalseAll: qualified.every((r) => r.petFocusedStayedFalse === true),
        activeElementUnchangedAll: qualified.every((r) => r.activeElementUnchanged === true),
        activeElementNotPromptButtonAll: qualified.every((r) => r.activeElementNotPromptButton === true),
      };
      const pass = aggregate.fgUnchangedAll && aggregate.petFocusedStayedFalseAll &&
        aggregate.activeElementUnchangedAll && aggregate.activeElementNotPromptButtonAll;
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          ...aggregate,
          externalInterruptionIds: external.map((r) => r.id),
          externalInterruptions: external,
          records: foregroundRecords,
          note: 'harness 通过 Win32 仅将自己启动的临时 WPF fixture 安排为前台；不调用 /windows/focus 或任何键盘/鼠标写路由；CDP 点击仅注入 pet 页自身。若到达后前台被非 fixture/非本隔离 Electron 的外部窗口接管（externalForegroundInterference=true），按 /windows/list 摘要如实标注并排除出 fgUnchangedAll，其余产品指标仍对全部合格场景校验。',
        },
      };
    });

    // ── 2) 遮挡/非前台/关闭（真实只读观察 + 产品 provider 复核 + 不可信目标零移动）──
    const occlFixturePos = positions.find((p) => p.key === 'middle')?.window ?? positions[1].window;
    let occlusionDetails = null;
    let closedDetails = null;
    let baselineProvider = null;
    let fgProviderRaw = null;
    let nonFgProviderRaw = null;
    let preCloseProviderRaw = null;
    const occlMoved = await moveFixtureTo(occlFixturePos, 'occlusion-fixture-move');
    const baselineActivation = await fgHelper.activateOwn(mainInfo.hwnd);
    await sleep(220);
    const baselineObs = await observeFixture('occlusion-baseline');
    try {
      const baselineRaw = await runProviderCallsRaw({
        rawDir, discovery,
        calls: [{
          id: 'occl-baseline',
          query: { kind: 'uia-element', targetId: 'v79-t7-ac5-occl-baseline', windowHandle: mainInfo.handle, name: 'Primary Action', controlType: 'Button' },
        }],
      });
      baselineProvider = sanitizeProviderResult(baselineRaw[0], mainInfo.pid);
    } catch (error) {
      baselineProvider = { id: 'occl-baseline', ok: false, error: sanitizeError(error) };
    }

    // 启动自有 blocker 窗口并覆盖 fixture
    const blockerReady = path.join(rawDir, 'fixture-blocker.ready');
    const fixtureRectNow = win32.windowRect(mainInfo.hwnd) ?? calibWinRect;
    const blockerLaunch = { x: Math.round(fixtureRectNow.x - 120), y: Math.round(fixtureRectNow.y - 100) };
    fixtureBlocker = launchFixture({
      mode: 'blocker', title: BLOCKER_TITLE, x: blockerLaunch.x, y: blockerLaunch.y, readyFile: blockerReady, rawDir, label: 'fixture-blocker',
    });
    blockerInfo = await waitFixtureReady(fixtureBlocker);
    rawBlockerHandle = String(blockerInfo.handle);
    rawBlockerPid = String(blockerInfo.pid);
    await sleep(360);
    const px = Math.round(fixtureRectNow.x - 40);
    const py = Math.round(fixtureRectNow.y - 40);
    const pw = Math.round(fixtureRectNow.width + 80);
    const ph = Math.round(fixtureRectNow.height + 80);
    win32.setPos(blockerInfo.hwnd, win32.HWND_TOPMOST, px, py, pw, ph, win32.SWP_SHOWWINDOW | win32.SWP_NOACTIVATE);
    await sleep(450);

    await step('occlusion-foreground-covered-observation', async () => {
      if (!baselineObs.summary.element || !rectValid(baselineObs.summary.element.rect)) {
        return { status: 'FAIL', details: { reason: '缺少基准 Primary Action 物理矩形', baseline: baselineObs.summary } };
      }
      const primaryPoint = {
        x: baselineObs.summary.element.rect.x + baselineObs.summary.element.rect.width / 2,
        y: baselineObs.summary.element.rect.y + baselineObs.summary.element.rect.height / 2,
      };
      // 尝试让 fixture 在前台同时被 topmost blocker 遮挡
      const fgAttempt = await fgHelper.activateOwn(mainInfo.hwnd);
      await sleep(180);
      win32.setPos(blockerInfo.hwnd, win32.HWND_TOPMOST, px, py, pw, ph,
        win32.SWP_NOMOVE | win32.SWP_NOSIZE | win32.SWP_NOACTIVATE);
      await sleep(320);
      const fgNow = win32.fg();
      const coveredRoot = win32.rootAt(primaryPoint.x, primaryPoint.y);
      const coveredByBlocker = coveredRoot === blockerInfo.hwnd;
      const fixtureForegroundWhileCovered = fgNow === mainInfo.hwnd && coveredByBlocker;
      const obs = await observeFixture('occlusion-foreground-covered');
      let providerRaw = [];
      let providerErr = null;
      try {
        providerRaw = await runProviderCallsRaw({
          rawDir, discovery,
          calls: [{
            id: 'occl-foreground',
            query: { kind: 'uia-element', targetId: 'v79-t7-ac5-occl-fg', windowHandle: mainInfo.handle, name: 'Primary Action', controlType: 'Button' },
          }],
        });
        fgProviderRaw = providerRaw[0]?.ok ? (providerRaw[0].result?.target ?? null) : null;
      } catch (error) {
        providerErr = sanitizeError(error);
      }
      const provider = providerRaw[0] ? sanitizeProviderResult(providerRaw[0], mainInfo.pid) : null;
      providerCallsLog.push({ phase: 'occlusion-foreground', provider });
      const providerNeverActionable = Boolean(provider && (provider.status !== 'unique' ||
        (provider.target?.actionable === false && provider.target?.approachAnchor === null)));
      const fgVerifiedCaveat = Boolean(fixtureForegroundWhileCovered && provider?.status === 'unique' &&
        provider?.target?.verificationState === 'verified');
      if (fgVerifiedCaveat) {
        findings.push({
          id: 'provider-occlusion-not-modeled',
          severity: 'needs-review',
          observed: {
            source: 'actual /uia/list + product WindowUiaObservationProvider',
            windowListIsForeground: obs.summary.window.isForeground ?? null,
            coveredByBlocker: true,
            providerStatus: provider?.status ?? null,
            verificationState: provider?.target?.verificationState ?? null,
            actionable: provider?.target?.actionable ?? null,
            approachAnchor: provider?.target?.approachAnchor ?? null,
          },
          note: '前台 fixture 被 topmost blocker 遮挡时，/windows/list 仍 isForeground=true，provider 仅凭 isForeground 判 verified，但 actionable 恒 false、approachAnchor=null；遮挡未被 provider 建模，V79-R0-3 的 actionable=false 边界满足。与 Task 2 证据一致。',
        });
      }
      occlusionDetails = {
        baseline: {
          activation: baselineActivation,
          observation: baselineObs.summary,
          provider: baselineProvider,
        },
        blockerPlacementPhysical: { x: px, y: py, width: pw, height: ph },
        blockerLaunch,
        primaryPoint,
        foregroundAttempt: fgAttempt,
        fixtureForegroundWhileCovered,
        coveredByBlocker,
        coveredRootDigest: digestHandle(coveredRoot),
        blockerRootDigest: digestHandle(blockerInfo.hwnd),
        observation: obs.summary,
        provider,
        providerErr,
      };
      const pass = coveredByBlocker && obs.summary.window.listed && Boolean(obs.summary.element) &&
        obs.summary.route.uiaOk && obs.summary.element.spatialRectValid &&
        providerNeverActionable && (!providerErr);
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          ...occlusionDetails,
          checks: {
            coveredByBlocker,
            observationListed: obs.summary.window.listed,
            elementPresent: Boolean(obs.summary.element),
            routeOk: obs.summary.route.uiaOk,
            providerNeverActionable,
            providerErr,
            fixtureForegroundBranch: fixtureForegroundWhileCovered,
          },
          caveats: fgVerifiedCaveat
            ? ['前台且被遮挡时 provider verificationState 仍为 verified（遮挡未建模），但 actionable=false 且 approachAnchor=null；本脚本不伪造 provider 结论，如实记录。']
            : (fixtureForegroundWhileCovered ? [] : ['未能构造“前台且被遮挡”状态，当前结果退化为非前台遮挡（isForeground=false）。']),
        },
      };
    });

    await step('occlusion-nonforeground-provider-downgrade', async () => {
      const blockerActivation = await fgHelper.activateOwn(blockerInfo.hwnd);
      await sleep(320);
      win32.setPos(blockerInfo.hwnd, win32.HWND_TOPMOST, px, py, pw, ph,
        win32.SWP_NOMOVE | win32.SWP_NOSIZE | win32.SWP_NOACTIVATE);
      await sleep(260);
      const fgNow = win32.fg();
      const fixtureForeground = fgNow === mainInfo.hwnd;
      const blockerForeground = fgNow === blockerInfo.hwnd;
      const primaryPoint = occlusionDetails?.primaryPoint ?? null;
      const coveredRoot = primaryPoint ? win32.rootAt(primaryPoint.x, primaryPoint.y) : null;
      const coveredByBlocker = coveredRoot === blockerInfo.hwnd;
      const obs = await observeFixture('occlusion-nonforeground');
      let providerRaw = [];
      let providerErr = null;
      try {
        providerRaw = await runProviderCallsRaw({
          rawDir, discovery,
          calls: [{
            id: 'occl-nonforeground',
            query: { kind: 'uia-element', targetId: 'v79-t7-ac5-occl-nonfg', windowHandle: mainInfo.handle, name: 'Primary Action', controlType: 'Button' },
          }],
        });
        nonFgProviderRaw = providerRaw[0]?.ok ? (providerRaw[0].result?.target ?? null) : null;
      } catch (error) {
        providerErr = sanitizeError(error);
      }
      const provider = providerRaw[0] ? sanitizeProviderResult(providerRaw[0], mainInfo.pid) : null;
      providerCallsLog.push({ phase: 'occlusion-nonforeground', provider });
      const windowNonForeground = obs.summary.window.listed && obs.summary.window.isForeground === false;
      const providerUnverified = Boolean(provider && provider.status === 'unique' &&
        provider.target?.verificationState === 'unverified' && provider.target?.actionable === false &&
        provider.target?.confidence === 0.5 && provider.target?.approachAnchor === null);
      const pass = blockerForeground && !fixtureForeground && coveredByBlocker && windowNonForeground &&
        obs.summary.route.uiaOk && Boolean(obs.summary.element) && providerUnverified && !providerErr;
      const details = {
        blockerActivation,
        fgDigest: digestHandle(fgNow),
        fixtureForeground,
        blockerForeground,
        coveredByBlocker,
        coveredRootDigest: digestHandle(coveredRoot),
        blockerRootDigest: digestHandle(blockerInfo.hwnd),
        observation: obs.summary,
        provider,
        providerErr,
        checks: { blockerForeground, fixtureNotForeground: !fixtureForeground, coveredByBlocker, windowNonForeground, routeOk: obs.summary.route.uiaOk, elementPresent: Boolean(obs.summary.element), providerUnverified, providerErr },
      };
      occlusionDetails = { ...(occlusionDetails ?? {}), nonForegroundBranch: details };
      return { status: pass ? 'PASS' : 'FAIL', details };
    });

    await step('reobserve-negative-during-approach', async () => {
      const subcases = [];
      const restoreFixture = async (label, { restoreMinimized = false } = {}) => {
        if (restoreMinimized) {
          try { win32.showWindow(mainInfo.hwnd, 9); } catch { /* ignore */ }
          await sleep(350);
        }
        await moveFixtureTo(occlFixturePos, `${label}-fixture-restore`);
        await fgHelper.activateOwn(mainInfo.hwnd);
        await sleep(200);
      };
      const blockerAway = {
        x: Math.round(workAreaPhys.x + 16), y: Math.round(workAreaPhys.y + 16), width: 420, height: 300,
      };
      if (blockerInfo) {
        win32.setPos(blockerInfo.hwnd, win32.HWND_NOTOPMOST, blockerAway.x, blockerAway.y,
          blockerAway.width, blockerAway.height, win32.SWP_SHOWWINDOW | win32.SWP_NOACTIVATE);
      }
      await restoreFixture('reobs-initial');
      const recordSub = (name, out) => subcases.push({ name, ok: out.ok, details: out.details });

      {
        const out = await runReobserveMutationScenario({
          key: 'foreground-changed', label: '移动中换前台', targetId: 'v79-t7-ac5-reobs-foreground',
          fixturePos: occlFixturePos,
          mutate: async () => {
            const r = await fgHelper.activateOwn(blockerInfo.hwnd);
            return {
              kind: 'foreground-own-blocker', blockerForeground: win32.fg() === blockerInfo.hwnd, activation: r,
            };
          },
          allowedReasons: ['target-unverified'],
          waitForMovement: true,
          mutationCheck: (m) => m?.blockerForeground === true,
        });
        recordSub('foreground-changed', out);
        await restoreFixture('reobs-after-fg');
      }

      {
        const out = await runReobserveMutationScenario({
          key: 'occluded', label: '移动中遮挡', targetId: 'v79-t7-ac5-reobs-occluded',
          fixturePos: occlFixturePos,
          mutate: async () => {
            const r = win32.windowRect(mainInfo.hwnd) ?? { x: 0, y: 0, width: 0, height: 0 };
            const rect = { x: r.x - 40, y: r.y - 40, width: r.width + 80, height: r.height + 80 };
            const set = win32.setPos(blockerInfo.hwnd, win32.HWND_TOPMOST, rect.x, rect.y,
              rect.width, rect.height, win32.SWP_SHOWWINDOW | win32.SWP_NOACTIVATE);
            await sleep(140);
            const after = win32.windowRect(blockerInfo.hwnd);
            const applied = Boolean(after && ['x', 'y', 'width', 'height']
              .every((k) => Math.abs(after[k] - rect[k]) <= 3));
            return { kind: 'occlude-by-own-blocker', set, blockerRect: rect, blockerRectAfter: after, applied };
          },
          allowedReasons: ['target-occluded', 'occluded', 'target-unverified'],
          waitForMovement: true,
          mutationCheck: (m) => m?.applied === true,
        });
        recordSub('occluded', out);
        if (blockerInfo) {
          win32.setPos(blockerInfo.hwnd, win32.HWND_NOTOPMOST, blockerAway.x, blockerAway.y,
            blockerAway.width, blockerAway.height, win32.SWP_SHOWWINDOW | win32.SWP_NOACTIVATE);
        }
        await restoreFixture('reobs-after-occluded');
      }

      {
        const out = await runReobserveMutationScenario({
          key: 'moved', label: '移动中目标移动', targetId: 'v79-t7-ac5-reobs-moved',
          fixturePos: occlFixturePos,
          mutate: async () => {
            const before = win32.windowRect(mainInfo.hwnd);
            const dx = 300;
            win32.setPos(mainInfo.hwnd, win32.HWND_TOP, before.x + dx, before.y, 0, 0,
              win32.SWP_NOSIZE | win32.SWP_NOZORDER | win32.SWP_NOACTIVATE);
            await sleep(220);
            const after = win32.windowRect(mainInfo.hwnd);
            return {
              kind: 'move-fixture-during-approach', dx, before, after,
              fgStillFixture: win32.fg() === mainInfo.hwnd,
              applied: Boolean(after && Math.abs(after.x - before.x) >= 250),
            };
          },
          allowedReasons: ['target-moved'],
          waitForMovement: true,
          mutationCheck: (m) => m?.applied === true,
        });
        recordSub('moved', out);
        await restoreFixture('reobs-after-moved');
      }

      {
        const out = await runReobserveMutationScenario({
          key: 'minimized', label: '移动中最小化', targetId: 'v79-t7-ac5-reobs-minimized',
          fixturePos: occlFixturePos,
          mutate: async () => {
            const beforeIconic = win32.isIconic(mainInfo.hwnd);
            const showRet = win32.showWindow(mainInfo.hwnd, 6);
            let afterIconic = false;
            const deadline = Date.now() + 1400;
            while (Date.now() < deadline) {
              afterIconic = win32.isIconic(mainInfo.hwnd);
              if (afterIconic) break;
              await sleep(60);
            }
            let fallbackUsed = false;
            if (!afterIconic) {
              fallbackUsed = true;
              win32.sendSysCommand(mainInfo.hwnd, win32.SC_MINIMIZE);
              await sleep(260);
              afterIconic = win32.isIconic(mainInfo.hwnd);
            }
            return {
              kind: 'minimize-fixture', beforeIconic, showRet, fallbackUsed, afterIconic,
              fgAfterMutationDigest: digestHandle(win32.fg()),
            };
          },
          allowedReasons: [
            'window-unavailable', 'target-unavailable', 'window-closed',
            'target-unverified', 'user-clicked-elsewhere', 'target-occluded',
          ],
          waitForMovement: true,
          mutationCheck: (m) => m?.beforeIconic === false && m?.afterIconic === true,
        });
        recordSub('minimized', out);
        await restoreFixture('reobs-after-minimized', { restoreMinimized: true });
      }

      {
        const out = await runStaleGenerationScenario({
          key: 'stale-generation', label: '旧 generation 替换', targetId: 'v79-t7-ac5-reobs-stale',
          fixturePos: occlFixturePos,
        });
        recordSub('stale-generation', out);
        await clearApproach('reobs-after-stale');
        await restoreFixture('reobs-after-stale-restore');
      }

      const pass = subcases.length === 5 && subcases.every((c) => c.ok === true);
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          note: '真实 /uia/list + 生产到达前只读 reobserve（pre-move/pre-arrival）与外置只读信号监控；场景中只操作自有 fixture/blocker，不操作用户窗口；route.uiaLatencyMs 记录真实 PowerShell UIA 只读路由耗时；stale-generation 真机为同 targetId 新 generation 替换旧会话，旧 Promise 晚到丢弃由 approach-reobserve.test / approach-manager-reobserve.test 覆盖。',
          blockerAway, subcases,
        },
      };
    });

    await step('approach-untrusted-target-zero-move', async () => {
      const startRect = {
        x: Math.round(workAreaDip.x + 8 + 180),
        y: Math.round(workAreaDip.y + workAreaDip.height - 32 - petHeight),
        width: petWidth, height: petHeight,
      };
      const subcases = [];
      const runCase = async (name, rawTarget) => {
        if (!rawTarget) {
          subcases.push({ name, available: false, status: 'UNCOVERED', reason: '缺少该分支的真实产品 provider 目标输出' });
          return;
        }
        if (!(typeof rawTarget.expiresAt === 'number' && rawTarget.expiresAt > Date.now())) {
          subcases.push({ name, available: false, status: 'UNCOVERED', reason: '真实 provider 目标已过期，不能作为未升级降级证据' });
          return;
        }
        const out = await runUntrustedApproach({ label: `untrusted-${name}`, rawTarget, startRect });
        await clearApproach(`post-untrusted-${name}`);
        subcases.push({ name, available: true, status: out.ok ? 'PASS' : 'FAIL', details: { ...out.details, targetExpired: false } });
      };
      const captureFreshRaw = async (id, targetId) => {
        try {
          const raw = await runProviderCallsRaw({
            rawDir, discovery,
            calls: [{
              id, query: { kind: 'uia-element', targetId, windowHandle: mainInfo.handle, name: 'Primary Action', controlType: 'Button' },
            }],
          });
          const target = raw[0]?.ok ? (raw[0].result?.target ?? null) : null;
          providerCallsLog.push({ phase: `untrusted-${id}`, provider: raw[0] ? sanitizeProviderResult(raw[0], mainInfo.pid) : null });
          return target;
        } catch (error) {
          providerCallsLog.push({ phase: `untrusted-${id}`, provider: { id, ok: false, error: sanitizeError(error) } });
          return null;
        }
      };
      const rectNow = win32?.windowRect(mainInfo.hwnd) ?? null;
      const cover = rectNow ? {
        x: rectNow.x - 40, y: rectNow.y - 40, width: rectNow.width + 80, height: rectNow.height + 80,
      } : null;
      if (blockerInfo && cover) {
        win32.setPos(blockerInfo.hwnd, win32.HWND_TOPMOST, cover.x, cover.y, cover.width, cover.height,
          win32.SWP_SHOWWINDOW | win32.SWP_NOACTIVATE);
        await fgHelper.activateOwn(blockerInfo.hwnd);
        await sleep(260);
        const freshNonFg = await captureFreshRaw('nonfg', 'v79-t7-ac5-untrusted-nonfg');
        await runCase('nonForegroundProviderTarget', freshNonFg);
        win32.setPos(blockerInfo.hwnd, win32.HWND_TOPMOST, cover.x, cover.y, cover.width, cover.height,
          win32.SWP_SHOWWINDOW | win32.SWP_NOACTIVATE);
        await fgHelper.activateOwn(mainInfo.hwnd);
        await sleep(260);
        const freshFgOccluded = await captureFreshRaw('fgoccl', 'v79-t7-ac5-untrusted-fgoccl');
        await runCase('foregroundOccludedProviderTarget', freshFgOccluded);
        const away = {
          x: Math.round(workAreaPhys.x + 16), y: Math.round(workAreaPhys.y + 16), width: 420, height: 300,
        };
        win32.setPos(blockerInfo.hwnd, win32.HWND_NOTOPMOST, away.x, away.y, away.width, away.height,
          win32.SWP_SHOWWINDOW | win32.SWP_NOACTIVATE);
        await fgHelper.activateOwn(mainInfo.hwnd);
        await sleep(240);
      } else {
        await runCase('nonForegroundProviderTarget', nonFgProviderRaw);
        await runCase('foregroundOccludedProviderTarget', fgProviderRaw);
      }
      const available = subcases.filter((c) => c.available);
      const pass = available.length === 2 && available.every((c) => c.status === 'PASS');
      const status = available.length === 0 ? 'UNCOVERED' : (pass ? 'PASS' : 'FAIL');
      return {
        status,
        details: {
          note: '使用本 step 内新鲜重新观察的真实 WindowUiaObservationProvider 未经 harness 升级的目标（actionable=false / unverified，未过期），验证 approach 降级且零窗口写/零移动；过期目标会被标记 UNCOVERED 而不是假通过。',
          startRect,
          subcases,
        },
      };
    });

    await step('fixture-closed-unavailable-no-move', async () => {
      // 关闭前取得新鲜的真实 provider 目标（仍为未升级 actionable=false 输出）
      let preCloseProvider = null;
      try {
        const preRaw = await runProviderCallsRaw({
          rawDir, discovery,
          calls: [{
            id: 'occl-preclose',
            query: { kind: 'uia-element', targetId: 'v79-t7-ac5-occl-preclose', windowHandle: mainInfo.handle, name: 'Primary Action', controlType: 'Button' },
          }],
        });
        preCloseProviderRaw = preRaw[0]?.ok ? (preRaw[0].result?.target ?? null) : null;
        preCloseProvider = preRaw[0] ? sanitizeProviderResult(preRaw[0], mainInfo.pid) : null;
        providerCallsLog.push({ phase: 'occlusion-preclose', provider: preCloseProvider });
      } catch (error) {
        preCloseProvider = { id: 'occl-preclose', ok: false, error: sanitizeError(error) };
      }
      const listedBefore = (await callChannel('/windows/list', {})).json?.windows?.some?.((w) => String(w.handle) === String(mainInfo.handle)) ?? false;
      let closeReobserve = null;
      if (fixtureMain) {
        closeReobserve = await runReobserveMutationScenario({
          key: 'close', label: '移动中关闭 fixture', targetId: 'v79-t7-ac5-reobs-close',
          fixturePos: occlFixturePos,
          mutate: async () => {
            const cleanup = await closeFixture(fixtureMain, mainInfo, win32);
            fixtureMain = null;
            fixtureMainCleanup = cleanup;
            await sleep(120);
            return {
              kind: 'close-fixture-during-approach', cleanup,
              applied: cleanup?.aliveAfter === false,
            };
          },
          allowedReasons: [
            'window-unavailable', 'target-unavailable', 'window-closed',
            'target-unverified', 'target-occluded', 'user-clicked-elsewhere',
          ],
          waitForMovement: true,
          mutationCheck: (m) => m?.applied === true,
        });
      }
      if (fixtureMain) {
        fixtureMainCleanup = await closeFixture(fixtureMain, mainInfo, win32);
        fixtureMain = null;
      }
      await sleep(300);
      const listAfter = await callChannel('/windows/list', {});
      const winsAfter = Array.isArray(listAfter.json?.windows) ? listAfter.json.windows : [];
      const listedAfter = winsAfter.some((w) => String(w.handle) === String(rawMainHandle));
      const uiaRes = await callChannel('/uia/list', { windowHandle: rawMainHandle, maxNodes: 200 });
      const uiaJson = uiaRes.json ?? {};
      const staleElements = Array.isArray(uiaJson.elements) ? uiaJson.elements.length : 0;
      let afterCloseProvider = null;
      let afterCloseErr = null;
      try {
        const afterRaw = await runProviderCallsRaw({
          rawDir, discovery,
          calls: [{
            id: 'occl-after-close',
            query: { kind: 'uia-element', targetId: 'v79-t7-ac5-occl-after-close', windowHandle: rawMainHandle, name: 'Primary Action', controlType: 'Button' },
          }],
        });
        afterCloseProvider = sanitizeProviderResult(afterRaw[0], null);
        providerCallsLog.push({ phase: 'occlusion-after-close', provider: afterCloseProvider });
      } catch (error) {
        afterCloseErr = sanitizeError(error);
      }
      const providerUnavailable = Boolean(afterCloseProvider && afterCloseProvider.status === 'unavailable' &&
        afterCloseProvider.reason === 'window-not-available');
      const staleRouteSafe = staleElements === 0;
      const startRect = {
        x: Math.round(workAreaDip.x + 8 + 180),
        y: Math.round(workAreaDip.y + workAreaDip.height - 32 - petHeight),
        width: petWidth, height: petHeight,
      };
      let untrustedAfterClose = null;
      if (preCloseProviderRaw) {
        untrustedAfterClose = await runUntrustedApproach({ label: 'untrusted-after-close', rawTarget: preCloseProviderRaw, startRect });
        await clearApproach('post-untrusted-after-close');
      }
      const noMoveAfterClose = Boolean(untrustedAfterClose && untrustedAfterClose.ok);
      const closeDuringApproachOk = closeReobserve?.ok === true;
      const pass = listedBefore && closeDuringApproachOk && listedAfter === false && staleRouteSafe &&
        providerUnavailable && !afterCloseErr && noMoveAfterClose;
      closedDetails = {
        preCloseProvider,
        listedBefore,
        reobserveCloseDuringApproach: closeReobserve ? { ok: closeReobserve.ok, details: closeReobserve.details } : null,
        fixtureCleanup: fixtureMainCleanup,
        listedAfter,
        staleUiaRoute: {
          httpStatus: uiaRes.status,
          error: uiaRes.status === 200 ? null : String(uiaJson?.error ?? uiaJson?.message ?? '').slice(0, 160),
          elementCount: staleElements,
        },
        afterCloseProvider,
        afterCloseErr,
        providerUnavailable,
        untrustedAfterClose: untrustedAfterClose ? untrustedAfterClose.details : null,
        checks: {
          listedBefore, closeDuringApproachCancelled: closeDuringApproachOk,
          listedAfterGone: listedAfter === false, staleRouteNoElements: staleRouteSafe,
          providerUnavailable, noMoveAfterClose,
        },
        note: '关闭 fixture 后观察 unavailable/window-not-available；关闭前经真实 actionable 目标验证“移动中关闭”被到达前只读 reobserve 取消（同时覆盖在 reobserve-negative-during-approach 的 close 子例）；untrustedAfterClose 仍验证原始 provider actionable=false 目标零移动/降级。',
      };
      return { status: pass ? 'PASS' : 'FAIL', details: closedDetails };
    });

    // 关闭自有 blocker（仅清理自有临时进程）
    if (fixtureBlocker) {
      blockerCleanup = await closeFixture(fixtureBlocker, blockerInfo, win32);
      fixtureBlocker = null;
    }

    // ── 只读/非拦截边界：写路由计数 0 ────────────────────────────────────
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
          providerProbeCalls: providerCallsLog.map((p) => ({ phase: p.phase, id: p.provider?.id ?? null, status: p.provider?.status ?? null })),
          cdpInputCalls: clickEventsLog.map((c) => ({ testid: c.testid, method: c.method, clickDelivered: c.clickDelivered })),
          harnessOwnWpfOsCalls: {
            fixtureMove: 'Win32 SetWindowPos on own temporary fixture',
            blockerMove: 'Win32 SetWindowPos on own temporary blocker',
            foreground: 'Win32 SetForegroundWindow on own fixture/blocker only',
            petPlacement: 'task7MainPatch setupBounds harness only (setupCount excluded from product writes)',
          },
          note: '仅调用只读 /displays/list、/windows/list、/uia/list 与 /pet/status、/pet/command 白名单；未调用 focus/mouse/keyboard/appLaunch/browser* 写路由。provider tsx 复核通过 WindowUiaObservationProvider 仅使用只读 windowList/uiaList；渲染层操作仅 CDP Input.dispatchMouseEvent 注入 pet 页自身坐标/按钮。',
        },
      };
    });

    // ── 边界：全屏桌面目标框 & 外部 provider 对照（如实 UNCOVERED）────────
    await step('boundary-fullscreen-desktop-frame', async () => ({
      status: 'UNCOVERED',
      details: {
        reason: 'Task 6 全屏目标指示层已经旁路桥接接入生产（TargetHighlightOverlay），但真机可见/穿透/焦点/多屏/清理验证属波次 2 T6-1 新增 overlay 真机矩阵；本矩阵不覆盖全屏桌面目标框（pet 窗口内裁剪高亮层由 approach-indicator 验证）。',
        task6BoundaryRef: 'docs/plan/archive/v7/v7.9/closure-plan.md T6-1（全屏 overlay 真机矩阵，波次 2）',
        observedTestId: 'pet-target-highlight-layer',
        projectionScope: 'pet-window-local-clipped',
      },
    }));
    await step('boundary-external-provider-not-installed', async () => ({
      status: 'UNCOVERED',
      details: {
        reason: '本轮仅验收内置 UIA/窗口只读 provider 与桌宠主链路；外部 provider（Tools3000/Windows-MCP）未安装/未启用对照，遵守边界未自动安装或修改用户环境。',
        taskRef: 'docs/plan/archive/v7/v7.9/tasks.md Task 3（可选只读适配器，非窄切片前置）',
      },
    }));

    // ── 清理隔离运行时 ────────────────────────────────────────────────────
    if (fixtureMain) {
      fixtureMainCleanup = await closeFixture(fixtureMain, mainInfo, win32);
      fixtureMain = null;
    }
    if (fixtureBlocker) {
      blockerCleanup = await closeFixture(fixtureBlocker, blockerInfo, win32);
      fixtureBlocker = null;
    }
    const runtimeCleanup = await cleanupRuntime({
      electron: resourceState?.electron,
      next: resourceState?.next,
      fixtureServer: null,
      ports,
      electronPid: resourceState?.electron?.pid ?? null,
    });
    resourceState = null;
    const fixtureProcessAlive = fixtureMainCleanup ? fixtureMainCleanup.aliveAfter === true : null;
    const blockerProcessAlive = blockerCleanup ? blockerCleanup.aliveAfter === true : null;
    const cleanup = {
      ...runtimeCleanup,
      fixtureCleanup: { main: fixtureMainCleanup, blocker: blockerCleanup },
      fixtureProcessAlive,
      blockerProcessAlive,
    };

    const failuresBeforeCleanup = checks.filter((c) => c.status === 'FAIL');
    const uncoveredBeforeCleanup = checks.filter((c) => c.status === 'UNCOVERED');
    const blocked = checks.filter((c) => c.status === 'BLOCKED');
    const evidence = {
      schema: '7.9-task7-ac5-matrix-evidence-v1',
      task: 'v7.9 Task 7 (AC-5 matrix extension)',
      capturedAt: new Date().toISOString(),
      startedAt,
      script: 'scripts/avatar/v79-task7-ac5-matrix.mjs',
      fixtureScript: 'scripts/avatar/v79-task2-uia-fixture.ps1',
      runCommand: 'node scripts/avatar/v79-task7-ac5-matrix.mjs',
      passed: false,
      status: 'pending',
      summary: { total: 0, passed: 0, failed: 0, uncovered: 0, blocked: 0 },
      matrix: checks,
      environment,
      ports: { nextDev: DEV_PORT, electronDebug: DEBUG_PORT },
      isolation: {
        dataRootLabel: 'D:/caches/temp/wbfm-v79-task7-ac5/data',
        userDataLabel: 'D:/caches/temp/wbfm-v79-task7-ac5/user-data',
        rawDirLabel: 'D:/caches/temp/wbfm-v79-task7-ac5',
        tempElectronCopyDirLabel: 'D:/caches/temp/wbfm-v79-task7-ac5/electron-dist',
        hostResolverRulesUsed: false,
        hostsOrEnvModified: false,
        aclOrDepsModified: false,
        petEndpointTokenRedacted: true,
        launchMode: 'direct (no WBFM_SANDBOX_HOST; isolated cwd rawDir)',
      },
      harnessNormalization: {
        note: '移动/指示场景：真实 /uia/list physicalGlobal rect 按 DisplayGeometry 转 dipGlobal，并由 harness 显式设 verificationState=verified、actionable=true；遮挡/关闭/不可信分支使用未经升级的真实产品 provider 输出（actionable=false）。',
      },
      taskReferences: {
        existingTask7Evidence: 'docs/plan/archive/v7/v7.9/evidence/task7-approach-indicator-20261218.json',
        task2Evidence: 'docs/plan/archive/v7/v7.9/evidence/task2-uia-fixture-20261218.json',
        task4Evidence: 'docs/plan/archive/v7/v7.9/evidence/task4-browser-observe-20261218.json',
        tasksDoc: 'docs/plan/archive/v7/v7.9/tasks.md Task 5/Task 6/Task 7 与 AC-5/AC-6/AC-7',
      },
      observations: {
        fixtureCalibration: calibration,
        targetPositions: positions.map((p) => ({ key: p.key, label: p.label, requestedWindowPhysical: p.window })),
        flows: flowsSummary,
        occlusion: occlusionDetails,
        closedFixture: closedDetails,
        providerCalls: providerCallsLog,
        clickEvents: clickEventsLog,
        routeCalls: routeLog,
      },
      cleanup,
      failures: failuresBeforeCleanup,
      uncovered: uncoveredBeforeCleanup,
      blockers: [],
      findings,
      notes,
    };

    evidence.matrix = checks;
    let failures = checks.filter((c) => c.status === 'FAIL');
    let uncovered = checks.filter((c) => c.status === 'UNCOVERED');
    evidence.failures = failures;
    evidence.uncovered = uncovered;
    evidence.notes = [
      ...notes,
      '仅通过隔离 Electron 控制通道调用只读 /displays/list、/windows/list、/uia/list；桌宠命令只调用 /pet/status 与 /pet/command（真实 pet Bearer）。',
      '多目标位置场景使用真实 WPF fixture（scripts/avatar/v79-task2-uia-fixture.ps1）并由 harness 通过 Win32 SetWindowPos 仅移动自有 fixture；观察结果来自真实 /windows/list + /uia/list，按 DisplayGeometry 规范化为 dipGlobal 并显式 verified/actionable=true（证据标注 harness 规范化）。',
      '遮挡/关闭/不可信分支不伪造 provider 结论：通过 tsx 加载产品 WindowUiaObservationProvider 复核；前台被 topmost blocker 遮挡时 provider verificationState 仍为 verified（遮挡未建模）但 actionable=false、approachAnchor=null；非前台分支为 unverified/0.5/actionable=false；关闭后 unavailable/window-not-available。真实记录 provider 输出与实际降级结果。',
      '渲染层取消/重选/确认通过 CDP Input.dispatchMouseEvent 注入 pet 窗口自身页面坐标真实点击按钮（记录 isTrusted 点击事件、hitTest 与按钮坐标），未使用 DOM .click() 冒充；该方式为渲染层输入注入而非 OS 级硬件点击，不操作用户/目标应用，目标应用点击路径保持 0。',
      'confirm 在 indicating 相位：主进程 controlApproach confirm 返回 true 且不发新事件（保持 indicating）；渲染层本地 confirmed 隐藏确认提示但保留高亮层，无移动/无窗口写/无目标应用点击；随后 clear 清理并验证旧 generation 不复活。',
      '移动写窗仅通过既有 PetRoamingController 单程路径与 PetWindowMotionArbiter；写计数/调用栈由 v78-task7-probes.task7MainPatch 仅工装统计（WBFM_T7=1）；每位置核对写窗全部经仲裁者、outsideArbiter=0、尺寸不变、到点后 0 写。',
      '本机 node_modules/electron/dist ACL 问题沿用既有可重复绕过：运行前复制既有 Electron 二进制到隔离临时目录启动；未改 ACL/依赖/系统环境/hosts。',
      '环境与工作区：隔离 Next dev 42351 / Electron CDP 43151 / 数据根 D:/caches/temp/wbfm-v79-task7-ac5；运行前更新 ignored dist（pnpm --filter @wbfm/shared build && pnpm --filter @wbfm/desktop build）；未修改任何产品源码/既有脚本/既有证据。',
      '未覆盖/边界：全屏桌面目标框（Task 6 波次 2 T6-1 overlay 真机矩阵覆盖，本矩阵 UNCOVERED）；外部 provider（Tools3000/Windows-MCP 未安装对照，UNCOVERED）；副屏/多显示器位置、记事本/Explorer/自绘应用等其他目标类别与 AC-7 主观评分不在本轮覆盖范围。',
      '已知产品边界如实保留：模型面 pet_approach 已按 D1-A 仅接受受信任一次性 targetRef（本脚本真机走内部本地 Bearer /pet/command 使用 harness 规范化 actionable=true 目标做移动/指示验收）；到达前只读 reobserve 已接生产并由 reobserve-negative-during-approach 与 fixture-closed 子例覆盖真实负例；遮挡/关闭分支使用未经升级的真实 provider 目标（actionable=false）验证零移动/降级。',
    ];
    // 脱敏扫描与清理确认（在写入前执行；扫描覆盖完整 evidence，含 notes）
    const rawJsonBeforeCleanup = JSON.stringify(evidence);
    const tokenAbsent = !petToken || !rawJsonBeforeCleanup.includes(petToken);
    const digitsPattern = (value) => value ? new RegExp(`(?<!\\d)${String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`) : null;
    const rawHandleAbsent = !rawMainHandle || !digitsPattern(rawMainHandle).test(rawJsonBeforeCleanup);
    const rawPidAbsent = !rawMainPid || !digitsPattern(rawMainPid).test(rawJsonBeforeCleanup);
    const rawBlockerHandleAbsent = !rawBlockerHandle || !digitsPattern(rawBlockerHandle).test(rawJsonBeforeCleanup);
    const rawBlockerPidAbsent = !rawBlockerPid || !digitsPattern(rawBlockerPid).test(rawJsonBeforeCleanup);
    const localUserPathAbsent = !(/[A-Za-z]:\\\\Users\\\\/i.test(rawJsonBeforeCleanup) || /[A-Za-z]:\\Users\\/i.test(rawJsonBeforeCleanup));
    const redactionPass = tokenAbsent && rawHandleAbsent && rawPidAbsent && rawBlockerHandleAbsent && rawBlockerPidAbsent && localUserPathAbsent;
    const cleanupOk = runtimeCleanup.allPortsFree === true && runtimeCleanup.electronProcessAlive === false &&
      fixtureProcessAlive === false && blockerProcessAlive === false;
    record('evidence-cleanup-and-redaction', cleanupOk && redactionPass ? 'PASS' : 'FAIL', {
      allPortsFree: runtimeCleanup.allPortsFree,
      portStates: runtimeCleanup.portStates,
      electronProcessAlive: runtimeCleanup.electronProcessAlive,
      fixtureProcessAlive,
      blockerProcessAlive,
      fixtureCleanup: { main: fixtureMainCleanup, blocker: blockerCleanup },
      cleanupSteps: runtimeCleanup.steps,
      redaction: {
        tokenAbsent, rawHandleAbsent, rawPidAbsent, rawBlockerHandleAbsent, rawBlockerPidAbsent,
        localUserPathAbsent, redactionPass,
        note: '证据仅保存脱敏摘要（句柄/PID 为 sha256 摘要；不含 pet token/原始 HWND/PID/本地用户路径）。',
      },
    });
    evidence.matrix = checks;
    failures = checks.filter((c) => c.status === 'FAIL');
    uncovered = checks.filter((c) => c.status === 'UNCOVERED');
    evidence.failures = failures;
    evidence.uncovered = uncovered;
    evidence.summary = {
      total: checks.length,
      passed: checks.filter((c) => c.status === 'PASS').length,
      failed: failures.length,
      uncovered: uncovered.length,
      blocked: blocked.length,
    };
    evidence.passed = failures.length === 0;
    evidence.status = failures.length > 0 ? 'failed' : ((uncovered.length || blocked.length) ? 'passed-with-uncovered' : 'passed');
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
    findings.push({ id: 'matrix-run-blocked', severity: 'blocker', message });
    if (fixtureMain) {
      fixtureMainCleanup = await closeFixture(fixtureMain, mainInfo, win32);
      fixtureMain = null;
    }
    if (fixtureBlocker) {
      blockerCleanup = await closeFixture(fixtureBlocker, blockerInfo, win32);
      fixtureBlocker = null;
    }
    const runtimeCleanup = await cleanupRuntime({
      electron: resourceState?.electron,
      next: resourceState?.next,
      fixtureServer: null,
      ports,
      electronPid: resourceState?.electron?.pid ?? null,
    });
    resourceState = null;
    const fixtureProcessAlive = fixtureMainCleanup ? fixtureMainCleanup.aliveAfter === true : false;
    const blockerProcessAlive = blockerCleanup ? blockerCleanup.aliveAfter === true : false;
    const cleanup = {
      ...runtimeCleanup,
      fixtureCleanup: { main: fixtureMainCleanup, blocker: blockerCleanup },
      fixtureProcessAlive,
      blockerProcessAlive,
    };
    const failures = checks.filter((c) => c.status === 'FAIL');
    const uncovered = checks.filter((c) => c.status === 'UNCOVERED');
    const evidence = {
      schema: '7.9-task7-ac5-matrix-evidence-v1',
      task: 'v7.9 Task 7 (AC-5 matrix extension)',
      capturedAt: new Date().toISOString(),
      startedAt,
      script: 'scripts/avatar/v79-task7-ac5-matrix.mjs',
      fixtureScript: 'scripts/avatar/v79-task2-uia-fixture.ps1',
      runCommand: 'node scripts/avatar/v79-task7-ac5-matrix.mjs',
      passed: false,
      status: 'blocked',
      summary: { total: checks.length, passed: checks.filter((c) => c.status === 'PASS').length, failed: failures.length, uncovered: uncovered.length, blocked: 0 },
      matrix: checks,
      environment: environment ?? { os: os.platform(), node: process.version, geometryVersion, dataRootLabel: 'D:/caches/temp/wbfm-v79-task7-ac5/data' },
      ports: { nextDev: DEV_PORT, electronDebug: DEBUG_PORT },
      isolation: {
        dataRootLabel: 'D:/caches/temp/wbfm-v79-task7-ac5/data',
        userDataLabel: 'D:/caches/temp/wbfm-v79-task7-ac5/user-data',
        rawDirLabel: 'D:/caches/temp/wbfm-v79-task7-ac5',
        hostsOrEnvModified: false,
        aclOrDepsModified: false,
        petEndpointTokenRedacted: true,
      },
      observations: { providerCalls: providerCallsLog, clickEvents: clickEventsLog, routeCalls: routeLog },
      cleanup,
      failures,
      uncovered,
      blockers: [{ stage: 'matrix-run', message }],
      findings,
      notes: ['真机流程未完整执行；详见 findings/blockers/cleanup。未伪造任何 PASS 数据。'],
    };
    await mkdir(path.dirname(outPath), { recursive: true });
    await writeFile(outPath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
    console.error(`[v79-t7-ac5] BLOCKED: ${message}`);
    console.log(JSON.stringify({ outPath, status: evidence.status, blockers: evidence.blockers, cleanup }, null, 2));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[v79-t7-ac5] fatal: ${sanitizeError(error)}`);
    process.exitCode = 1;
  });
}
