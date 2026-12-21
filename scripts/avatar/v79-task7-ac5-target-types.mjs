#!/usr/bin/env node
/**
 * v7.9 Task 7 AC-5 目标类型扩展真机验收矩阵：
 * 1) 高处文字（WPF TextBlock/UIA Text，产品 provider→kind=text）；
 * 2) 中部按钮（WPF Button/UIA Button，产品 provider→kind=button）；
 * 3) 底部目标（自有临时 WPF fixture 的合成 ListItem 与图标样 Button，明确标注 Synthetic，
 *    不冒充真实 Explorer/文件图标；provider→kind=file/button）；
 * 4) 多显示器：把 fixture 移到副屏，核对 /uia/list spatialRect displayId、dipGlobal 换算、
 *    桌宠在副屏的 approach 锚点/到达/指示与目标坐标一致；
 * 5) 真实 Notepad/Explorer/文件图标：遵守只读边界不启动/不操作用户应用，矩阵记 UNCOVERED 并写明原因。
 *
 * 隔离运行：独立 Next dev 42353 / Electron CDP 43153 / 数据根 D:/caches/temp/wbfm-v79-task7-ac5-types；
 * 不改 hosts/依赖/ACL/系统环境；不操作用户应用。
 *
 * 边界：
 * - 桌面控制通道只调用只读路由 /displays/list、/windows/list、/uia/list；
 * - 桌宠命令只走 /pet/status 与 /pet/command 白名单（真实 pet Bearer，等价 MCP pet_approach 映射路径）；
 * - 不调用 /windows/focus、/input/*、/app/launch、/browser*、/screen/snapshot 等写/激活/截屏路由；
 * - 临时 WPF fixture 由本脚本启动/关闭；Win32 只安排自有 fixture/自有 pet 工装窗口；
 * - 移动/指示验收场景使用由真实 /uia/list physicalGlobal 矩形换算的 dipGlobal 目标，并由 harness
 *   显式设 verificationState=verified、actionable=true（证据中明确标注 harness 规范化）；
 *   产品 provider 原始映射另以 tsx 只读复核，不伪造 provider 结论；
 * - 证据仅保留脱敏摘要（token/原始 HWND/PID/本地用户路径均不落盘）。
 *
 * 用法（运行前先 pnpm --filter @wbfm/shared build 与 pnpm --filter @wbfm/desktop build）：
 *   node scripts/avatar/v79-task7-ac5-target-types.mjs
 *     [--out=docs/plan/archive/v7/v7.9/evidence/task7-ac5-target-types-20261218.json]
 *     [--raw-dir=D:/caches/temp/wbfm-v79-task7-ac5-types]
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

const DEV_PORT = 42353;
const DEBUG_PORT = 43153;
const DEFAULT_RAW_DIR = 'D:/caches/temp/wbfm-v79-task7-ac5-types';
const DEFAULT_OUT = 'docs/plan/archive/v7/v7.9/evidence/task7-ac5-target-types-20261218.json';
const FIXTURE_SCRIPT = path.join(REPO_ROOT, 'scripts', 'avatar', 'v79-task2-uia-fixture.ps1');
const TSX_CLI = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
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
const UIA_KINDS = {
  button: 'button', checkbox: 'button', radiobutton: 'button', hyperlink: 'link', link: 'link',
  edit: 'text', text: 'text', document: 'text', pane: 'window', window: 'window',
  listitem: 'file', menuitem: 'point', tabitem: 'point',
};
function uiaKindFor(controlType) {
  return UIA_KINDS[String(controlType ?? '').trim().toLowerCase()] ?? 'point';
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
function currentHeadShort() {
  try {
    const out = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true });
    return out.status === 0 ? String(out.stdout).trim() : null;
  } catch { return null; }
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
    const ShowWindow = user32.func('bool __stdcall ShowWindow(uintptr_t h, int cmd)');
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
  } catch (error) {
    console.error('[v79-t7-ac5-types] loadWin32 failed:', String(error?.message ?? error));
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

async function launchElectron({ dataRoot, userDataDir, rawDir, devUrl, debugPort, electronExe, label }) {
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
  const rawDirLabel = path.resolve(options.rawDir) === path.resolve(DEFAULT_RAW_DIR) ? DEFAULT_RAW_DIR : 'custom-raw-dir';
  mkdirSync(rawDir, { recursive: true });
  for (const clean of [dataRoot, userDataDir, path.join(rawDir, 'electron-dist')]) {
    if (existsSync(clean)) rmSync(clean, { recursive: true, force: true });
  }
  const ports = [DEV_PORT, DEBUG_PORT];
  const startedAt = new Date().toISOString();
  const repoHead = currentHeadShort();
  const checks = [];
  const routeLog = [];
  const findings = [];
  const notes = [];
  const providerCallsLog = [];
  const foregroundRecords = [];
  const flowsSummary = [];
  const fixtureCleanups = [];
  const rawFixtures = [];
  const openFixtures = new Set();
  let fixtureObsCount = 0;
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
  let secondaryDisplay = null;
  let screenDisplays = [];
  let workAreaDip = null;
  let secondaryWorkAreaDip = null;
  let petInitial = null;
  let initialCtx = null;
  let petWidth = 270;
  let petHeight = 480;
  let environment = null;
  let electronWindowsDiag = null;

  const record = (id, status, details, error = null) => {
    const entry = { id, status, details: details ?? null, ...(error ? { error } : {}) };
    checks.push(entry);
    console.log(`[v79-t7-ac5-types] ${id}: ${status}${error ? ` err=${error}` : ''}`);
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
  const activeElementNow = () => petPage ? petPage.evaluate(() => {
    const ae = document.activeElement;
    return ae ? (ae.getAttribute('data-testid') || ae.tagName) : 'none';
  }).catch(() => 'none') : Promise.resolve('none');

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
  const waitLayer = async (present, timeoutMs) => {
    if (!petPage) return false;
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const seen = await petPage.evaluate(() => Boolean(document.querySelector('[data-testid="pet-target-highlight-layer"]'))).catch(() => false);
      if (seen === present) return true;
      if (Date.now() > deadline) return false;
      await sleep(90);
    }
  };
  const waitPrompt = async (present, timeoutMs) => {
    if (!petPage) return false;
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const seen = await petPage.evaluate(() => Boolean(document.querySelector('[data-testid="pet-target-confirm-prompt"]'))).catch(() => false);
      if (seen === present) return true;
      if (Date.now() > deadline) return false;
      await sleep(90);
    }
  };

  const clearApproach = async (label) => {
    const cur = await mainEvent().catch(() => null);
    const active = Boolean(cur && cur.snapshot?.phase !== 'stopped' && cur.snapshot?.phase !== 'idle' && cur.snapshot?.sessionId !== null);
    if (!active) {
      const layerGone = await waitLayer(false, 1500);
      return { skipped: true, currentEvent: summarizeEvent(cur), layerGone };
    }
    const res = await callPet('/pet/command', { action: 'approach', target: { action: 'clear' } });
    let stopped = null;
    try {
      stopped = await waitEvent((ev) => ev.snapshot?.phase === 'stopped' && ev.snapshot?.sessionId === null, 3500, `${label}-stopped`);
    } catch {
      stopped = await mainEvent().catch(() => null);
    }
    const layerGone = await waitLayer(false, 3000);
    const promptGone = await waitPrompt(false, 1500);
    return {
      status: res.status, ok: res.json?.ok ?? false,
      stopped: summarizeEvent(stopped), layerGone, promptGone,
    };
  };

  const workAreaFor = (display) => {
    if (!display) return null;
    const s = screenDisplays.find((d) => d.id === display.displayId);
    return s?.workArea ?? null;
  };
  const dipRectToPhysical = (display, rect) => ({
    x: display.boundsPhysical.x + (rect.x - display.boundsDip.x) * display.scaleFactor,
    y: display.boundsPhysical.y + (rect.y - display.boundsDip.y) * display.scaleFactor,
    width: rect.width * display.scaleFactor,
    height: rect.height * display.scaleFactor,
  });
  const dipPointToPhysical = (display, xDip, yDip) => ({
    x: display.boundsPhysical.x + (xDip - display.boundsDip.x) * display.scaleFactor,
    y: display.boundsPhysical.y + (yDip - display.boundsDip.y) * display.scaleFactor,
  });

  async function waitWindowListed(handle, timeoutMs = 15_000) {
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

  async function startFixture({ mode, title, label, x = 700, y = 200 }) {
    const readyFile = path.join(rawDir, `fixture-${label}.ready`);
    const fx = launchFixture({ mode, title, x, y, readyFile, rawDir, label });
    const info = await waitFixtureReady(fx);
    rawFixtures.push({ handle: String(info.handle), pid: String(info.pid) });
    const entry = { fx, info, mode, title, label, cleanup: null };
    openFixtures.add(entry);
    await sleep(360);
    win32.setPos(info.hwnd, win32.HWND_TOP, x, y, 0, 0,
      win32.SWP_NOSIZE | win32.SWP_NOZORDER | win32.SWP_NOACTIVATE);
    await sleep(360);
    const listed = await waitWindowListed(info.handle);
    if (!listed) {
      await stopFixture(entry);
      throw new Error(`fixture(${label}) 未出现在 /windows/list`);
    }
    return entry;
  }

  async function stopFixture(entry) {
    if (!entry) return null;
    if (!entry.cleanup) {
      entry.cleanup = await closeFixture(entry.fx, entry.info, win32);
      fixtureCleanups.push({ label: entry.label, mode: entry.mode, ...entry.cleanup });
    }
    openFixtures.delete(entry);
    return entry.cleanup;
  }

  async function waitWindowAt(handle, expectedX, expectedY, timeoutMs = 6000) {
    const deadline = Date.now() + timeoutMs;
    let rect = null;
    for (;;) {
      const res = await callChannel('/windows/list', {});
      const wins = Array.isArray(res.json?.windows) ? res.json.windows : [];
      const own = wins.find((w) => String(w.handle) === String(handle)) ?? null;
      rect = own?.rect ?? null;
      if (rect && Math.abs(rect.x - expectedX) <= 3 && Math.abs(rect.y - expectedY) <= 3) break;
      if (Date.now() > deadline) break;
      await sleep(180);
    }
    await sleep(240);
    return rect;
  }

  async function moveFixtureWindow(entry, x, y) {
    const before = win32.windowRect(entry.info.hwnd);
    win32.setPos(entry.info.hwnd, win32.HWND_TOP, Math.round(x), Math.round(y), 0, 0,
      win32.SWP_NOSIZE | win32.SWP_NOZORDER | win32.SWP_NOACTIVATE);
    const after = await waitWindowAt(entry.info.handle, Math.round(x), Math.round(y));
    return { label: entry.label, before, requested: { x: Math.round(x), y: Math.round(y) }, after };
  }

  async function observeTarget(entry, selector, label) {
    fixtureObsCount += 1;
    const displaysRes = await callChannel('/displays/list', {});
    const geom = displaysRes.json ?? {};
    const displaysNow = Array.isArray(geom.displays) ? geom.displays : [];
    const dIds = new Set(displaysNow.map((d) => d.displayId));
    const gVer = geom.geometryVersion ?? null;
    const windowsRes = await callChannel('/windows/list', {});
    const wins = Array.isArray(windowsRes.json?.windows) ? windowsRes.json.windows : [];
    const win = wins.find((w) => String(w.handle) === String(entry.info.handle)) ?? null;
    const uiaRes = await callChannel('/uia/list', { windowHandle: entry.info.handle, maxNodes: 200 });
    const json = uiaRes.json ?? {};
    const elements = Array.isArray(json.elements) ? json.elements : [];
    const pickExact = elements.find((e) => e?.automationId === selector.automationId &&
      (!selector.controlType || e?.controlType === selector.controlType)) ?? null;
    const pickTypeName = elements.find((e) => e?.controlType === selector.controlType && e?.name === selector.name) ?? null;
    const pickAutoId = elements.find((e) => e?.automationId === selector.automationId) ?? null;
    const el = pickExact ?? pickTypeName ?? pickAutoId ?? null;
    const matchMode = el ? (el === pickExact ? 'automationId+controlType' : (el === pickTypeName ? 'controlType+name' : 'automationId')) : null;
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
        processIdMatchesFixture: win.processId === entry.info.pid,
        titleSyntheticMatch: win.title === entry.title,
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
        windowTitleSyntheticMatch: json.windowTitle === entry.title,
        rootHandleMatches: String(json.windowHandle ?? '') === String(entry.info.handle),
        totalNodes: typeof json.totalNodes === 'number' ? json.totalNodes : null,
        elementCount: elements.length,
        controlTypes,
      },
      elementsObserved: elements.slice(0, 24).map((e) => ({
        controlType: e?.controlType ?? null,
        name: e?.name ?? null,
        automationId: e?.automationId ?? null,
        isOffscreen: e?.isOffscreen ?? null,
        virtualized: e?.virtualized ?? null,
        occlusion: e?.occlusion ?? null,
        rect: e?.rect ?? null,
      })),
      element: el ? {
        controlType: el.controlType,
        name: el.name,
        automationId: el.automationId ?? null,
        matchMode,
        runtimeIdDigest: digestText(el.runtimeId),
        runtimeIdPresent: Boolean(el.runtimeId),
        processIdMatchesFixture: el.processId === entry.info.pid,
        windowHandleDigest: digestHandle(el.windowHandle),
        windowHandleMatchesRoot: String(el.windowHandle ?? '') === String(entry.info.handle),
        rect: el.rect ?? null,
        spatialRect: rawSpatial,
        spatialRectValid: spatialValid,
        interactable: el.interactable === true,
        isOffscreen: el.isOffscreen ?? null,
        virtualized: el.virtualized ?? null,
        occlusion: el.occlusion ?? null,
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
      raw: el ? {
        runtimeId: el.runtimeId ?? null,
        automationId: el.automationId ?? null,
        windowHandle: el.windowHandle ?? null,
        processId: el.processId ?? null,
      } : null,
    };
  }

  async function placePetNeutral(display, waDip) {
    const rect = {
      x: Math.round(waDip.x + 24),
      y: Math.round(waDip.y + waDip.height - 12 - petHeight),
      width: petWidth, height: petHeight,
    };
    const placed = await setupPetBounds(rect);
    await sleep(320);
    const bounds = await petBoundsNow();
    const ctx = await petSpatialContext();
    return { requested: rect, placed: placed === true, bounds, ctx };
  }

  async function placeFixtureForZone(entry, selector, zone, display, waDip) {
    const pre = await observeTarget(entry, selector, 'calibration');
    const s = pre.summary;
    if (!s.window.listed || !s.element || !rectValid(s.element.rect) || !rectValid(s.window.rect)) {
      throw new Error(`fixture(${entry.label}) 校准观察失败：${JSON.stringify({ listed: s.window.listed, element: Boolean(s.element), route: s.route })}`);
    }
    const winRect = s.window.spatialRect ?? s.window.rect;
    const elRect = s.element.rect;
    const offsetPhys = { x: elRect.x - winRect.x, y: elRect.y - winRect.y };
    const waPhys = dipRectToPhysical(display, waDip);
    const centerDipY = zone === 'high'
      ? waDip.y + Math.min(140, waDip.height * 0.2)
      : (zone === 'middle'
        ? waDip.y + waDip.height / 2
        : waDip.y + waDip.height - 150);
    const maxX = waPhys.x + waPhys.width - winRect.width;
    const maxY = waPhys.y + waPhys.height - winRect.height;
    const ratios = [0.5, 0.35, 0.65, 0.3, 0.7, 0.25, 0.75, 0.15, 0.85];
    const attempts = [];
    let chosen = null;
    let lastRequested = null;
    let lastMoved = null;
    for (const ratio of ratios) {
      const centerDipX = waDip.x + waDip.width * ratio;
      const centerPhys = dipPointToPhysical(display, centerDipX, centerDipY);
      let winX = centerPhys.x - (offsetPhys.x + elRect.width / 2);
      let winY = centerPhys.y - (offsetPhys.y + elRect.height / 2);
      winX = Math.min(maxX, Math.max(waPhys.x, winX));
      winY = Math.min(maxY, Math.max(waPhys.y, winY));
      const moved = await moveFixtureWindow(entry, winX, winY);
      // 自有 fixture 先置前再探测遮挡，避免宿主普通窗口叠在上面把候选误判为 occluded
      await fgHelper.activateOwn(entry.info.hwnd);
      await sleep(260);
      const probe = await observeTarget(entry, selector, `zone-candidate-${ratio}`);
      const ps = probe.summary;
      const visible = Boolean(ps.element && ps.element.occlusion === 'visible' && ps.element.spatialRectValid &&
        ps.dipRect && ps.element.spatialRect?.displayId === display.displayId);
      const attempt = {
        ratio,
        requestedWindowPhysical: { x: Math.round(winX), y: Math.round(winY) },
        actualWindowRectPhysical: moved.after,
        elementFound: Boolean(ps.element),
        controlType: ps.element?.controlType ?? null,
        occlusion: ps.element?.occlusion ?? null,
        spatialDisplayId: ps.element?.spatialRect?.displayId ?? null,
        dipRect: ps.dipRect ?? null,
        visible,
      };
      attempts.push(attempt);
      lastRequested = attempt.requestedWindowPhysical;
      lastMoved = moved;
      if (visible) {
        chosen = { ratio, attempt };
        break;
      }
    }
    const finalAttempt = chosen?.attempt ?? attempts[attempts.length - 1];
    return {
      zone,
      calibrationWindowPhysical: winRect,
      calibrationElementPhysical: elRect,
      offsetPhys,
      expectedTargetCenterDip: { x: round(waDip.x + waDip.width * (chosen?.ratio ?? 0.5), 3), y: round(centerDipY, 3) },
      requestedWindowPhysical: finalAttempt?.requestedWindowPhysical ?? lastRequested,
      actualWindowRectPhysical: finalAttempt?.actualWindowRectPhysical ?? lastMoved?.after ?? null,
      chosenRatio: chosen?.ratio ?? null,
      visibleCandidateFound: Boolean(chosen),
      candidateAttempts: attempts,
      note: '候选水平位置依次尝试 [0.5, 0.35, 0.65, 0.3, 0.7, 0.25, 0.75, 0.15, 0.85] 工作区宽度比例，按真实 /uia/list 元素 occlusion=visible 选定合成目标放置点，避免宿主用户窗口遮挡。',
    };
  }

  async function placeFixtureOnSecondary(entry, selector, display, waDip) {
    const waPhys = dipRectToPhysical(display, waDip);
    const first = await moveFixtureWindow(entry, waPhys.x + 160, waPhys.y + 120);
    await fgHelper.activateOwn(entry.info.hwnd);
    await sleep(520);
    const pre = await observeTarget(entry, selector, 'secondary-calibration');
    const s = pre.summary;
    if (!s.window.listed || !rectValid(s.window.rect)) {
      throw new Error(`副屏 fixture(${entry.label}) 校准观察失败：${JSON.stringify({ listed: s.window.listed, route: s.route })}`);
    }
    const winRect = s.window.spatialRect ?? s.window.rect;
    const x = waPhys.x + Math.max(0, (waPhys.width - winRect.width) / 2);
    const y = waPhys.y + Math.max(0, (waPhys.height - winRect.height) / 2);
    const moved = await moveFixtureWindow(entry, x, y);
    return {
      firstMoveAfter: first.after,
      requestedWindowPhysical: { x: Math.round(x), y: Math.round(y) },
      actualWindowRectPhysical: moved.after,
      calibrationWindowPhysical: winRect,
      calibrationElementPhysical: s.element?.rect ?? null,
    };
  }

  function buildHarnessTarget({ entry, targetId, observationGeneration, obs, observedAt, expiresAt, kind, display }) {
    const raw = obs.raw ?? {};
    return {
      targetId,
      observationGeneration,
      providerIdentity: {
        provider: 'uia',
        windowHandle: String(raw.windowHandle || entry.info.handle),
        processId: typeof raw.processId === 'number' && raw.processId > 0 ? raw.processId : entry.info.pid,
        uiaPath: `RuntimeId:${raw.runtimeId || raw.automationId || 'target'}`.slice(0, 512),
      },
      kind,
      verificationState: 'verified',
      actionable: true,
      confidence: 0.8,
      targetRect: {
        space: 'dipGlobal',
        x: obs.summary.dipRect.x, y: obs.summary.dipRect.y,
        width: obs.summary.dipRect.width, height: obs.summary.dipRect.height,
        displayId: display.displayId,
        scaleFactor: display.scaleFactor,
        geometryVersion: geometryVersion,
        observedAt,
      },
      approachAnchor: null,
      observedAt,
      expiresAt,
    };
  }

  function harnessNormalizationFor(obs, selector, expectedKind, display) {
    return {
      source: `real /uia/list ${selector.controlType} element "${selector.name}" (temporary synthetic WPF fixture)`,
      rawSpatialRect: obs.summary.rawSpatialRect,
      dipRect: obs.summary.dipRect,
      expectedKind,
      displayId: display.displayId,
      formula: 'dipGlobal = display.boundsDip + (physicalGlobal - display.boundsPhysical) / display.scaleFactor',
      transformations: [
        'physicalGlobal→dipGlobal（按同一 DisplayGeometry/scaleFactor 换算）',
        'verificationState=verified（harness 按真实唯一观测构造）',
        'actionable=true（仅移动/指示验收场景显式升级；产品 provider 原始映射另以 tsx 只读复核，见 providerResult）',
      ],
      note: 'harness 规范化；不是原始 /uia/list 或 provider 的直接输出。',
    };
  }

  function foregroundSnapshot(fgBefore, fgAfter, petFocusBefore, petFocusAfter, activeBefore, activeAfter, activation, fixtureHwnd) {
    return {
      activation,
      fgBeforeDigest: digestHandle(fgBefore),
      fgAfterDigest: digestHandle(fgAfter),
      fixtureForegroundBefore: fgBefore === fixtureHwnd,
      fixtureForegroundAfter: fgAfter === fixtureHwnd,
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

  async function describeForegroundWindow(hwnd, entry) {
    if (!hwnd) return null;
    const digest = digestHandle(hwnd);
    const electronWin = (electronWindowsDiag ?? []).find((x) => x.handleDigest === digest) ?? null;
    let windowListMatch = null;
    let listed = false;
    try {
      const res = await callChannel('/windows/list', {});
      const wins = Array.isArray(res.json?.windows) ? res.json.windows : [];
      listed = Array.isArray(res.json?.windows);
      const w = wins.find((x) => digestHandle(x.handle) === digest) ?? null;
      if (w) {
        windowListMatch = {
          titleDigest: digestText(w.title),
          titleMatchesCurrentFixture: Boolean(entry) && w.title === entry.title,
          titleSyntheticFixture: typeof w.title === 'string' && w.title.startsWith('WBFM V79 AC5'),
          processIdMatchesCurrentFixture: Boolean(entry) && w.processId === entry.info.pid,
          processIdMatchesElectron: Boolean(resourceState?.electron?.pid) && w.processId === resourceState.electron.pid,
          rect: w.rect ?? null,
        };
      }
    } catch { /* ignore */ }
    const isOwn = Boolean(electronWin) ||
      windowListMatch?.processIdMatchesCurrentFixture === true ||
      windowListMatch?.processIdMatchesElectron === true;
    return {
      digest,
      matchesElectronWindowPath: electronWin?.urlPath ?? null,
      windowListMatch,
      externalInterference: listed && !isOwn,
    };
  }

  async function runTargetFlow({
    key, label, entry, selector, expectedKind, display, workAreaDip: flowWorkAreaDip,
    targetId, providerQuery, placementInfo, settleMs = 950,
  }) {
    const preClear = await clearApproach(`preclear-${key}`);
    await fgHelper.activateOwn(entry.info.hwnd);
    await sleep(140);
    const obs = await observeTarget(entry, selector, `${key}-fixture-observe`);
    const s = obs.summary;
    const harnessNormalization = harnessNormalizationFor(obs, selector, expectedKind, display);
    const observationChecks = {
      windowListed: s.window.listed === true,
      windowProcessMatchesFixture: s.window.processIdMatchesFixture === true,
      windowTitleSyntheticMatch: s.window.titleSyntheticMatch === true,
      elementFound: Boolean(s.element),
      controlTypeMatches: s.element?.controlType === selector.controlType,
      nameMatches: s.element?.name === selector.name,
      automationIdMatches: s.element?.automationId === selector.automationId,
      elementProcessMatchesFixture: s.element?.processIdMatchesFixture === true,
      spatialRectValid: s.element?.spatialRectValid === true && Boolean(s.dipRect),
      spatialDisplayMatches: s.element?.spatialRect?.displayId === display.displayId,
      windowSpatialDisplayMatches: s.window.spatialRect?.displayId === display.displayId,
      elementOcclusionVisible: s.element?.occlusion === 'visible',
      elementNotOffscreenOrVirtualized: s.element?.isOffscreen === false && s.element?.virtualized === false,
      elementInteractable: s.element?.interactable === true,
    };
    const observationOk = Object.values(observationChecks).every(Boolean);
    if (!observationOk) {
      const failed = {
        ok: false, reason: 'fixture-observation-failed', preClear, observation: s, harnessNormalization,
        observationChecks,
      };
      flowsSummary.push({ key, label, targetType: selector.controlType, expectedKind, observationFailed: true, status: 'FAIL' });
      return failed;
    }
    const predicted = predictApproachAnchor(s.dipRect, flowWorkAreaDip, { width: petWidth, height: petHeight });
    let startRect = null;
    if (predicted.status === 'reachable') {
      const anchorTopY = Math.round(predicted.anchor.y - petHeight);
      const targetCenterX = s.dipRect.x + s.dipRect.width / 2;
      const minCenter = flowWorkAreaDip.x + 8 + petWidth / 2;
      const maxCenter = flowWorkAreaDip.x + flowWorkAreaDip.width - 8 - petWidth / 2;
      const clampCenter = (cx) => Math.min(maxCenter, Math.max(minCenter, cx));
      const horizontalClear = (cx) => (cx + petWidth / 2 <= s.dipRect.x - 8) ||
        (cx - petWidth / 2 >= s.dipRect.x + s.dipRect.width + 8);
      const rawCandidates = [
        predicted.anchor.x <= targetCenterX ? predicted.anchor.x - 300 : predicted.anchor.x + 300,
        predicted.anchor.x <= targetCenterX ? predicted.anchor.x + 300 : predicted.anchor.x - 300,
        s.dipRect.x - petWidth / 2 - 80,
        s.dipRect.x + s.dipRect.width + petWidth / 2 + 80,
      ];
      let chosenCenter = null;
      let fallback = null;
      for (const raw of rawCandidates) {
        const cx = clampCenter(raw);
        const dist = Math.abs(cx - predicted.anchor.x);
        if (!fallback || dist > fallback.dist) fallback = { cx, dist };
        if (dist >= 100 && horizontalClear(cx)) { chosenCenter = cx; break; }
      }
      const centerX = chosenCenter ?? (fallback?.cx ?? clampCenter(predicted.anchor.x));
      const startY = Math.min(flowWorkAreaDip.y + flowWorkAreaDip.height - petHeight - 8, Math.max(flowWorkAreaDip.y + 8, anchorTopY));
      startRect = { x: Math.round(centerX - petWidth / 2), y: Math.round(startY), width: petWidth, height: petHeight };
    }
    if (!startRect) {
      const failed = {
        ok: false, reason: 'predicted-unreachable', preClear, observation: s,
        harnessNormalization, observationChecks, predictedAnchor: predicted,
      };
      flowsSummary.push({ key, label, targetType: selector.controlType, expectedKind, predictedUnreachable: true, predicted, targetRect: s.dipRect, status: 'FAIL' });
      return failed;
    }
    const placed = await setupPetBounds(startRect);
    await sleep(300);
    const boundsBefore = await petBoundsNow();
    const petCtxAtStart = await petSpatialContext();
    const petCtxMatchesDisplay = Boolean(petCtxAtStart &&
      petCtxAtStart.displayId === display.displayId &&
      petCtxAtStart.geometryVersion === geometryVersion &&
      Math.abs((petCtxAtStart.scaleFactor ?? 0) - display.scaleFactor) < 1e-9);
    const activation = await fgHelper.activateOwn(entry.info.hwnd);
    await sleep(220);
    const fgBefore = win32.fg();
    const petFocusBefore = await petWindowFocused();
    const activeBefore = await activeElementNow();

    await resetStats();
    await setCapture({ captureWrites: true, captureStacks: true });
    await resetRendererEvents();
    const fgPreCommand = win32.fg();
    const now = Date.now();
    const target = buildHarnessTarget({
      entry, targetId, observationGeneration: 1, obs, observedAt: now, expiresAt: now + 60_000,
      kind: expectedKind, display,
    });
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
    const foreground = foregroundSnapshot(fgBefore, fgAfter, petFocusBefore, petFocusAfter, activeBefore, dom.activeElement, activation, entry.info.hwnd);
    foreground.fgPreCommandDigest = digestHandle(fgPreCommand);
    foreground.fgPostCommandDigest = digestHandle(fgPostCommand);
    foreground.fgPreCommandMatchesBefore = foreground.fgPreCommandDigest === foreground.fgBeforeDigest;
    foreground.fgPostCommandMatchesPreCommand = foreground.fgPostCommandDigest === foreground.fgPreCommandDigest;
    if (fgAfter && fgAfter !== entry.info.hwnd) {
      const fgAfterMeta = await describeForegroundWindow(fgAfter, entry);
      foreground.fgAfterMeta = fgAfterMeta;
      foreground.externalForegroundInterference = fgAfterMeta?.externalInterference === true;
    } else {
      foreground.externalForegroundInterference = false;
    }
    if (foreground.fixtureForegroundBefore) foregroundRecords.push({ id: `flow:${key}`, ...foreground });

    let providerResult = null;
    let providerErr = null;
    try {
      const raw = await runProviderCallsRaw({
        rawDir, discovery,
        calls: [{
          id: `type-${key}-provider`,
          query: {
            kind: 'uia-element', targetId: `v79-t7-ac5-types-${key}-provider`,
            windowHandle: String(entry.info.handle),
            name: providerQuery.name, controlType: providerQuery.controlType,
          },
        }],
      });
      providerResult = sanitizeProviderResult(raw[0], entry.info.pid);
      providerCallsLog.push({ phase: `target-type-${key}`, provider: providerResult });
    } catch (error) {
      providerErr = sanitizeError(error);
    }
    const providerUnique = providerResult?.ok === true && providerResult?.status === 'unique';
    const providerKind = providerResult?.target?.kind ?? null;
    const providerKindMatches = providerUnique && providerKind === expectedKind;
    const providerTargetDisplayMatches = providerUnique &&
      providerResult?.target?.targetRect?.displayId === display.displayId &&
      providerResult?.target?.targetRect?.space === 'physicalGlobal';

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
    const indicationAnchor = finalSnap?.indication?.anchor ?? null;
    const anchorMatchesPredicted = Boolean(actualAnchor && predicted.anchor &&
      Math.abs(actualAnchor.x - predicted.anchor.x) <= 0.01 && Math.abs(actualAnchor.y - predicted.anchor.y) <= 0.01 &&
      actualAnchor.displayId === display.displayId && actualAnchor.geometryVersion === geometryVersion &&
      Math.abs((actualAnchor.scaleFactor ?? 0) - display.scaleFactor) < 1e-9);
    const indicationDisplayMatches = Boolean(indicationAnchor &&
      indicationAnchor.displayId === display.displayId && indicationAnchor.geometryVersion === geometryVersion);
    const indicationAnchorMatchesPlan = Boolean(indicationAnchor && actualAnchor &&
      Math.abs(indicationAnchor.x - actualAnchor.x) <= 0.01 &&
      Math.abs(indicationAnchor.y - actualAnchor.y) <= 0.01 &&
      indicationAnchor.displayId === actualAnchor.displayId);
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
    const lookDegradeZero = Boolean(httpOk && finalSnap?.phase === 'looking' && plan?.anchor === null &&
      stats && stats.productCount === 0 && sameRect(boundsBefore, boundsAfterWait, 0.01));
    const checksObj = {
      ...observationChecks,
      petCtxMatchesDisplay,
      providerUnique,
      providerKindMatches,
      providerTargetDisplayMatches,
      httpOk, approachingSeen, indicatingEvent, indicationMatches, indicationDisplayMatches, indicationAnchorMatchesPlan,
      planReachable, movementIdOk, winGenOk, decisionOk, anchorMatchesPredicted, arrivedAtAnchor, movedEnough,
      targetCenterNotCovered: !targetCenterCoveredByPet,
      writeStatsOk, postArrivalZero, roamStopped, motionIdle, boundsStableAfter, domOk, rendererOk,
    };
    const pass = Object.values(checksObj).every(Boolean);
    const details = {
      preClear,
      placement: placementInfo ?? null,
      fixtureObservation: s,
      harnessNormalization,
      targetType: {
        controlType: selector.controlType,
        name: selector.name,
        automationId: selector.automationId,
        expectedProviderKind: expectedKind,
        uiaKindMapping: uiaKindFor(selector.controlType),
        providerResult,
        providerErr,
      },
      targetSummary: summarizeTarget(target),
      predictedAnchor: predicted,
      startRect,
      boundsBefore,
      petCtxAtStart,
      petCtxMatchesDisplay,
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
      indicationAnchor,
      deltaToAnchor,
      anchorMatchesPredicted,
      indicationDisplayMatches,
      indicationAnchorMatchesPlan,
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
      key, label, targetType: selector.controlType, expectedKind, targetId, targetRectDip: s.dipRect, actualAnchor,
      movementId: finalSnap?.movementId ?? null, phase: finalSnap?.phase ?? null, targetCenterCoveredByPet,
      providerKind, status: pass ? 'PASS' : (planReachable ? 'FAIL' : (lookDegradeZero ? 'LOOK_DEGRADED' : 'FAIL')),
    });
    return {
      ok: pass, lookDegradeZero, details, obs, target, actualAnchor, predicted, targetCenter, providerResult,
    };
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

    const next = await startNextDev({ port: DEV_PORT, dataRoot, rawDir, label: 'v79-t7-ac5-types' });
    resourceState = { next };
    const devUrl = `http://127.0.0.1:${DEV_PORT}`;
    const electron = await launchElectron({
      dataRoot, userDataDir, rawDir, devUrl, debugPort: DEBUG_PORT, electronExe: tempElectronExe, label: 'v79-t7-ac5-types-electron',
    });
    resourceState.electron = electron;
    app = electron.app;
    await app.evaluate(task7MainPatch, Date.now());
    await setCapture({ captureWrites: true, captureStacks: true });
    discovery = await waitForDiscovery(dataRoot, 90_000);
    win32 = await loadWin32();
    if (!win32) throw new Error('koffi/Win32 不可用，无法安排自有 fixture/pet 位置');
    fgHelper = makeForegroundHelper(win32);
    let electronEnv = null;
    try {
      electronEnv = await app.evaluate(({ app: electronApp }) => ({
        version: electronApp.getVersion(), isPackaged: electronApp.isPackaged, locale: electronApp.getLocale(),
      }));
    } catch { /* ignore */ }
    const localHourAtStart = new Date().getHours();

    const displaysRes = await callChannel('/displays/list', {});
    geometry = displaysRes.json ?? {};
    displays = Array.isArray(geometry.displays) ? geometry.displays : [];
    displayIds = new Set(displays.map((d) => d.displayId));
    geometryVersion = geometry.geometryVersion ?? null;
    primaryDisplay = displays.find((d) => d.isPrimary) ?? displays[0] ?? null;
    if (!primaryDisplay) throw new Error('缺少显示器几何信息');
    screenDisplays = await app.evaluate(({ screen }) => screen.getAllDisplays().map((d) => ({
      id: String(d.id), bounds: d.bounds, workArea: d.workArea, scaleFactor: d.scaleFactor,
    })));
    workAreaDip = workAreaFor(primaryDisplay);
    if (!workAreaDip || !(workAreaDip.width > 0 && workAreaDip.height > 0)) throw new Error('缺少主显示器工作区 DIP 信息');
    const secondaryCandidates = displays.filter((d) => d.displayId !== primaryDisplay.displayId && !d.isPrimary &&
      d.boundsDip.width >= 900 && d.boundsDip.height >= 600 && Boolean(workAreaFor(d)));
    secondaryDisplay = secondaryCandidates.find((d) => Math.abs(d.scaleFactor - primaryDisplay.scaleFactor) < 1e-9) ?? secondaryCandidates[0] ?? null;
    secondaryWorkAreaDip = secondaryDisplay ? workAreaFor(secondaryDisplay) : null;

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
        return true;
      });
      await sleep(700);
      cdpSession = await petPage.context().newCDPSession(petPage).catch(() => null);
      const bounds = await petBoundsNow();
      const ctx = await petSpatialContext();
      const isOpen = await app.evaluate(() => {
        const pm = globalThis.__wbfmPetManager;
        return pm ? pm.isOpen() : null;
      });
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

    electronWindowsDiag = null;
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

    environment = {
      os: os.platform(),
      osRelease: os.release(),
      node: process.version,
      electron: electronEnv?.version ?? null,
      isPackaged: electronEnv?.isPackaged ?? null,
      fixtureKind: 'powershell-wpf-synthetic-targets',
      fixtureScript: 'scripts/avatar/v79-task2-uia-fixture.ps1',
      fixtureModesAdded: ['text', 'button', 'bottom'],
      fixtureModesExistingPreserved: ['main', 'blocker', 'custom', 'virtualized'],
      win32ProbeAvailable: Boolean(win32),
      cdpSessionAvailable: Boolean(cdpSession),
      electronWindowsDiag,
      modelId: MODEL_ID,
      displayCount: displays.length,
      displays: displays.map((d) => ({
        displayId: d.displayId, isPrimary: d.isPrimary, scaleFactor: d.scaleFactor,
        boundsDip: d.boundsDip, boundsPhysical: d.boundsPhysical, geometryVersion: d.geometryVersion,
        workAreaDip: workAreaFor(d),
      })),
      geometryVersion,
      workAreaDip,
      primaryDisplayId: primaryDisplay.displayId,
      secondaryDisplay: secondaryDisplay ? {
        displayId: secondaryDisplay.displayId, isPrimary: secondaryDisplay.isPrimary,
        scaleFactor: secondaryDisplay.scaleFactor, boundsDip: secondaryDisplay.boundsDip,
        boundsPhysical: secondaryDisplay.boundsPhysical, workAreaDip: secondaryWorkAreaDip,
        geometryVersion: secondaryDisplay.geometryVersion,
      } : null,
      localHour: localHourAtStart,
      dataRootLabel: `${DEFAULT_RAW_DIR}/data`,
      rawDirLabel,
      repoHeadAtStart: repoHead,
      desktopDistNote: '由本轮运行前 pnpm --filter @wbfm/shared build 与 pnpm --filter @wbfm/desktop build 更新的 ignored dist',
    };

    const PRIMARY_SPECS = {
      'high-text': {
        key: 'high-text',
        label: '高处文字（WPF TextBlock / UIA Text）',
        fixtureMode: 'text',
        fixtureTitle: 'WBFM V79 AC5 High Text Synthetic Fixture',
        fixtureLabel: 'high-text',
        selector: { automationId: 'highTextTarget', controlType: 'Text', name: 'High Section Heading' },
        expectedKind: 'text',
        zone: 'high',
        targetId: 'v79-t7-ac5-types-high-text',
        syntheticRequired: false,
      },
      'middle-button': {
        key: 'middle-button',
        label: '中部按钮（WPF Button / UIA Button）',
        fixtureMode: 'button',
        fixtureTitle: 'WBFM V79 AC5 Middle Button Synthetic Fixture',
        fixtureLabel: 'middle-button',
        selector: { automationId: 'middleButtonTarget', controlType: 'Button', name: 'Middle Action Button' },
        expectedKind: 'button',
        zone: 'middle',
        targetId: 'v79-t7-ac5-types-middle-button',
        syntheticRequired: false,
      },
      'bottom-listitem': {
        key: 'bottom-listitem',
        label: '底部合成 ListItem（WPF ListBoxItem / UIA ListItem，明确标注 Synthetic，非真实文件图标）',
        fixtureMode: 'bottom',
        fixtureTitle: 'WBFM V79 AC5 Bottom Synthetic Targets Fixture',
        fixtureLabel: 'bottom-listitem',
        selector: { automationId: 'bottomSyntheticFileItem', controlType: 'ListItem', name: 'Synthetic File Row A (not a real file)' },
        expectedKind: 'file',
        zone: 'bottom',
        targetId: 'v79-t7-ac5-types-bottom-listitem',
        syntheticRequired: true,
      },
      'bottom-icon-button': {
        key: 'bottom-icon-button',
        label: '底部合成图标样 Button（WPF Button / UIA Button，明确标注 Synthetic，非真实文件图标）',
        fixtureMode: 'bottom',
        fixtureTitle: 'WBFM V79 AC5 Bottom Synthetic Targets Fixture',
        fixtureLabel: 'bottom-icon-button',
        selector: { automationId: 'bottomSyntheticIconButton', controlType: 'Button', name: 'Synthetic Icon Button (not a real file icon)' },
        expectedKind: 'button',
        zone: 'bottom',
        targetId: 'v79-t7-ac5-types-bottom-icon-button',
        syntheticRequired: true,
      },
    };

    const zoneMetrics = (dipRect, wa) => {
      if (!dipRect) return null;
      const centerX = dipRect.x + dipRect.width / 2;
      const centerY = dipRect.y + dipRect.height / 2;
      return {
        centerX: round(centerX, 3), centerY: round(centerY, 3),
        xRatio: round((centerX - wa.x) / wa.width, 4),
        yRatio: round((centerY - wa.y) / wa.height, 4),
        insideWorkArea: centerX >= wa.x && centerX <= wa.x + wa.width && centerY >= wa.y && centerY <= wa.y + wa.height,
      };
    };
    const zoneOkFor = (zone, metrics) => {
      if (!metrics || !metrics.insideWorkArea) return false;
      const xOk = metrics.xRatio >= 0.05 && metrics.xRatio <= 0.95;
      if (zone === 'high') return xOk && metrics.yRatio >= 0 && metrics.yRatio <= 0.30;
      if (zone === 'middle') return xOk && metrics.yRatio >= 0.35 && metrics.yRatio <= 0.65;
      if (zone === 'bottom') return xOk && metrics.yRatio >= 0.70 && metrics.yRatio <= 1;
      return false;
    };

    async function executePrimaryTargetStep(stepId, spec) {
      await step(stepId, async () => {
        let entry = null;
        try {
          await clearApproach(`preclear-${spec.key}`);
          const neutral = await placePetNeutral(primaryDisplay, workAreaDip);
          entry = await startFixture({ mode: spec.fixtureMode, title: spec.fixtureTitle, label: spec.fixtureLabel });
          const placement = await placeFixtureForZone(entry, spec.selector, spec.zone, primaryDisplay, workAreaDip);
          const flow = await runTargetFlow({
            key: spec.key, label: spec.label, entry, selector: spec.selector, expectedKind: spec.expectedKind,
            display: primaryDisplay, workAreaDip, targetId: spec.targetId,
            providerQuery: { name: spec.selector.name, controlType: spec.selector.controlType },
            placementInfo: placement,
          });
          const postClear = await clearApproach(`post-${spec.key}`);
          if (!flow.details) {
            const details = { preClearNeutral: neutral, placement, postClear, ...flow };
            if (placement.visibleCandidateFound === false && flow.reason === 'fixture-observation-failed') {
              details.reason = 'host-window-occlusion-no-visible-candidate';
              return { status: 'UNCOVERED', details };
            }
            return { status: flow.lookDegradeZero ? 'UNCOVERED' : 'FAIL', details };
          }
          const obsDip = flow.details.fixtureObservation?.dipRect ?? null;
          const metrics = zoneMetrics(obsDip, workAreaDip);
          const placementOk = zoneOkFor(spec.zone, metrics);
          let syntheticLabeling = null;
          let syntheticLabelingOk = true;
          if (spec.syntheticRequired) {
            const observed = flow.details.fixtureObservation?.elementsObserved ?? [];
            const caption = observed.find((e) => /SYNTHETIC bottom targets/i.test(String(e.name ?? '')))?.name ?? null;
            const itemNames = observed.filter((e) => e.controlType === 'ListItem' || e.automationId === 'bottomSyntheticIconButton').map((e) => e.name);
            syntheticLabeling = {
              fixtureTitleContainsSynthetic: String(entry.title).includes('Synthetic'),
              caption,
              targetName: spec.selector.name,
              siblingObservedNames: itemNames,
              captionMarksSyntheticNotReal: /synthetic/i.test(String(caption ?? '')) && /not real/i.test(String(caption ?? '')),
              targetMarksSyntheticNotReal: /synthetic/i.test(spec.selector.name) && /not a real/i.test(spec.selector.name),
            };
            syntheticLabelingOk = syntheticLabeling.fixtureTitleContainsSynthetic && syntheticLabeling.captionMarksSyntheticNotReal &&
              syntheticLabeling.targetMarksSyntheticNotReal && syntheticLabeling.siblingObservedNames.length >= 2;
          }
          const allChecks = { ...flow.details.checks, zonePlacementOk: placementOk, syntheticLabelingOk };
          const pass = Object.values(allChecks).every(Boolean);
          const details = {
            ...flow.details,
            targetType: {
              ...flow.details.targetType,
              label: spec.label,
              automationId: spec.selector.automationId,
              expectedKind: spec.expectedKind,
              providerKind: flow.providerResult?.target?.kind ?? null,
              synthetic: spec.syntheticRequired,
              syntheticLabeling,
            },
            preClearNeutral: neutral,
            placement: {
              ...placement,
              actualTargetDipRect: obsDip,
              zoneMetrics: metrics,
              zonePlacementOk: placementOk,
            },
            postClear,
            checks: allChecks,
          };
          return { status: pass ? 'PASS' : 'FAIL', details };
        } finally {
          try { await clearApproach(`finally-clear-${spec.key}`); } catch { /* ignore */ }
          if (entry) await stopFixture(entry);
        }
      });
    }

    await executePrimaryTargetStep('target-type-high-text', PRIMARY_SPECS['high-text']);
    await executePrimaryTargetStep('target-type-middle-button', PRIMARY_SPECS['middle-button']);
    await executePrimaryTargetStep('target-type-bottom-synthetic-listitem', PRIMARY_SPECS['bottom-listitem']);
    await executePrimaryTargetStep('target-type-bottom-synthetic-icon-button', PRIMARY_SPECS['bottom-icon-button']);

    // ── 多显示器：fixture 移到副屏，核对 spatialRect displayId 与 pet 接近/指示坐标 ──
    const SECONDARY_SPEC = {
      key: 'secondary-button',
      label: '副屏中部按钮（真实副屏 UIA + 桌宠副屏接近/指示）',
      fixtureMode: 'button',
      fixtureTitle: 'WBFM V79 AC5 Secondary Display Synthetic Fixture',
      fixtureLabel: 'secondary-button',
      selector: { automationId: 'middleButtonTarget', controlType: 'Button', name: 'Middle Action Button' },
      expectedKind: 'button',
      targetId: 'v79-t7-ac5-types-secondary-button',
    };
    let secFixture = null;
    let secPlacement = null;
    let secObs = null;
    try {
      await step('multi-display-spatial-displayid', async () => {
        if (!secondaryDisplay || !secondaryWorkAreaDip) {
          return {
            status: 'UNCOVERED',
            details: {
              reason: '本机未检测到可用副屏（非主显示器/尺寸不足/无工作区 DIP），无法把 fixture 移到副屏核对 spatialRect displayId。',
              displayCount: displays.length,
              displays: environment.displays,
            },
          };
        }
        await clearApproach('preclear-secondary');
        const neutral = await placePetNeutral(secondaryDisplay, secondaryWorkAreaDip);
        secFixture = await startFixture({ mode: SECONDARY_SPEC.fixtureMode, title: SECONDARY_SPEC.fixtureTitle, label: SECONDARY_SPEC.fixtureLabel });
        secPlacement = await placeFixtureOnSecondary(secFixture, SECONDARY_SPEC.selector, secondaryDisplay, secondaryWorkAreaDip);
        await fgHelper.activateOwn(secFixture.info.hwnd);
        await sleep(160);
        secObs = await observeTarget(secFixture, SECONDARY_SPEC.selector, 'secondary-fixture-observe');
        const s = secObs.summary;
        const raw = s.element?.spatialRect ?? null;
        const bPhys = secondaryDisplay.boundsPhysical;
        const bDip = secondaryDisplay.boundsDip;
        const elemLiesInSecondaryPhysical = Boolean(raw && rectValid(raw) &&
          raw.x >= bPhys.x && raw.y >= bPhys.y &&
          raw.x + raw.width <= bPhys.x + bPhys.width &&
          raw.y + raw.height <= bPhys.y + bPhys.height);
        const dip = s.dipRect;
        const elemLiesInSecondaryDip = Boolean(dip &&
          dip.x >= bDip.x && dip.y >= bDip.y &&
          dip.x + dip.width <= bDip.x + bDip.width &&
          dip.y + dip.height <= bDip.y + bDip.height);
        const checks = {
          secondaryDisplayAvailable: true,
          windowListed: s.window.listed === true,
          windowSpatialDisplayMatchesSecondary: s.window.spatialRect?.displayId === secondaryDisplay.displayId,
          elementFound: Boolean(s.element),
          controlTypeMatches: s.element?.controlType === SECONDARY_SPEC.selector.controlType,
          nameMatches: s.element?.name === SECONDARY_SPEC.selector.name,
          automationIdMatches: s.element?.automationId === SECONDARY_SPEC.selector.automationId,
          spatialRectValid: s.element?.spatialRectValid === true && Boolean(dip),
          spatialRectDisplayIdMatchesSecondary: raw?.displayId === secondaryDisplay.displayId,
          spatialRectScaleMatchesDisplay: raw?.scaleFactor === secondaryDisplay.scaleFactor,
          spatialRectGeometryVersionMatches: raw?.geometryVersion === secondaryDisplay.geometryVersion,
          elemLiesInSecondaryPhysical,
          elemLiesInSecondaryDip,
          elementOcclusionVisible: s.element?.occlusion === 'visible',
          petMovedToSecondaryNeutral: neutral.ctx?.displayId === secondaryDisplay.displayId,
        };
        const pass = Object.values(checks).every(Boolean);
        return {
          status: pass ? 'PASS' : 'FAIL',
          details: {
            secondaryDisplay: environment.secondaryDisplay,
            placement: secPlacement,
            petNeutralOnSecondary: neutral,
            observation: s,
            checks,
          },
        };
      });
      await step('multi-display-approach-indication', async () => {
        if (!secondaryDisplay || !secondaryWorkAreaDip) {
          return {
            status: 'UNCOVERED',
            details: { reason: '本机未检测到可用副屏，未执行副屏接近/指示坐标一致性验证。' },
          };
        }
        if (!secFixture || !secObs || !secObs.summary.dipRect) {
          return {
            status: 'FAIL',
            details: { reason: '副屏 fixture 观察不可用，无法执行副屏接近/指示验证。', secondaryObs: secObs?.summary ?? null, placement: secPlacement },
          };
        }
        const flow = await runTargetFlow({
          key: SECONDARY_SPEC.key, label: SECONDARY_SPEC.label, entry: secFixture, selector: SECONDARY_SPEC.selector,
          expectedKind: SECONDARY_SPEC.expectedKind, display: secondaryDisplay, workAreaDip: secondaryWorkAreaDip,
          targetId: SECONDARY_SPEC.targetId,
          providerQuery: { name: SECONDARY_SPEC.selector.name, controlType: SECONDARY_SPEC.selector.controlType },
          placementInfo: secPlacement,
        });
        const postClear = await clearApproach('post-secondary');
        if (!flow.details) {
          return { status: flow.lookDegradeZero ? 'UNCOVERED' : 'FAIL', details: { secondaryDisplay: environment.secondaryDisplay, postClear, ...flow } };
        }
        const actualAnchor = flow.details.actualAnchor;
        const secondaryChecks = {
          anchorOnSecondaryDisplay: actualAnchor?.displayId === secondaryDisplay.displayId,
          indicationAnchorOnSecondaryDisplay: flow.details.indicationAnchor?.displayId === secondaryDisplay.displayId,
          petBoundsInsideSecondaryWorkArea: Boolean(flow.details.boundsAfterWait &&
            (() => {
              const wa = secondaryWorkAreaDip;
              const r = flow.details.boundsAfterWait;
              return r.x >= wa.x && r.y >= wa.y && r.x + r.width <= wa.x + wa.width && r.y + r.height <= wa.y + wa.height;
            })()),
          targetCenterNotCoveredOnSecondary: flow.details.targetCenterCoveredByPet === false,
        };
        return {
          status: flow.ok && Object.values(secondaryChecks).every(Boolean) ? 'PASS' : 'FAIL',
          details: {
            secondaryDisplay: environment.secondaryDisplay,
            secondaryChecks,
            postClear,
            ...flow.details,
            checks: { ...flow.details.checks, ...secondaryChecks },
          },
        };
      });
    } finally {
      if (secFixture) {
        await stopFixture(secFixture);
        secFixture = null;
      }
    }

    // ── 前台/焦点不拦截汇总（来自真实 approach/indicating 场景）──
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
        fgPreCommandMatchesBeforeAll: productScoped.every((r) => r.fgPreCommandMatchesBefore === true),
        fgPostCommandMatchesPreCommandAll: productScoped.every((r) => r.fgPostCommandMatchesPreCommand === true),
        petFocusedStayedFalseAll: qualified.every((r) => r.petFocusedStayedFalse === true),
        activeElementUnchangedAll: qualified.every((r) => r.activeElementUnchanged === true),
        activeElementNotPromptButtonAll: qualified.every((r) => r.activeElementNotPromptButton === true),
      };
      const pass = aggregate.fgUnchangedAll && aggregate.fgPreCommandMatchesBeforeAll &&
        aggregate.fgPostCommandMatchesPreCommandAll && aggregate.petFocusedStayedFalseAll &&
        aggregate.activeElementUnchangedAll && aggregate.activeElementNotPromptButtonAll;
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          ...aggregate,
          externalInterruptionIds: external.map((r) => r.id),
          externalInterruptions: external,
          records: foregroundRecords,
          note: 'harness 通过 Win32 仅将自己启动的临时 WPF fixture 安排为前台；不调用 /windows/focus 或任何键盘/鼠标写路由；未向目标应用发送输入。若到达后前台被非 fixture/非本隔离 Electron 的外部窗口接管（externalForegroundInterference=true），按 /windows/list 摘要如实标注并排除出 fgUnchangedAll，其余产品指标仍对全部合格场景校验。',
        },
      };
    });

    // ── 只读/非拦截边界：写路由计数 0 ──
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
          providerProbeCalls: providerCallsLog.map((p) => ({ phase: p.phase, id: p.provider?.id ?? null, status: p.provider?.status ?? null, kind: p.provider?.target?.kind ?? null })),
          fixtureObservations: fixtureObsCount,
          harnessOwnWpfOsCalls: {
            fixtureMove: 'Win32 SetWindowPos on own temporary synthetic WPF fixtures only',
            foreground: 'Win32 SetForegroundWindow on own temporary fixture only',
            petPlacement: 'task7MainPatch setupBounds harness only (setupCount excluded from product writes)',
          },
          note: '仅调用只读 /displays/list、/windows/list、/uia/list 与 /pet/status、/pet/command 白名单；未调用 /windows/focus、/input/*、/app/launch、/browser*、/screen/snapshot。provider tsx 复核通过 WindowUiaObservationProvider 仅使用只读 windowList/uiaList。',
        },
      };
    });

    // ── 真实 Notepad/Explorer/文件图标：遵守只读边界，如实 UNCOVERED ──
    await step('real-apps-notepad-explorer-file-icons', async () => ({
      status: 'UNCOVERED',
      details: {
        reason: '遵守只读边界：不启动、不操作用户应用或用户文件（Notepad/Explorer/桌面文件图标），也不调用 /app/launch、/windows/focus、/input/*、/browser*、/screen/snapshot；因此真实 Notepad/Explorer/文件图标类别未在本轮真机覆盖。',
        coveredSubstitute: '仅使用自有临时 WPF fixture 的合成 Text/Button/ListItem/图标样 Button 覆盖 AC-5 目标类型与坐标链路；底部目标窗口标题、说明文字与控件名称均明确标注 Synthetic / not a real file，不冒充真实 Explorer 或文件图标。',
        boundary: '真实类别需要启动用户应用或读取用户桌面/文件图标，超出本轮“自有临时 fixture + 只读路由”边界；未伪造 PASS。',
      },
    }));

    // ── 清理隔离运行时 ──
    for (const entry of [...openFixtures]) {
      try { await stopFixture(entry); } catch { /* ignore */ }
    }
    const runtimeCleanup = await cleanupRuntime({
      electron: resourceState?.electron,
      next: resourceState?.next,
      fixtureServer: null,
      ports,
      electronPid: resourceState?.electron?.pid ?? null,
    });
    resourceState = null;
    const fixtureProcessAlive = fixtureCleanups.some((c) => c.aliveAfter === true);
    const cleanup = {
      ...runtimeCleanup,
      fixtureCleanups,
      fixtureProcessAlive,
    };

    const evidence = {
      schema: '7.9-task7-ac5-target-types-evidence-v1',
      task: 'v7.9 Task 7 (AC-5 target types: high text / middle button / bottom synthetic targets / secondary display / real-app boundary)',
      capturedAt: new Date().toISOString(),
      startedAt,
      script: 'scripts/avatar/v79-task7-ac5-target-types.mjs',
      fixtureScript: 'scripts/avatar/v79-task2-uia-fixture.ps1',
      runCommand: 'node scripts/avatar/v79-task7-ac5-target-types.mjs',
      passed: false,
      status: 'pending',
      summary: { total: 0, passed: 0, failed: 0, uncovered: 0, blocked: 0 },
      matrix: checks,
      environment,
      ports: { nextDev: DEV_PORT, electronDebug: DEBUG_PORT },
      isolation: {
        dataRootLabel: `${DEFAULT_RAW_DIR}/data`,
        userDataLabel: `${DEFAULT_RAW_DIR}/user-data`,
        rawDirLabel,
        tempElectronCopyDirLabel: `${DEFAULT_RAW_DIR}/electron-dist`,
        hostResolverRulesUsed: false,
        hostsOrEnvModified: false,
        aclOrDepsModified: false,
        petEndpointTokenRedacted: true,
        launchMode: 'direct (no WBFM_SANDBOX_HOST; isolated cwd rawDir)',
      },
      harnessNormalization: {
        note: '移动/指示场景：真实 /uia/list physicalGlobal rect 按同一 DisplayGeometry 转 dipGlobal，并由 harness 显式设 verificationState=verified、actionable=true；产品 provider 原始映射另以 tsx 只读复核（actionable=false 属产品既有只读观察设计，见 targetType.providerResult）。',
      },
      taskReferences: {
        existingTask7Evidence: 'docs/plan/archive/v7/v7.9/evidence/task7-ac5-matrix-20261218.json',
        existingTask7ApproachEvidence: 'docs/plan/archive/v7/v7.9/evidence/task7-approach-indicator-20261218.json',
        task2Evidence: 'docs/plan/archive/v7/v7.9/evidence/task2-uia-fixture-20261218.json',
        tasksDoc: 'docs/plan/archive/v7/v7.9/tasks.md Task 7 与 AC-5',
      },
      observations: {
        flows: flowsSummary,
        providerCalls: providerCallsLog,
        routeCalls: routeLog,
        foregroundRecords,
      },
      cleanup,
      failures: [],
      uncovered: [],
      blockers: [],
      findings,
      notes: [],
    };

    notes.push(
      '仅通过隔离 Electron 控制通道调用只读 /displays/list、/windows/list、/uia/list；桌宠命令只调用 /pet/status 与 /pet/command（真实 pet Bearer）；未调用 /windows/focus、/input/*、/app/launch、/browser*、/screen/snapshot。',
      '目标类型使用真实临时 WPF fixture（scripts/avatar/v79-task2-uia-fixture.ps1 新增兼容模式 text/button/bottom，既有 main/blocker/custom/virtualized 未改动）：高处 TextBlock→UIA Text→kind=text；中部 Button→UIA Button→kind=button；底部 ListBoxItem→UIA ListItem→kind=file；底部图标样 Button→UIA Button→kind=button。',
      '底部目标为合成 fixture 控件，窗口标题、说明文字与控件名称明确标注 Synthetic / not a real file；不冒充真实 Explorer/文件图标，也不读取或操作用户文件。',
      '每个目标类型均通过真实 /uia/list 观测（核对 controlType/name/automationId/spatialRect/occlusion），并用 tsx 加载产品 WindowUiaObservationProvider 只读复核 provider 原始映射（status=unique 与 kind）；移动/指示场景使用由真实 physicalGlobal 矩形换算的 dipGlobal 目标并显式 verified/actionable=true（harness 规范化已在各步骤标注）。',
      '多显示器：把按钮 fixture 通过 Win32 SetWindowPos 移到副屏（同/可用缩放），核对 /uia/list 与 /windows/list spatialRect.displayId、scaleFactor、geometryVersion 及物理/DIP 边界归属；再由 harness setupBounds 把自有 pet 工装窗放到副屏，真实调用 /pet/command approach 并核对 petSpatialContext.displayId、锚点/指示 anchor displayId 与坐标、到达偏差、DOM 指示层、写窗仲裁与不覆盖目标中心。',
      '真实 Notepad/Explorer/文件图标类别因只读边界（不启动/不操作用户应用、不调用 appLaunch/focus/input/screen-snapshot）未覆盖，矩阵如实记 UNCOVERED 并写明原因。',
      '本机 node_modules/electron/dist ACL 问题沿用既有绕过：运行前复制 Electron 二进制到隔离临时目录启动；未改 ACL/依赖/系统环境/hosts。',
      `环境与工作区：隔离 Next dev ${DEV_PORT} / Electron CDP ${DEBUG_PORT} / 数据根 ${DEFAULT_RAW_DIR}；运行前更新 ignored dist（pnpm --filter @wbfm/shared build && pnpm --filter @wbfm/desktop build）；未修改产品源码/既有证据/tasks.md/README.md。`,
      '脚本失败也会写出 evidence（blocked）并清理自有 fixture/Electron/Next 进程与端口；证据脱敏扫描 token/原始 HWND/PID/本地用户路径。',
    );

    const rawJsonBeforeCleanup = JSON.stringify(evidence);
    const tokenAbsent = !petToken || !rawJsonBeforeCleanup.includes(petToken);
    const digitsPattern = (value) => value ? new RegExp(`(?<!\\d)${String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`) : null;
    const rawFixturesAbsent = rawFixtures.every((rf) => {
      const hp = digitsPattern(rf.handle);
      const pp = digitsPattern(rf.pid);
      return (!hp || !hp.test(rawJsonBeforeCleanup)) && (!pp || !pp.test(rawJsonBeforeCleanup));
    });
    const rawHandleAbsent = rawFixtures.every((rf) => !digitsPattern(rf.handle)?.test(rawJsonBeforeCleanup));
    const rawPidAbsent = rawFixtures.every((rf) => !digitsPattern(rf.pid)?.test(rawJsonBeforeCleanup));
    const localUserPathAbsent = !(/[A-Za-z]:\\\\Users\\\\/i.test(rawJsonBeforeCleanup) || /[A-Za-z]:\\Users\\/i.test(rawJsonBeforeCleanup));
    const redactionPass = tokenAbsent && rawFixturesAbsent && rawHandleAbsent && rawPidAbsent && localUserPathAbsent;
    const cleanupOk = runtimeCleanup.allPortsFree === true && runtimeCleanup.electronProcessAlive === false &&
      fixtureProcessAlive === false;
    record('evidence-cleanup-and-redaction', cleanupOk && redactionPass ? 'PASS' : 'FAIL', {
      allPortsFree: runtimeCleanup.allPortsFree,
      portStates: runtimeCleanup.portStates,
      electronProcessAlive: runtimeCleanup.electronProcessAlive,
      fixtureProcessAlive,
      fixtureCleanups,
      cleanupSteps: runtimeCleanup.steps,
      redaction: {
        tokenAbsent, rawHandleAbsent, rawPidAbsent, localUserPathAbsent, redactionPass,
        scannedFixtureCount: rawFixtures.length,
        note: '证据仅保存脱敏摘要（句柄/PID 为 sha256 摘要；不含 pet token/原始 HWND/PID/本地用户路径）。',
      },
    });
    evidence.matrix = checks;
    const failures = checks.filter((c) => c.status === 'FAIL');
    const uncovered = checks.filter((c) => c.status === 'UNCOVERED');
    const blocked = checks.filter((c) => c.status === 'BLOCKED');
    evidence.failures = failures;
    evidence.uncovered = uncovered;
    evidence.blockers = blocked;
    evidence.notes = notes;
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
    for (const entry of [...openFixtures]) {
      try { await stopFixture(entry); } catch { /* ignore */ }
    }
    const runtimeCleanup = await cleanupRuntime({
      electron: resourceState?.electron,
      next: resourceState?.next,
      fixtureServer: null,
      ports,
      electronPid: resourceState?.electron?.pid ?? null,
    });
    resourceState = null;
    const fixtureProcessAlive = fixtureCleanups.some((c) => c.aliveAfter === true);
    const cleanup = { ...runtimeCleanup, fixtureCleanups, fixtureProcessAlive };
    const failures = checks.filter((c) => c.status === 'FAIL');
    const uncovered = checks.filter((c) => c.status === 'UNCOVERED');
    const evidence = {
      schema: '7.9-task7-ac5-target-types-evidence-v1',
      task: 'v7.9 Task 7 (AC-5 target types: high text / middle button / bottom synthetic targets / secondary display / real-app boundary)',
      capturedAt: new Date().toISOString(),
      startedAt,
      script: 'scripts/avatar/v79-task7-ac5-target-types.mjs',
      fixtureScript: 'scripts/avatar/v79-task2-uia-fixture.ps1',
      runCommand: 'node scripts/avatar/v79-task7-ac5-target-types.mjs',
      passed: false,
      status: 'blocked',
      summary: { total: checks.length, passed: checks.filter((c) => c.status === 'PASS').length, failed: failures.length, uncovered: uncovered.length, blocked: 0 },
      matrix: checks,
      environment: environment ?? { os: os.platform(), node: process.version, geometryVersion, dataRootLabel: `${DEFAULT_RAW_DIR}/data` },
      ports: { nextDev: DEV_PORT, electronDebug: DEBUG_PORT },
      isolation: {
        dataRootLabel: `${DEFAULT_RAW_DIR}/data`,
        userDataLabel: `${DEFAULT_RAW_DIR}/user-data`,
        rawDirLabel,
        hostsOrEnvModified: false,
        aclOrDepsModified: false,
        petEndpointTokenRedacted: true,
      },
      observations: { flows: flowsSummary, providerCalls: providerCallsLog, routeCalls: routeLog, foregroundRecords },
      cleanup,
      failures,
      uncovered,
      blockers: [{ stage: 'matrix-run', message }],
      findings,
      notes: ['真机流程未完整执行；详见 findings/blockers/cleanup。未伪造任何 PASS 数据。'],
    };
    await mkdir(path.dirname(outPath), { recursive: true });
    await writeFile(outPath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
    console.error(`[v79-t7-ac5-types] BLOCKED: ${message}`);
    console.log(JSON.stringify({ outPath, status: evidence.status, blockers: evidence.blockers, cleanup }, null, 2));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[v79-t7-ac5-types] fatal: ${sanitizeError(error)}`);
    process.exitCode = 1;
  });
}
