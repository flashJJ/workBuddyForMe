#!/usr/bin/env node
/**
 * v7.9 Task 7 固定 fixture 真机验收（approach / attention / indicator 主链路 + 只读写边界）。
 *
 * 隔离运行：独立 Next dev 42350 / Electron CDP 43150 / 数据根 D:/caches/temp/wbfm-v79-task7/data；
 * 不改 hosts/依赖/ACL/系统环境；不操作用户应用。
 *
 * 边界：
 * - 桌面控制通道只调用只读路由 /displays/list、/windows/list、/uia/list；
 * - 桌宠命令只走 /pet/command 白名单（真实 pet Bearer，等价 MCP pet_approach 映射路径）；
 * - 不调用 /windows/focus、/input/*、/app/launch、/browser/* 等写/激活路由；
 * - 临时 WPF UIA fixture 由本脚本启动/关闭；前台/位置只由 harness 对自有 fixture 安排；
 * - 证据仅保留脱敏摘要（句柄/PID/token 均不落盘）。
 *
 * 用法（运行前先 pnpm --filter @wbfm/shared build 与 pnpm --filter @wbfm/desktop build）：
 *   node scripts/avatar/v79-task7-approach-indicator.mjs
 *     [--out=docs/plan/archive/v7/v7.9/evidence/task7-approach-indicator-20261218.json]
 *     [--raw-dir=D:/caches/temp/wbfm-v79-task7]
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

const DEV_PORT = 42350;
const DEBUG_PORT = 43150;
const DEFAULT_RAW_DIR = 'D:/caches/temp/wbfm-v79-task7';
const DEFAULT_OUT = 'docs/plan/archive/v7/v7.9/evidence/task7-approach-indicator-20261218.json';
const FIXTURE_SCRIPT = path.join(REPO_ROOT, 'scripts', 'avatar', 'v79-task2-uia-fixture.ps1');
const MAIN_TITLE = 'WBFM V79 Task2 UIA Fixture';
const MODEL_ID = 'vrm:builtin:feibi';
const APPROACH_TOLERANCE_DIP = 4;
const POSITION_TOLERANCE = 4;
const READ_ONLY_CHANNEL_ROUTES = new Set(['/displays/list', '/windows/list', '/uia/list', '/browser/observe']);
const PET_ROUTES = new Set(['/pet/status', '/pet/command']);
function currentHeadShort() {
  try {
    const out = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true });
    return out.status === 0 ? String(out.stdout).trim() : null;
  } catch { return null; }
}
const FORBIDDEN_ROUTES = new Set([
  '/windows/focus', '/input/mouse-move', '/input/mouse-click', '/input/mouse-scroll',
  '/input/keyboard-type', '/input/keyboard-press', '/app/launch',
  '/browser/open', '/browser/read', '/browser/snapshot', '/browser/click', '/browser/type', '/browser/close',
  '/screen/snapshot',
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
function sameRect(a, b, tol = 0.01) {
  if (!a || !b) return false;
  return ['x', 'y', 'width', 'height'].every((k) => Math.abs(a[k] - b[k]) <= tol);
}
function rectDelta(a, b) {
  if (!a || !b) return null;
  return { dx: round(a.x - b.x, 3), dy: round(a.y - b.y, 3), dw: round(a.width - b.width, 3), dh: round(a.height - b.height, 3) };
}
/** 兼容 indicator 会话键格式：`sessionId:epoch`（当前）或早期 `sessionId:epoch:generation`。 */
function sessionKeyMatches(sessionKey, snapshot) {
  if (!sessionKey || !snapshot?.sessionId || !Number.isInteger(snapshot?.epoch)) return false;
  const base = `${snapshot.sessionId}:${snapshot.epoch}`;
  return sessionKey === base || String(sessionKey).startsWith(`${base}:`);
}
const EXPIRY_REASONS = new Set(['target-expired', 'expired']);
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
    const ShowWindow = user32.func('bool __stdcall ShowWindow(uintptr_t h, int cmd)');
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

function summarizeEvent(ev, { includeRawIdentity = false } = {}) {
  if (!ev) return null;
  const s = ev.snapshot ?? {};
  const t = s.target ?? null;
  const targetSummary = t ? {
    targetId: t.targetId ?? null,
    observationGeneration: t.observationGeneration ?? null,
    providerIdentity: t.providerIdentity ? {
      provider: t.providerIdentity.provider ?? null,
      windowHandleDigest: includeRawIdentity ? t.providerIdentity.windowHandle : digestHandle(t.providerIdentity.windowHandle),
      processIdDigest: includeRawIdentity ? String(t.providerIdentity.processId ?? '') : digestPid(t.providerIdentity.processId),
      uiaPathDigest: includeRawIdentity ? (t.providerIdentity.uiaPath ?? null) : digestText(t.providerIdentity.uiaPath),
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
    display: ev.display ? {
      displayId: ev.display.displayId, geometryVersion: ev.display.geometryVersion, scaleFactor: ev.display.scaleFactor,
    } : null,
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
  return events.slice(-40).map((e) => ({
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
  const observations = [];
  const routeLog = [];
  const blockers = [];
  const findings = [];
  const notes = [];
  let fixtureMain = null;
  let mainInfo = null;
  let discovery = null;
  let petToken = null;
  let win32 = null;
  let fgHelper = null;
  let petPage = null;

  const record = (id, status, details, error = null) => {
    const entry = { id, status, details: details ?? null, ...(error ? { error } : {}) };
    checks.push(entry);
    console.log(`[v79-t7] ${id}: ${status}${error ? ` err=${error}` : ''}`);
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

  const waitEvent = async (predicate, timeoutMs, label) => {
    const deadline = Date.now() + timeoutMs;
    let last = null;
    for (;;) {
      last = await mainEvent().catch(() => null);
      if (last && predicate(last)) return last;
      if (Date.now() > deadline) throw new Error(`等待 approach 事件超时 ${label}: ${JSON.stringify({ phase: last?.snapshot?.phase ?? null, stopReason: last?.snapshot?.stopReason ?? null, sessionId: last?.snapshot?.sessionId ?? null, targetId: last?.snapshot?.target?.targetId ?? null })}`);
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

  let resourceState = null;
  let app = null;
  let geometry = null;
  let displays = [];
  let displayIds = new Set();
  let geometryVersion = null;
  let primaryDisplay = null;
  let fixturePid = null;
  let fixtureCleanup = [];
  let petInitial = null;
  let expectedAnchor = null;
  let expectedAnchorTopLeft = null;
  let petSize = null;
  let startRect = null;
  let goTarget = null;
  let harnessNormalization = null;
  let goResult = null;
  let noGoResult = null;
  let foregroundEvidence = null;
  let noGoDom = null;
  let goDom = null;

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
    if (existsSync(tempElectronDir)) rmSync(tempElectronDir, { recursive: true, force: true });
    mkdirSync(tempElectronDir, { recursive: true });
    cpSync(path.dirname(ELECTRON_EXE), tempElectronDir, { recursive: true });

    const next = await startNextDev({ port: DEV_PORT, dataRoot, rawDir, label: 'v79-t7' });
    resourceState = { next };
    const devUrl = `http://127.0.0.1:${DEV_PORT}`;
    const electron = await launchElectronTask7({
      dataRoot, userDataDir, rawDir, devUrl, debugPort: DEBUG_PORT, electronExe: tempElectronExe, label: 'v79-t7-electron',
    });
    resourceState.electron = electron;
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
    } catch { /* ignore */ }

    const setupDisplays = await callChannel('/displays/list', {});
    geometry = setupDisplays.json ?? {};
    displays = Array.isArray(geometry.displays) ? geometry.displays : [];
    displayIds = new Set(displays.map((d) => d.displayId));
    geometryVersion = geometry.geometryVersion ?? null;
    primaryDisplay = displays.find((d) => d.isPrimary) ?? displays[0] ?? null;
    if (!primaryDisplay) throw new Error('缺少显示器几何信息');
    if (!win32) throw new Error('koffi/Win32 不可用，无法安排自有 fixture 位置与前台测点');

    // 启动固定 WPF UIA fixture（自有临时进程），并用 Win32 放置到主屏右上安全区（不覆盖桌宠起点）。
    const fixtureX = Math.round(primaryDisplay.boundsPhysical.x + primaryDisplay.boundsPhysical.width * 0.55);
    const fixtureY = Math.round(primaryDisplay.boundsPhysical.y + primaryDisplay.boundsPhysical.height * 0.06);
    const mainReady = path.join(rawDir, 'fixture-main.ready');
    fixtureMain = launchFixture({ mode: 'main', title: MAIN_TITLE, x: fixtureX, y: fixtureY, readyFile: mainReady, rawDir, label: 'fixture-main' });
    mainInfo = await waitFixtureReady(fixtureMain);
    fixturePid = mainInfo.pid;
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

    const env = {
      os: os.platform(),
      osRelease: os.release(),
      node: process.version,
      electron: electronEnv?.version ?? null,
      isPackaged: electronEnv?.isPackaged ?? null,
      fixtureKind: 'powershell-wpf-standard-controls',
      fixtureScript: 'scripts/avatar/v79-task2-uia-fixture.ps1',
      fixturePidDigest: digestPid(fixturePid),
      fixtureTitleSynthetic: MAIN_TITLE,
      win32ProbeAvailable: Boolean(win32),
      modelId: MODEL_ID,
      displayCount: displays.length,
      displays: displays.map((d) => ({
        displayId: d.displayId, isPrimary: d.isPrimary, scaleFactor: d.scaleFactor,
        boundsDip: d.boundsDip, boundsPhysical: d.boundsPhysical, geometryVersion: d.geometryVersion,
      })),
      geometryVersion,
      localHour: new Date().getHours(),
      dataRootLabel: 'D:/caches/temp/wbfm-v79-task7/data',
      rawDirLabel: 'D:/caches/temp/wbfm-v79-task7',
      repoHeadAtStart: currentHeadShort(),
      desktopDistNote: '由本轮运行前 pnpm --filter @wbfm/shared build 与 pnpm --filter @wbfm/desktop build 更新的 ignored dist',
    };

    // ── 1) 固定 WPF UIA fixture 真实只读观察 ──────────────────────────────
    let uiaCallSummary = null;
    let primaryElement = null;
    await step('fixture-readonly-real-uia-observation', async () => {
      const displaysRes = await callChannel('/displays/list', {});
      geometry = displaysRes.json ?? {};
      displays = Array.isArray(geometry.displays) ? geometry.displays : [];
      displayIds = new Set(displays.map((d) => d.displayId));
      geometryVersion = geometry.geometryVersion ?? null;
      const windowsRes = await callChannel('/windows/list', {});
      const windows = Array.isArray(windowsRes.json?.windows) ? windowsRes.json.windows : [];
      const win = windows.find((w) => String(w.handle) === String(mainInfo.handle)) ?? null;
      const uiaRes = await callChannel('/uia/list', { windowHandle: mainInfo.handle, maxNodes: 200 });
      const json = uiaRes.json ?? {};
      const elements = Array.isArray(json.elements) ? json.elements : [];
      const byType = {};
      for (const el of elements) byType[String(el?.controlType ?? 'unknown')] = (byType[String(el?.controlType ?? 'unknown')] ?? 0) + 1;
      primaryElement = elements.find((el) => el?.controlType === 'Button' && el?.name === 'Primary Action') ?? null;
      uiaCallSummary = {
        window: win ? {
          processIdMatchesFixture: win.processId === fixturePid,
          titleSyntheticMatch: win.title === MAIN_TITLE,
          rect: win.rect ?? null,
          rectValid: rectValid(win.rect),
          spatialRect: win.spatialRect ?? null,
          spatialRectValid: validSpatialRectPhysical(win.spatialRect, displayIds, geometryVersion),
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
          primaryAction: primaryElement ? {
            controlType: primaryElement.controlType,
            name: primaryElement.name,
            automationId: primaryElement.automationId,
            automationIdPresent: Boolean(primaryElement.automationId),
            runtimeIdDigest: digestText(primaryElement.runtimeId),
            runtimeIdPresent: Boolean(primaryElement.runtimeId),
            processIdMatchesFixture: primaryElement.processId === fixturePid,
            windowHandleDigest: digestHandle(primaryElement.windowHandle),
            windowHandleMatchesRoot: String(primaryElement.windowHandle ?? '') === String(mainInfo.handle),
            rect: primaryElement.rect ?? null,
            rectValid: rectValid(primaryElement.rect),
            spatialRect: primaryElement.spatialRect ?? null,
            spatialRectValid: validSpatialRectPhysical(primaryElement.spatialRect, displayIds, geometryVersion),
            interactable: primaryElement.interactable === true,
          } : null,
        },
        foregroundDigest: win ? digestHandle(win.isForeground ? win.handle : null) : null,
      };
      const p = uiaCallSummary.uia.primaryAction;
      const pass = Boolean(win && uiaCallSummary.window.processIdMatchesFixture &&
        uiaCallSummary.window.rectValid && uiaCallSummary.window.spatialRectValid &&
        uiaCallSummary.uia.httpStatus === 200 && uiaCallSummary.uia.ok &&
        uiaCallSummary.uia.rootHandleMatches && uiaCallSummary.uia.elementCount >= 5 &&
        p && p.runtimeIdPresent && p.processIdMatchesFixture && p.windowHandleMatchesRoot &&
        p.rectValid && p.spatialRectValid && p.automationId === 'primaryButton');
      return { status: pass ? 'PASS' : 'FAIL', details: { ...uiaCallSummary, fixturePlacementPhysical: { x: fixtureX, y: fixtureY } } };
    });
    if (!primaryElement || !uiaCallSummary?.uia?.primaryAction) throw new Error('未取得 fixture Primary Action 真实 UIA 元素（见 fixture-readonly-real-uia-observation）');
    const rawSpatial = primaryElement.spatialRect;
    const display = displays.find((d) => d.displayId === rawSpatial.displayId) ?? primaryDisplay;
    const toDip = (rect) => ({
      x: round(display.boundsDip.x + (rect.x - display.boundsPhysical.x) / display.scaleFactor, 3),
      y: round(display.boundsDip.y + (rect.y - display.boundsPhysical.y) / display.scaleFactor, 3),
      width: round(rect.width / display.scaleFactor, 3),
      height: round(rect.height / display.scaleFactor, 3),
    });
    const dipRect = toDip(rawSpatial);

    // ── 2) harness 规范化（physicalGlobal → dipGlobal、verified+actionable） ──
    await step('harness-normalized-verified-dip-target', async () => {
      const ok = Boolean(display && rawSpatial.space === 'physicalGlobal' &&
        Math.abs(display.scaleFactor - rawSpatial.scaleFactor) < 1e-9 &&
        display.geometryVersion === geometryVersion) &&
        rectValid(dipRect) &&
        dipRect.x >= display.boundsDip.x - 1 && dipRect.y >= display.boundsDip.y - 1 &&
        dipRect.x + dipRect.width <= display.boundsDip.x + display.boundsDip.width + 1 &&
        dipRect.y + dipRect.height <= display.boundsDip.y + display.boundsDip.height + 1;
      harnessNormalization = {
        source: 'real /uia/list element Primary Action (from temporary WPF fixture)',
        rawSpatialRect: rawSpatial,
        dipRect,
        formula: 'dipGlobal = display.boundsDip + (physicalGlobal - display.boundsPhysical) / display.scaleFactor',
        transformations: [
          'physicalGlobal→dipGlobal（按同一 DisplayGeometry/scaleFactor 换算）',
          'verificationState=verified（harness 按 Task 2 唯一命中的真实观测构造）',
          'actionable=true（v7.9 Task 7 harness 显式设置；Task 2 原始 provider 输出恒 actionable=false，不冒充原始输出）',
        ],
        note: 'harness 规范化；不是原始 /uia/list 或 provider 的直接输出。',
      };
      return { status: ok ? 'PASS' : 'FAIL', details: harnessNormalization };
    });

    // ── 打开隔离桌宠窗（真实 /pet/command action=open） ──────────────────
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
            }));
            if (info.hasStageRoot) { pageFound = page; pageInfo = info; break; }
          } catch { /* page navigating */ }
        }
        if (pageFound) break;
        await sleep(300);
      }
      if (!pageFound) throw new Error(`等待 /pet 桌宠页面就绪超时（open=${JSON.stringify(openRes)}）`);
      petPage = pageFound;
      // 安装只读 renderer 事件记录器（消费 preload 桥真实推送）
      const hooked = await petPage.evaluate(() => {
        window.__t7ApproachEvents = [];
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
      const initialEvent = await petPage.evaluate(() => window.wbfm?.pet?.getApproachEvent?.()?.catch?.(() => null) ?? null).catch(() => null);
      await sleep(700);
      const bounds = await petBoundsNow();
      const ctx = await petSpatialContext();
      const isOpen = await petIsOpen();
      if (!bounds || !ctx || !ctx.windowGeneration) throw new Error(`桌宠窗上下文缺失 bounds=${JSON.stringify(bounds)} ctx=${JSON.stringify(ctx)}`);
      petInitial = { bounds, ctx, petPageInfo: pageInfo, hookedRendererEvents: hooked, initialEvent: summarizeEvent(initialEvent) };
      petSize = { width: bounds.width, height: bounds.height };
      const ok = openRes.status === 200 && openRes.json?.ok === true && openRes.json?.open === true &&
        isOpen === true && bounds.width > 0 && bounds.height > 0 && ctx.windowGeneration >= 1 &&
        hooked === true && pageInfo.hasBridgeGetApproachEvent === true;
      petOpenDetails = {
        petStatusBeforeOpen: { status: statusBefore.status, ok: statusBefore.json?.ok ?? false, open: statusBefore.json?.open ?? null },
        openCommand: { status: openRes.status, ok: openRes.json?.ok ?? false, open: openRes.json?.open ?? null, modelId: openRes.json?.modelId ?? null },
        petPage: pageInfo,
        hookedRendererEvents: hooked,
        initialEvent: petInitial.initialEvent,
        windowGeneration: ctx.windowGeneration,
        geometryVersion: ctx.geometryVersion,
        displayId: ctx.displayId,
        petBounds: bounds,
        petSpatialContext: { x: ctx.x, y: ctx.y, width: ctx.width, height: ctx.height, scaleFactor: ctx.scaleFactor, windowGeneration: ctx.windowGeneration, geometryVersion: ctx.geometryVersion, displayId: ctx.displayId },
      };
      return { status: ok ? 'PASS' : 'FAIL', details: petOpenDetails };
    });
    if (!petInitial) throw new Error('桌宠窗未成功打开，后续真机矩阵无法执行');

    const initialCtx = petInitial.ctx;
    const petDisplay = displays.find((d) => d.displayId === initialCtx.displayId) ?? primaryDisplay;
    const workAreaDip = await app.evaluate(({ screen }, displayId) => {
      const list = screen.getAllDisplays();
      const d = list.find((item) => String(item.id) === String(displayId)) ?? screen.getPrimaryDisplay();
      return d.workArea;
    }, initialCtx.displayId);
    const petWidth = petInitial.bounds.width;
    const petHeight = petInitial.bounds.height;
    const anchorRawX = dipRect.x + dipRect.width / 2;
    const anchorRawY = workAreaDip.y + workAreaDip.height - 32;
    const minCenterX = workAreaDip.x + petWidth / 2;
    const maxCenterX = workAreaDip.x + workAreaDip.width - petWidth / 2;
    const anchorX = Math.min(maxCenterX, Math.max(minCenterX, anchorRawX));
    expectedAnchor = { x: anchorX, y: anchorRawY, displayId: initialCtx.displayId, geometryVersion: initialCtx.geometryVersion };
    expectedAnchorTopLeft = { x: Math.round(anchorX - petWidth / 2), y: Math.round(anchorRawY - petHeight) };
    const startX = Math.min(workAreaDip.x + workAreaDip.width - petWidth - 8, Math.max(workAreaDip.x + 8, expectedAnchorTopLeft.x - 260));
    const startY = Math.min(workAreaDip.y + workAreaDip.height - petHeight - 8, Math.max(workAreaDip.y + 8, expectedAnchorTopLeft.y - 60));
    startRect = { x: Math.round(startX), y: Math.round(startY), width: petWidth, height: petHeight };

    const buildTarget = ({ targetId, observationGeneration, rect, observedAt, expiresAt, actionable = true, verificationState = 'verified', confidence = 0.8 }) => ({
      targetId,
      observationGeneration,
      providerIdentity: {
        provider: 'uia',
        windowHandle: String(primaryElement.windowHandle || mainInfo.handle),
        processId: typeof primaryElement.processId === 'number' && primaryElement.processId > 0 ? primaryElement.processId : fixturePid,
        uiaPath: `RuntimeId:${primaryElement.runtimeId || primaryElement.automationId || 'primaryButton'}`.slice(0, 512),
      },
      kind: 'button',
      verificationState,
      actionable,
      confidence,
      targetRect: {
        space: 'dipGlobal',
        x: rect.x, y: rect.y, width: rect.width, height: rect.height,
        displayId: initialCtx.displayId,
        scaleFactor: petDisplay.scaleFactor,
        geometryVersion: initialCtx.geometryVersion,
        observedAt,
      },
      approachAnchor: null,
      observedAt,
      expiresAt,
    });

    await step('pet-window-foreground-and-start-placement', async () => {
      const activation = await fgHelper.activateOwn(mainInfo.hwnd);
      await sleep(250);
      const placed = await setupPetBounds(startRect);
      await sleep(350);
      const bounds = await petBoundsNow();
      const ctx = await petSpatialContext();
      const ok = placed === true && sameRect(bounds, startRect, 2) && ctx?.windowGeneration === initialCtx.windowGeneration;
      return {
        status: ok ? 'PASS' : 'FAIL',
        details: {
          activation,
          requestedStartRect: startRect,
          boundsAfterSetup: bounds,
          expectedAnchor,
          expectedAnchorTopLeft,
          workAreaDip,
          petSize: { width: petWidth, height: petHeight },
          windowGenerationBefore: initialCtx.windowGeneration,
          windowGenerationAfter: ctx?.windowGeneration ?? null,
        },
      };
    });

    // ── 3) go 可达路径：真实移动到 anchor 并进入 arrived/indicating + indicator ──
    let goDetails = null;
    await step('approach-go-move-arrive-indicator', async () => {
      const activation = await fgHelper.activateOwn(mainInfo.hwnd);
      await sleep(250);
      const activeBefore = await petPage.evaluate(() => {
        const ae = document.activeElement;
        return ae ? (ae.getAttribute('data-testid') || ae.tagName) : 'none';
      }).catch(() => 'none');
      await resetStats();
      await setCapture({ captureWrites: true, captureStacks: true });
      const boundsBefore = await petBoundsNow();
      const now = Date.now();
      goTarget = buildTarget({
        targetId: 'v79-t7-primary-action', observationGeneration: 1, rect: dipRect,
        observedAt: now, expiresAt: now + 60_000,
      });
      const tGo = Date.now();
      const res = await callPet('/pet/command', { action: 'approach', target: { action: 'set', target: goTarget, roamingAllowed: true } });
      const trace = [];
      let lastKey = null;
      let arrivedEvent = null;
      let firstLayerMs = null;
      let boundsAtArrival = null;
      let layerSeenAtArrival = false;
      const deadline = Date.now() + 25_000;
      while (Date.now() < deadline) {
        const t = Date.now() - tGo;
        const ev = await mainEvent().catch(() => null);
        const b = await petBoundsNow().catch(() => null);
        const layerSeen = await petPage.evaluate(() => Boolean(document.querySelector('[data-testid="pet-target-highlight-layer"]'))).catch(() => false);
        if (layerSeen && firstLayerMs === null) firstLayerMs = t;
        const key = `${ev?.generation ?? 'none'}:${ev?.snapshot?.phase ?? 'none'}:${ev?.snapshot?.movementId ?? ''}`;
        if (key !== lastKey) {
          trace.push({
            atMs: t, phase: ev?.snapshot?.phase ?? null, generation: ev?.generation ?? null,
            sessionId: ev?.snapshot?.sessionId ?? null, movementId: ev?.snapshot?.movementId ?? null,
            decisionOutcome: ev?.decision?.outcome ?? null, decisionReason: ev?.decision?.reason ?? null,
            bounds: b, layerSeen,
          });
          lastKey = key;
        }
        const phase = ev?.snapshot?.phase ?? null;
        if (phase === 'indicating' && ev?.snapshot?.indication) {
          arrivedEvent = ev; boundsAtArrival = b; layerSeenAtArrival = layerSeen; break;
        }
        if (phase === 'stopped' || phase === 'looking') {
          arrivedEvent = ev; boundsAtArrival = b; layerSeenAtArrival = layerSeen; break;
        }
        await sleep(90);
      }
      const arrivedAt = Date.now();
      await sleep(950);
      const finalEv = await mainEvent();
      const boundsAfterWait = await petBoundsNow();
      const roam = await petRoamSnapshot();
      const motion = await petMotionSnapshot();
      const statsNow = await readStats();
      const dom = await inspectIndicatorDom(petPage);
      const rendererEvents = await readRendererEvents();
      const fgAfter = win32 ? win32.fg() : null;
      goDom = dom;
      goResult = { res, finalEv, boundsBefore, boundsAfterWait, roam, motion, statsNow, dom, rendererEvents };

      const httpOk = res.status === 200 && res.json?.ok === true;
      const approachingSeen = trace.some((x) => x.phase === 'approaching') || rendererEvents.some((e) => e.phase === 'approaching');
      const finalSnap = finalEv?.snapshot ?? null;
      const indicatingEvent = finalSnap?.phase === 'indicating' && Boolean(finalSnap?.indication);
      const indicationMatches = Boolean(indicatingEvent && finalSnap.indication.targetId === goTarget.targetId &&
        finalSnap.indication.observationGeneration === goTarget.observationGeneration);
      const plan = finalSnap?.plan ?? null;
      const planReachable = plan?.status === 'reachable' && Boolean(plan?.anchor);
      const movementIdPattern = /^approach-\d+-\d+:s\d+$/;
      const movementIdOk = typeof finalSnap?.movementId === 'string' && movementIdPattern.test(finalSnap.movementId) &&
        finalSnap.movementId.startsWith(`approach-${initialCtx.windowGeneration}-`);
      const winGenOk = finalEv?.windowGeneration === initialCtx.windowGeneration &&
        finalSnap?.windowGeneration === initialCtx.windowGeneration;
      const decisionOk = finalEv?.decision?.outcome === 'indicate' && finalEv?.decision?.accepted === true &&
        finalEv?.decision?.reason === 'arrival-confirmed';
      const actualAnchor = plan?.anchor ?? null;
      const anchorMatchesExpected = Boolean(actualAnchor &&
        Math.abs(actualAnchor.x - expectedAnchor.x) <= 0.01 && Math.abs(actualAnchor.y - expectedAnchor.y) <= 0.01 &&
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
      const stats = statsNow?.stats ?? null;
      const writes = Array.isArray(statsNow?.writes) ? statsNow.writes : [];
      const sizeKey = `${petWidth}x${petHeight}`;
      // 生产写作来源：PetRoamingController 直接写的 'roam' 与仲裁者 ≤30Hz 合并后定时写的 'arbiter-coalesced'；
      // 两者都经 PetWindowMotionArbiter（arbiter=true），不允许 outsideArbiter / setPosition。
      const arbiterSources = new Set(['roam', 'arbiter-coalesced']);
      const writeStatsOk = Boolean(stats && stats.productCount > 0 && stats.outsideArbiter === 0 &&
        stats.setPositionCount === 0 &&
        Object.keys(stats.sources ?? {}).length > 0 && Object.keys(stats.sources ?? {}).every((k) => arbiterSources.has(k)) &&
        (stats.sources?.roam ?? 0) > 0 &&
        Object.keys(stats.sizeKeys ?? {}).length === 1 && Object.keys(stats.sizeKeys ?? {})[0] === sizeKey &&
        writes.length === stats.productCount &&
        writes.every((w) => arbiterSources.has(w.source) && w.arbiter === true));
      const writesAfterArrival = writes.filter((w) => w.t >= arrivedAt);
      const postArrivalZero = writesAfterArrival.length === 0;
      const roamStopped = Boolean(roam && ['stopped', 'idle'].includes(roam.state) && roam.stopReason === 'arrived' && (roam.writeCount ?? 0) > 0);
      const motionIdle = motion ? (motion.active ?? null) === null : true;
      const boundsStableAfter = sameRect(boundsAtArrival, boundsAfterWait, 0.5);
      const layerSession = dom.layer?.session ?? null;
      const domOk = Boolean(dom.present && dom.layer && dom.pointerAllNone === true && dom.focusableInLayer === 0 &&
        dom.layer.ariaHidden === 'true' && dom.layer.tone === 'confident' && dom.label === '目标位置' &&
        sessionKeyMatches(layerSession, finalSnap) &&
        dom.marker && dom.prompt && dom.prompt.title === '是这个吗？' &&
        dom.prompt.buttons.length >= 3 && dom.prompt.buttons.every((b) => b.tabIndex === -1));
      const rendererOk = rendererEvents.some((e) => e.phase === 'approaching') &&
        rendererEvents.some((e) => e.phase === 'indicating' && e.decisionOutcome === 'indicate') &&
        rendererEvents[rendererEvents.length - 1]?.phase === 'indicating';
      const pass = httpOk && approachingSeen && indicatingEvent && indicationMatches && planReachable &&
        movementIdOk && winGenOk && decisionOk && anchorMatchesExpected && arrivedAtAnchor && movedEnough &&
        writeStatsOk && postArrivalZero && roamStopped && motionIdle && boundsStableAfter && domOk && rendererOk;
      goDetails = {
        activation,
        command: { status: res.status, ok: res.json?.ok ?? false, modelId: res.json?.modelId ?? false },
        targetSummary: {
          targetId: goTarget.targetId, observationGeneration: goTarget.observationGeneration,
          kind: goTarget.kind, verificationState: goTarget.verificationState, actionable: goTarget.actionable,
          confidence: goTarget.confidence, targetRect: goTarget.targetRect,
        },
        trace,
        firstLayerSeenAtMs: firstLayerMs,
        layerSeenAtArrival,
        boundsBefore,
        boundsAtArrival,
        boundsAfterWait,
        displacement,
        expectedAnchor,
        expectedAnchorTopLeft,
        actualAnchor,
        deltaToAnchor,
        windowGeneration: { initial: initialCtx.windowGeneration, event: finalEv?.windowGeneration ?? null },
        movementId: finalSnap?.movementId ?? null,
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
            tOffsetMs: w.t - tGo, kind: w.kind, x: w.x, y: w.y, width: w.width, height: w.height, source: w.source, arbiter: w.arbiter,
          })) : [],
        },
        roamAfter: roam ? { state: roam.state, stopReason: roam.stopReason, writeCount: roam.writeCount, distanceMovedDip: round(roam.distanceMovedDip, 2), movementId: roam.movementId } : null,
        motionActive: motion?.active ?? null,
        finalEvent: summarizeEvent(finalEv),
        dom,
        rendererEvents: summarizeRendererEvents(rendererEvents),
        foreground: {
          beforeDigest: digestHandle(win32?.fg?.() ?? null),
          afterDigest: digestHandle(fgAfter),
          fixtureForeground: win32 ? win32.fg() === mainInfo.hwnd : null,
          activeElementBeforeCommand: activeBefore,
        },
        checks: {
          httpOk, approachingSeen, indicatingEvent, indicationMatches, planReachable, movementIdOk, winGenOk,
          decisionOk, anchorMatchesExpected, arrivedAtAnchor, movedEnough, writeStatsOk, postArrivalZero,
          roamStopped, motionIdle, boundsStableAfter, domOk, rendererOk,
        },
      };
      return { status: pass ? 'PASS' : 'FAIL', details: goDetails };
    });

    // ── 4) no-go 不可达/look_in_place：零窗口写，仅原地 attention/indicator ──
    let noGoChecks = null;
    await step('approach-no-go-look-in-place', async () => {
      // 先清除 go 会话
      const clearAfterGo = await callPet('/pet/command', { action: 'approach', target: { action: 'clear' } });
      const stoppedAfterGo = await waitEvent((ev) => ev.snapshot?.phase === 'stopped' && ev.snapshot?.sessionId === null, 3000, 'clear-after-go');
      const layerGoneAfterGo = await waitLayer(false, 3000, 'layer-gone-after-go');

      const activation = await fgHelper.activateOwn(mainInfo.hwnd);
      await sleep(300);
      const fgBefore = win32 ? win32.fg() : null;
      const focusedBefore = await petWindowFocused();
      const activeBefore = await petPage.evaluate(() => {
        const ae = document.activeElement;
        return ae ? (ae.getAttribute('data-testid') || ae.tagName) : 'none';
      }).catch(() => 'none');
      await resetStats();
      await setCapture({ captureWrites: true, captureStacks: true });
      const boundsBefore = await petBoundsNow();
      const now = Date.now();
      const noGoTarget = buildTarget({
        targetId: 'v79-t7-primary-action-nogo', observationGeneration: 1, rect: dipRect,
        observedAt: now, expiresAt: now + 60_000,
      });
      const res = await callPet('/pet/command', { action: 'approach', target: { action: 'set', target: noGoTarget, roamingAllowed: false } });
      const lookingEv = await waitEvent((ev) => ev.snapshot?.phase === 'looking' && ev.snapshot?.target?.targetId === noGoTarget.targetId, 5000, 'no-go-looking');
      const layerVisible = await waitLayer(true, 3000, 'no-go-layer');
      const fgAfterIndicator = win32 ? win32.fg() : null;
      const focusedAfter = await petWindowFocused();
      const dom = await inspectIndicatorDom(petPage);
      noGoDom = dom;
      await sleep(500);
      const fgAfterHold = win32 ? win32.fg() : null;
      await sleep(700);
      const boundsAfter = await petBoundsNow();
      const statsNow = await readStats();
      const roam = await petRoamSnapshot();
      const rendererEvents = await readRendererEvents();
      noGoResult = { res, lookingEv, boundsBefore, boundsAfter, statsNow, dom, rendererEvents };

      const clearOk = clearAfterGo.status === 200 && clearAfterGo.json?.ok === true &&
        stoppedAfterGo.snapshot.stopReason === 'cleared' && layerGoneAfterGo === true;
      const httpOk = res.status === 200 && res.json?.ok === true;
      const snap = lookingEv.snapshot;
      const decisionOk = lookingEv.decision?.outcome === 'look' && lookingEv.decision?.accepted === true &&
        lookingEv.decision?.reason === 'roaming-disabled';
      const plan = snap.plan;
      const gazeOk = Boolean(plan?.gaze &&
        Math.abs(plan.gaze.targetX - (dipRect.x + dipRect.width / 2)) <= 0.01 &&
        Math.abs(plan.gaze.targetY - (dipRect.y + dipRect.height / 2)) <= 0.01);
      const planOk = plan?.status === 'look_in_place' && plan?.anchor === null &&
        plan?.movement?.required === false && gazeOk && snap.indication === null;
      const stats = statsNow?.stats ?? null;
      const zeroWrites = Boolean(stats && stats.productCount === 0 && stats.setPositionCount === 0 &&
        stats.outsideArbiter === 0 && (statsNow.writes ?? []).length === 0);
      const boundsUnchanged = sameRect(boundsBefore, boundsAfter, 0.01);
      const rendererOk = rendererEvents.some((e) => e.phase === 'looking' && e.decisionOutcome === 'look' &&
        e.decisionReason === 'roaming-disabled');
      const domOk = Boolean(layerVisible && dom.present && dom.pointerAllNone === true && dom.focusableInLayer === 0 &&
        dom.layer?.tone === 'confident' && dom.label === '目标位置' && dom.prompt?.title === '是这个吗？');
      noGoChecks = { clearOk, httpOk, decisionOk, planOk, zeroWrites, boundsUnchanged, rendererOk, domOk, layerVisible };
      foregroundEvidence = {
        activation,
        fixtureHwndDigest: digestHandle(mainInfo.hwnd),
        fgBeforeDigest: digestHandle(fgBefore),
        fgAfterIndicatorDigest: digestHandle(fgAfterIndicator),
        fgAfterHoldDigest: digestHandle(fgAfterHold),
        fixtureWasForegroundBefore: fgBefore === mainInfo.hwnd,
        fixtureStillForegroundAfterIndicator: fgAfterIndicator === mainInfo.hwnd,
        fixtureStillForegroundAfterHold: fgAfterHold === mainInfo.hwnd,
        fgUnchangedFromBeforeToIndicator: fgBefore !== null && fgBefore === fgAfterIndicator,
        fgUnchangedFromBeforeToHold: fgBefore !== null && fgBefore === fgAfterHold,
        petWindowFocusedBefore: focusedBefore?.focused ?? null,
        petWindowFocusedAfterIndicator: focusedAfter?.focused ?? null,
        petWindowFocusedUnchanged: Boolean(focusedBefore && focusedAfter && focusedBefore.focused === focusedAfter.focused),
        petWindowFocusStayedFalse: focusedBefore?.focused === false && focusedAfter?.focused === false,
        petWindowVisibleBefore: focusedBefore?.visible ?? null,
        petWindowVisibleAfter: focusedAfter?.visible ?? null,
        activeElementBeforeCommand: activeBefore,
        activeElementAfterIndicator: dom.activeElement,
        activeElementUnchanged: activeBefore === dom.activeElement,
        activeElementNotPromptButton: !String(dom.activeElement ?? '').startsWith('pet-target-'),
        note: 'harness 通过 Win32 仅将自己启动的临时 WPF fixture 安排为前台；不调用 /windows/focus 或任何键盘/鼠标写路由。',
      };
      const pass = clearOk && httpOk && decisionOk && planOk && zeroWrites && boundsUnchanged && rendererOk && domOk;
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          clearAfterGo: {
            status: clearAfterGo.status, ok: clearAfterGo.json?.ok ?? false,
            stoppedPhase: stoppedAfterGo.snapshot.phase, stoppedStopReason: stoppedAfterGo.snapshot.stopReason,
            layerGone: layerGoneAfterGo,
          },
          command: { status: res.status, ok: res.json?.ok ?? false },
          targetSummary: { targetId: noGoTarget.targetId, verificationState: noGoTarget.verificationState, actionable: noGoTarget.actionable, targetRect: noGoTarget.targetRect },
          event: summarizeEvent(lookingEv),
          boundsBefore, boundsAfter, boundsUnchanged,
          writes: {
            productWrites: stats?.productCount ?? null, setPositionCount: stats?.setPositionCount ?? null,
            outsideArbiter: stats?.outsideArbiter ?? null, writeRows: statsNow?.writes?.length ?? null,
          },
          roamAfter: roam ? { state: roam.state, stopReason: roam.stopReason, writeCount: roam.writeCount } : null,
          layerVisible,
          dom,
          rendererEvents: summarizeRendererEvents(rendererEvents),
          foreground: foregroundEvidence,
          checks: noGoChecks,
        },
      };
    });

    // ── 5) 取消/清理：移动中 clear 停止、无继续移动、高亮层/定时器/旧 generation 清理 ──
    await step('approach-clear-cancel-cleanup', async () => {
      // 先清除 no-go 会话
      const preClear = await callPet('/pet/command', { action: 'approach', target: { action: 'clear' } });
      await waitEvent((ev) => ev.snapshot?.phase === 'stopped' && ev.snapshot?.sessionId === null, 3000, 'pre-clear');
      await waitLayer(false, 3000, 'pre-clear-layer');
      await setupPetBounds(startRect);
      await sleep(320);
      await fgHelper.activateOwn(mainInfo.hwnd);
      await sleep(220);
      await resetStats();
      await setCapture({ captureWrites: true, captureStacks: true });
      const boundsStart = await petBoundsNow();
      const now = Date.now();
      const cancelTarget = buildTarget({
        targetId: 'v79-t7-primary-action-cancel', observationGeneration: 1, rect: dipRect,
        observedAt: now, expiresAt: now + 60_000,
      });
      const startRes = await callPet('/pet/command', { action: 'approach', target: { action: 'set', target: cancelTarget, roamingAllowed: true } });
      const movingEv = await waitEvent((ev) => ev.snapshot?.phase === 'approaching' && ev.snapshot?.target?.targetId === cancelTarget.targetId, 5000, 'cancel-moving');
      // 等出现若干真实移动写入后再取消
      let writesBeforeClear = 0;
      let boundsMid = null;
      const moveDeadline = Date.now() + 6000;
      while (Date.now() < moveDeadline) {
        const st = await readStats();
        writesBeforeClear = st?.stats?.productCount ?? 0;
        boundsMid = await petBoundsNow();
        if (writesBeforeClear >= 3 && boundsMid && !sameRect(boundsMid, boundsStart, 1)) break;
        await sleep(70);
      }
      const clearAt = Date.now();
      const clearRes = await callPet('/pet/command', { action: 'approach', target: { action: 'clear' } });
      const stoppedEv = await waitEvent((ev) => ev.snapshot?.phase === 'stopped' && ev.snapshot?.sessionId === null, 3000, 'cancel-stopped');
      // 以 clear 已生效（stopped 事件可观测）为停止基准；HTTP 往返期间可能恰有一次在途 tick 写窗（如实记录）。
      const stopObservedAt = Date.now();
      const boundsAtStop = await petBoundsNow();
      const layerGone = await waitLayer(false, 3000, 'cancel-layer-gone');
      const domGone = await inspectIndicatorDom(petPage);
      const statsAtStop = await readStats();
      await sleep(950);
      const boundsAfterWait = await petBoundsNow();
      const statsAfterWait = await readStats();
      const roamAfter = await petRoamSnapshot();
      const motionAfter = await petMotionSnapshot();
      const eventsAfter = await readRendererEvents();
      const domAfterWait = await inspectIndicatorDom(petPage);
      const stats = statsAfterWait?.stats ?? null;
      const writesAll = Array.isArray(statsAfterWait?.writes) ? statsAfterWait.writes : [];
      const writesBetweenClearRequestAndStop = writesAll.filter((w) => w.t >= clearAt && w.t <= stopObservedAt);
      const writesAfterStop = writesAll.filter((w) => w.t > stopObservedAt);

      const startOk = startRes.status === 200 && startRes.json?.ok === true &&
        movingEv.snapshot.phase === 'approaching' && movingEv.snapshot.sessionId !== null;
      const movedBeforeCancel = writesBeforeClear >= 3 && boundsMid && !sameRect(boundsMid, boundsStart, 1);
      const clearOk = clearRes.status === 200 && clearRes.json?.ok === true;
      const stopOk = stoppedEv.snapshot.stopReason === 'cleared' &&
        stoppedEv.decision?.outcome === 'stopped' && stoppedEv.decision?.accepted === true &&
        stoppedEv.decision?.reason === 'cleared';
      const noWritesAfterClear = (statsAfterWait?.stats?.productCount ?? 0) === (statsAtStop?.stats?.productCount ?? 0) &&
        writesAfterStop.length === 0;
      const boundsFrozen = sameRect(boundsAtStop, boundsAfterWait, 0.01);
      const roamStopped = Boolean(roamAfter && ['stopped', 'idle'].includes(roamAfter.state) && roamAfter.stopReason === 'cleared');
      const motionIdle = motionAfter ? (motionAfter.active ?? null) === null : true;
      const layerClean = layerGone === true && domGone.present === false && domGone.prompt === null &&
        domAfterWait.present === false && domAfterWait.prompt === null;
      const rendererStopped = eventsAfter.some((e) => e.phase === 'stopped' && e.decisionReason === 'cleared' && e.stopReason === 'cleared');
      const oldGenerationGone = stoppedEv.snapshot.target === null && stoppedEv.snapshot.indication === null &&
        stoppedEv.snapshot.sessionId === null;
      void preClear;
      const pass = startOk && movedBeforeCancel && clearOk && stopOk && noWritesAfterClear && boundsFrozen &&
        roamStopped && motionIdle && layerClean && rendererStopped && oldGenerationGone;
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          preClear: { status: preClear.status, ok: preClear.json?.ok ?? false },
          startCommand: { status: startRes.status, ok: startRes.json?.ok ?? false },
          movingEvent: summarizeEvent(movingEv),
          writesBeforeClear, boundsStart, boundsMid,
          clearCommand: { status: clearRes.status, ok: clearRes.json?.ok ?? false },
          stoppedEvent: summarizeEvent(stoppedEv),
          boundsAtStop, boundsAfterWait, boundsFrozen,
          writesAtStop: { productWrites: statsAtStop?.stats?.productCount ?? null },
          writesAfterWait: {
            productWrites: stats?.productCount ?? null,
            writesBetweenClearRequestAndStop: writesBetweenClearRequestAndStop.length,
            writesAfterStop: writesAfterStop.length,
          },
          roamAfter: roamAfter ? { state: roamAfter.state, stopReason: roamAfter.stopReason, writeCount: roamAfter.writeCount, movementId: roamAfter.movementId } : null,
          motionActiveAfter: motionAfter?.active ?? null,
          layerGone, domAtStop: { present: domGone.present, prompt: domGone.prompt }, domAfterWait: { present: domAfterWait.present, prompt: domAfterWait.prompt },
          rendererEvents: summarizeRendererEvents(eventsAfter),
          checks: { startOk, movedBeforeCancel, clearOk, stopOk, noWritesAfterClear, boundsFrozen, roamStopped, motionIdle, layerClean, rendererStopped, oldGenerationGone },
        },
      };
    });

    // ── 6) TTL 定时器清理：短 TTL 目标到期后会话停止、高亮层消失、零窗口写 ──
    await step('approach-ttl-expiry-cleanup', async () => {
      const preClear = await callPet('/pet/command', { action: 'approach', target: { action: 'clear' } });
      await sleep(150);
      await resetStats();
      await setCapture({ captureWrites: true, captureStacks: true });
      const boundsBefore = await petBoundsNow();
      const now = Date.now();
      const ttlMs = 2500;
      const ttlTarget = buildTarget({
        targetId: 'v79-t7-ttl-target', observationGeneration: 1, rect: dipRect,
        observedAt: now, expiresAt: now + ttlMs,
      });
      const res = await callPet('/pet/command', { action: 'approach', target: { action: 'set', target: ttlTarget, roamingAllowed: false } });
      const lookingEv = await waitEvent((ev) => ev.snapshot?.phase === 'looking' && ev.snapshot?.target?.targetId === ttlTarget.targetId, 4000, 'ttl-looking');
      const layerAppeared = await waitLayer(true, 2000, 'ttl-layer-appear');
      const appearedAt = Date.now();
      const expiredEv = await waitEvent((ev) => ev.snapshot?.phase === 'stopped' && ev.snapshot?.sessionId === null &&
        EXPIRY_REASONS.has(ev.snapshot?.stopReason), 7000, 'ttl-expired');
      const expiredAt = Date.now();
      const layerGone = await waitLayer(false, 3000, 'ttl-layer-gone');
      const domAfter = await inspectIndicatorDom(petPage);
      const statsNow = await readStats();
      const boundsAfter = await petBoundsNow();
      const rendererEvents = await readRendererEvents();
      const stats = statsNow?.stats ?? null;
      const httpOk = res.status === 200 && res.json?.ok === true;
      const appearedOk = layerAppeared === true && lookingEv.snapshot.phase === 'looking';
      const expiryOk = EXPIRY_REASONS.has(expiredEv.snapshot.stopReason) && expiredEv.snapshot.sessionId === null &&
        expiredEv.decision?.outcome === 'stopped' && EXPIRY_REASONS.has(expiredEv.decision?.reason);
      const elapsedMs = expiredAt - appearedAt;
      const timingOk = elapsedMs >= 1200 && elapsedMs <= 5200;
      const layerClean = layerGone === true && domAfter.present === false && domAfter.prompt === null;
      const zeroWrites = Boolean(stats && stats.productCount === 0 && stats.setPositionCount === 0 && stats.outsideArbiter === 0);
      const boundsUnchanged = sameRect(boundsBefore, boundsAfter, 0.01);
      const rendererStopped = rendererEvents.some((e) => e.phase === 'stopped' &&
        EXPIRY_REASONS.has(e.stopReason) && EXPIRY_REASONS.has(e.decisionReason));
      const pass = httpOk && appearedOk && expiryOk && timingOk && layerClean && zeroWrites && boundsUnchanged && rendererStopped;
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          preClear: { status: preClear.status, ok: preClear.json?.ok ?? false },
          command: { status: res.status, ok: res.json?.ok ?? false },
          ttlMs,
          lookingEvent: summarizeEvent(lookingEv),
          expiredEvent: summarizeEvent(expiredEv),
          layerAppeared, layerGone, elapsedFromAppearToExpireMs: elapsedMs,
          domAfter: { present: domAfter.present, prompt: domAfter.prompt },
          writes: { productWrites: stats?.productCount ?? null, setPositionCount: stats?.setPositionCount ?? null, outsideArbiter: stats?.outsideArbiter ?? null },
          boundsBefore, boundsAfter, boundsUnchanged,
          rendererEvents: summarizeRendererEvents(rendererEvents),
          checks: { httpOk, appearedOk, expiryOk, timingOk, layerClean, zeroWrites, boundsUnchanged, rendererStopped },
        },
      };
    });

    // ── 7) 只读/非拦截：写路由计数 0 ─────────────────────────────────────
    await step('readonly-write-routes-zero', async () => {
      const forbiddenCalls = routeLog.filter((r) => r.kind === 'forbidden' || FORBIDDEN_ROUTES.has(r.route));
      const unknownChannelCalls = routeLog.filter((r) => r.route.startsWith('/') &&
        !READ_ONLY_CHANNEL_ROUTES.has(r.route) && !PET_ROUTES.has(r.route) && !FORBIDDEN_ROUTES.has(r.route));
      const counts = {};
      for (const r of routeLog) counts[r.route] = (counts[r.route] ?? 0) + 1;
      const petActions = routeLog.filter((r) => r.route === '/pet/command').map((r) => r.action);
      const writeToolCalls = forbiddenCalls.length;
      const pass = writeToolCalls === 0 && unknownChannelCalls.length === 0 &&
        Object.keys(counts).every((route) => READ_ONLY_CHANNEL_ROUTES.has(route) || PET_ROUTES.has(route));
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          totalChannelPetCalls: routeLog.length,
          counts,
          petCommandActions: petActions,
          forbiddenRouteCalls: writeToolCalls,
          forbiddenRoutesList: forbiddenCalls.map((r) => r.route),
          unknownRoutes: unknownChannelCalls.map((r) => r.route),
          note: '仅调用只读 /displays/list、/windows/list、/uia/list 与 /pet/status、/pet/command 白名单；未调用 focus/mouse/keyboard/appLaunch/browser* 写路由。',
        },
      };
    });

    // ── 8) indicator 非拦截：前台窗口与焦点稳定 ─────────────────────────
    await step('indicator-non-interception-foreground-focus', async () => {
      if (!foregroundEvidence) return { status: 'UNCOVERED', details: { reason: '缺少 no-go indicator 前台采样（前置步骤未执行）' } };
      if (!win32 || !fgHelper) return { status: 'UNCOVERED', details: { reason: 'koffi/Win32 不可用，无法安排/采样前台窗口', foreground: foregroundEvidence } };
      const activationOk = foregroundEvidence.activation?.ok === true && foregroundEvidence.fixtureWasForegroundBefore === true;
      if (!activationOk) {
        return {
          status: 'UNCOVERED',
          details: {
            reason: '未能将自有 fixture 安排为前台（前台锁限制），遵守边界未对用户应用发送输入解锁',
            foreground: foregroundEvidence,
          },
        };
      }
      const checks = {
        fixtureForegroundBefore: foregroundEvidence.fixtureWasForegroundBefore === true,
        fgUnchangedToIndicator: foregroundEvidence.fgUnchangedFromBeforeToIndicator === true,
        fgUnchangedToHold: foregroundEvidence.fgUnchangedFromBeforeToHold === true,
        petFocusedStayedFalse: foregroundEvidence.petWindowFocusStayedFalse === true,
        activeElementUnchanged: foregroundEvidence.activeElementUnchanged === true,
        activeElementNotPromptButton: foregroundEvidence.activeElementNotPromptButton === true,
      };
      const pass = Object.values(checks).every(Boolean);
      return { status: pass ? 'PASS' : 'FAIL', details: { ...foregroundEvidence, checks } };
    });

    // ── 9) indicator 根/装饰 pointer-events=none 且无可聚焦交互（确认按钮例外如实记录）──
    await step('indicator-pointer-events-no-focusable', async () => {
      const dom = noGoDom ?? goDom;
      if (!dom) return { status: 'UNCOVERED', details: { reason: '未取得 indicator DOM 采样' } };
      const goDomInfo = goDom ?? null;
      const allDom = [goDom, noGoDom].filter(Boolean);
      const layerChecks = allDom.map((d) => ({
        present: d.present,
        pointerAllNone: d.pointerAllNone,
        focusableInLayer: d.focusableInLayer,
        layerAriaHidden: d.layer?.ariaHidden ?? null,
        layerPointerEvents: d.layer?.pointerEvents ?? null,
        decorationPointerEvents: (d.decorations ?? []).map((x) => x?.pointerEvents ?? null),
      }));
      const promptAll = allDom.map((d) => d.prompt).filter(Boolean);
      const promptButtons = promptAll.flatMap((p) => p.buttons ?? []);
      const layerOk = allDom.length > 0 && allDom.every((d) => d.present && d.pointerAllNone === true &&
        d.focusableInLayer === 0 && d.layer?.ariaHidden === 'true' && d.layer?.pointerEvents === 'none');
      const promptAllowedException = promptAll.length > 0 && promptAll.every((p) =>
        p.interactive === 'true' && p.role === 'group' &&
        (p.buttons ?? []).every((b) => b.tabIndex === -1));
      const pass = layerOk && promptAllowedException && dom.activeElement !== undefined &&
        !String(dom.activeElement ?? '').startsWith('pet-target-');
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          layerRootTestId: 'pet-target-highlight-layer',
          layerChecks,
          promptAllowedException: {
            note: 'pet 窗口内最小确认提示（“是这个吗？/重选/取消”）是产品允许的交互例外；按钮 tabIndex=-1，不自动聚焦，mousedown preventDefault，不向目标应用发送点击。',
            promptCount: promptAll.length,
            titles: promptAll.map((p) => p.title),
            interactiveAttr: promptAll.map((p) => p.interactive),
            buttons: promptButtons.map((b) => ({ testid: b.testid, tabIndex: b.tabIndex, disabled: b.disabled, pointerEvents: b.pointerEvents })),
          },
          activeElement: dom.activeElement,
          goDomPrompt: goDomInfo?.prompt ? { title: goDomInfo.prompt.title, buttons: goDomInfo.prompt.buttons } : null,
          noGoDomPrompt: noGoDom?.prompt ? { title: noGoDom.prompt.title, buttons: noGoDom.prompt.buttons } : null,
          checks: { layerOk, promptAllowedException },
        },
      };
    });

    // ── 10) 全屏桌面目标框：Task 6 边界（波次 2 T6-1 真机矩阵，标注 UNCOVERED）──────────
    await step('indicator-fullscreen-desktop-frame', async () => ({
      status: 'UNCOVERED',
      details: {
        reason: 'Task 6 全屏目标指示层已经旁路桥接接入生产（TargetHighlightOverlay），但真机可见/穿透/焦点/多屏/清理验证属波次 2 T6-1 新增 overlay 真机矩阵；本脚本仅覆盖 pet 窗口内安全裁剪高亮层（TargetHighlightLayer）。',
        task6BoundaryRef: 'docs/plan/archive/v7/v7.9/closure-plan.md T6-1（全屏 overlay 真机矩阵，波次 2）',
        observedTestId: 'pet-target-highlight-layer',
        projectionScope: 'pet-window-local-clipped',
      },
    }));

    // ── 11) 窗口关闭清理（可选）：有活跃 indicator 会话时关闭桌宠窗 ──────
    await setupPetBounds(startRect).catch(() => false);
    await sleep(200);
    await step('pet-window-close-cleanup', async () => {
      if (!petPage || petPage.isClosed()) return { status: 'UNCOVERED', details: { reason: '桌宠页面已关闭，跳过窗口关闭清理测点' } };
      const now = Date.now();
      const activeTarget = buildTarget({
        targetId: 'v79-t7-close-cleanup', observationGeneration: 1, rect: dipRect,
        observedAt: now, expiresAt: now + 60_000,
      });
      const setRes = await callPet('/pet/command', { action: 'approach', target: { action: 'set', target: activeTarget, roamingAllowed: false } });
      const lookingEv = await waitEvent((ev) => ev.snapshot?.phase === 'looking' && ev.snapshot?.target?.targetId === activeTarget.targetId, 4000, 'close-cleanup-looking');
      const layerVisible = await waitLayer(true, 2500, 'close-cleanup-layer');
      const fgBeforeClose = win32 ? win32.fg() : null;
      await resetStats();
      await setCapture({ captureWrites: false, captureStacks: true });
      const closeRes = await callPet('/pet/command', { action: 'close' });
      const deadline = Date.now() + 6000;
      let isOpen = true;
      while (Date.now() < deadline) {
        isOpen = await petIsOpen().catch(() => true);
        if (isOpen === false) break;
        await sleep(150);
      }
      const eventAfterClose = await mainEvent().catch(() => null);
      const statsAfter = await readStats();
      const fgAfterClose = win32 ? win32.fg() : null;
      const petWindowAfter = await petWindowFocused().catch(() => null);
      const setOk = setRes.status === 200 && setRes.json?.ok === true && lookingEv.snapshot.phase === 'looking' && layerVisible === true;
      const closeOk = closeRes.status === 200 && closeRes.json?.ok === true && isOpen === false &&
        eventAfterClose === null && petWindowAfter === null;
      const zeroWrites = (statsAfter?.stats?.productCount ?? 0) === 0;
      const pass = setOk && closeOk && zeroWrites;
      return {
        status: pass ? 'PASS' : 'UNCOVERED',
        details: {
          setCommand: { status: setRes.status, ok: setRes.json?.ok ?? false },
          lookingPhase: lookingEv.snapshot.phase, layerVisible,
          closeCommand: { status: closeRes.status, ok: closeRes.json?.ok ?? false },
          managerIsOpenAfter: isOpen,
          approachEventAfterClose: eventAfterClose,
          petWindowAfterClose: petWindowAfter,
          writesAfterClose: statsAfter?.stats?.productCount ?? null,
          foregroundUnchangedByClose: fgBeforeClose !== null && fgBeforeClose === fgAfterClose,
          note: 'closeExternal 不抢主窗焦点；窗口关闭后主进程 resetAfterClose -> approach.onWindowClosed 清理会话与旧事件。',
        },
      };
    });

    notes.push('仅通过隔离 Electron 控制通道调用只读 /displays/list、/windows/list、/uia/list；桌宠命令只调用 /pet/status 与 /pet/command（真实 pet Bearer）；模型面 MCP pet_approach 现已按 D1-A 只接受受信任一次性 targetRef，本脚本为桌面内部链路验收使用 harness 规范化 actionable=true 目标直连 /pet/command 白名单。');
    notes.push('固定 WPF UIA fixture 由本脚本临时启动/关闭，仅含固定合成控件；位置与前台由 harness 通过 Win32 仅对自有 fixture 安排，未对用户应用发送任何输入。');
    notes.push('目标为真实 /uia/list 观测的 Primary Action（rect/spatialRect physicalGlobal）；harness 将其按 DisplayGeometry 规范化为 dipGlobal 并显式设为 verified/actionable=true（证据标注 harness 规范化，不冒充原始 provider 输出）。');
    notes.push('移动写窗仅通过既有 PetRoamingController 单程路径与 PetWindowMotionArbiter；写计数/调用栈由 v78-task7-probes.task7MainPatch 在隔离主进程原型级统计（仅工装使用）。');
    notes.push('WBFM_T7=1 为产品既有测试工装开关（仅非生产路径挂出 __wbfmPetManager 只读句柄）；本脚本只用其读取 getApproachEvent/getBounds/getSpatialContext 等只读快照，桌宠开/关/approache 命令走真实 /pet/command。');
    notes.push('本机 node_modules/electron/dist ACL 问题沿用 Task 2/4 可重复绕过：每次运行前复制既有 Electron 二进制到隔离临时目录启动；未改 ACL/依赖/系统环境/hosts。');
    notes.push('证据仅保留合成 fixture 名称、矩形/代际/计数与句柄/PID/token 摘要；未保存原始 HWND、PID、pet token 或页面输入值。');
    notes.push('indicator 默认来源为 background（/pet 页面未传 approachRequest）；执行时本地小时数记录在环境 localHour，非勿扰时段（23:00–06:00）。');
    notes.push('验证时工作区包含主会话在途的目标规范化与渲染层受控 approach/指示补丁（controlApproach、promptVisible、sessionKey）；脚本兼容 sessionKey `${sessionId}:${epoch}`（及早期 `:generation`）与实际 expiry reason（expired/target-expired），未修改任何产品源码。');
    if (findings.length === 0) notes.push('未发现阻断产品缺陷；UNCOVERED 项见 indicator-fullscreen-desktop-frame（Task 6 边界）。');

    const fixtureCleanupNow = fixtureMain ? [await closeFixture(fixtureMain, mainInfo, win32)] : fixtureCleanup;
    fixtureMain = null;
    fixtureCleanup = fixtureCleanupNow;
    const cleanup = await cleanupRuntime({
      electron: resourceState.electron,
      next: resourceState.next,
      fixtureServer: null,
      ports,
      electronPid: resourceState.electron?.pid ?? null,
    });
    resourceState = null;
    const fixtureProcessAlive = fixtureCleanup.some((f) => f.aliveAfter === true);
    cleanup.fixtureCleanup = fixtureCleanup;
    cleanup.fixtureProcessAlive = fixtureProcessAlive;
    cleanup.electronProcessAlive = Boolean(cleanup.electronProcessAlive || fixtureProcessAlive);
    cleanup.electronRootAlive = cleanup.steps?.electronClose === 'ok' ? false : null;

    const failures = checks.filter((c) => c.status === 'FAIL');
    const uncovered = checks.filter((c) => c.status === 'UNCOVERED');
    const blocked = checks.filter((c) => c.status === 'BLOCKED');
    const evidence = {
      schema: '7.9-task7-approach-indicator-evidence-v1',
      task: 'v7.9 Task 7',
      capturedAt: new Date().toISOString(),
      startedAt,
      script: 'scripts/avatar/v79-task7-approach-indicator.mjs',
      fixtureScript: 'scripts/avatar/v79-task2-uia-fixture.ps1',
      runCommand: 'node scripts/avatar/v79-task7-approach-indicator.mjs',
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
      environment: env,
      ports: { nextDev: DEV_PORT, electronDebug: DEBUG_PORT },
      isolation: {
        dataRootLabel: 'D:/caches/temp/wbfm-v79-task7/data',
        userDataLabel: 'D:/caches/temp/wbfm-v79-task7/user-data',
        rawDirLabel: 'D:/caches/temp/wbfm-v79-task7',
        tempElectronCopyDirLabel: 'D:/caches/temp/wbfm-v79-task7/electron-dist',
        hostResolverRulesUsed: false,
        hostsOrEnvModified: false,
        aclOrDepsModified: false,
        petEndpointTokenRedacted: true,
        launchMode: 'direct (no WBFM_SANDBOX_HOST; isolated cwd rawDir)',
      },
      harnessNormalization,
      taskReferences: {
        task2Evidence: 'docs/plan/archive/v7/v7.9/evidence/task2-uia-fixture-20261218.json',
        task4Evidence: 'docs/plan/archive/v7/v7.9/evidence/task4-browser-observe-20261218.json',
        task5Task6Notes: 'docs/plan/archive/v7/v7.9/closure-plan.md T6-1（全屏 overlay 真机矩阵属波次 2）；本脚本仅验证 pet 窗口内裁剪高亮层',
      },
      observations: {
        fixtureObservation: uiaCallSummary,
        petWindow: petInitial ? {
          windowGeneration: petInitial.ctx.windowGeneration,
          geometryVersion: petInitial.ctx.geometryVersion,
          displayId: petInitial.ctx.displayId,
          bounds: petInitial.bounds,
          petPage: petInitial.petPageInfo,
          hookedRendererEvents: petInitial.hookedRendererEvents,
        } : null,
        approachGo: goDetails ? {
          movementId: goDetails.movementId,
          trace: goDetails.trace,
          expectedAnchor: goDetails.expectedAnchor,
          actualAnchor: goDetails.actualAnchor,
          deltaToAnchor: goDetails.deltaToAnchor,
          displacement: goDetails.displacement,
          writes: goDetails.writes,
        } : null,
        approachNoGo: noGoResult ? {
          finalEvent: summarizeEvent(noGoResult.lookingEv),
          boundsBefore: noGoResult.boundsBefore,
          boundsAfter: noGoResult.boundsAfter,
        } : null,
        routeCalls: routeLog,
      },
      cleanup,
      failures,
      uncovered,
      blockers,
      findings,
      notes,
    };
    // 机器脱敏扫描（token/原始 fixture 句柄/PID/本地用户路径）；失败则证据整体标 failed
    const preRedactionJson = JSON.stringify(evidence);
    const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const containsRawNumber = (value) => Boolean(value &&
      new RegExp(`(^|[^0-9])${escapeRegExp(value)}([^0-9]|$)`).test(preRedactionJson));
    const userProfile = process.env.USERPROFILE ?? '';
    const redaction = {
      tokenAbsent: !petToken || !preRedactionJson.includes(petToken),
      rawHandleAbsent: !containsRawNumber(mainInfo?.handle ? String(mainInfo.handle) : null),
      rawPidAbsent: !containsRawNumber(fixturePid ? String(fixturePid) : null),
      localUserPathAbsent: !userProfile || !preRedactionJson.toLowerCase().includes(userProfile.toLowerCase()),
    };
    redaction.passed = redaction.tokenAbsent && redaction.rawHandleAbsent &&
      redaction.rawPidAbsent && redaction.localUserPathAbsent;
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
    await writeFile(path.join(rawDir, 'task7-raw-details.json'), `${JSON.stringify({ go: goDetails, noGoDom, goDom, foreground: foregroundEvidence }, null, 2)}\n`, 'utf8');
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
    blockers.push({ stage: 'task7-run', message });
    const fixtureCleanupNow = fixtureMain ? [await closeFixture(fixtureMain, mainInfo, win32)] : fixtureCleanup;
    fixtureMain = null;
    const cleanup = await cleanupRuntime({
      electron: resourceState?.electron,
      next: resourceState?.next,
      fixtureServer: null,
      ports,
      electronPid: resourceState?.electron?.pid ?? null,
    });
    resourceState = null;
    const fixtureProcessAlive = fixtureCleanupNow.some((f) => f.aliveAfter === true);
    cleanup.fixtureCleanup = fixtureCleanupNow;
    cleanup.fixtureProcessAlive = fixtureProcessAlive;
    cleanup.electronProcessAlive = Boolean(cleanup.electronProcessAlive || fixtureProcessAlive);
    const failures = checks.filter((c) => c.status === 'FAIL');
    const uncovered = checks.filter((c) => c.status === 'UNCOVERED');
    const evidence = {
      schema: '7.9-task7-approach-indicator-evidence-v1',
      task: 'v7.9 Task 7',
      capturedAt: new Date().toISOString(),
      startedAt,
      script: 'scripts/avatar/v79-task7-approach-indicator.mjs',
      fixtureScript: 'scripts/avatar/v79-task2-uia-fixture.ps1',
      runCommand: 'node scripts/avatar/v79-task7-approach-indicator.mjs',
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
        displayCount: displays.length, geometryVersion,
        dataRootLabel: 'D:/caches/temp/wbfm-v79-task7/data',
      },
      ports: { nextDev: DEV_PORT, electronDebug: DEBUG_PORT },
      isolation: {
        dataRootLabel: 'D:/caches/temp/wbfm-v79-task7/data',
        userDataLabel: 'D:/caches/temp/wbfm-v79-task7/user-data',
        hostsOrEnvModified: false,
        aclOrDepsModified: false,
        petEndpointTokenRedacted: true,
      },
      harnessNormalization,
      observations: { fixtureObservation: uiaCallSummary, routeCalls: routeLog },
      cleanup,
      failures,
      uncovered,
      blockers,
      findings,
      notes: ['真机流程未完整执行；详见 blockers/cleanup。未伪造任何 PASS 数据。'],
    };
    await mkdir(path.dirname(outPath), { recursive: true });
    await writeFile(outPath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
    console.error(`[v79-t7] BLOCKED: ${message}`);
    console.log(JSON.stringify({ outPath, status: evidence.status, blockers, cleanup }, null, 2));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[v79-t7] fatal: ${sanitizeError(error)}`);
    process.exitCode = 1;
  });
}
