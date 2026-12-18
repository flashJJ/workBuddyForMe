#!/usr/bin/env node
/**
 * v7.9 Task 7 真实应用真机验收矩阵（安全边界：自有临时 Notepad / 指向合成临时目录的自有 Explorer 窗口）：
 * 1) 临时 Notepad：在隔离数据根的合成临时目录写入合成文本文件，由 harness 启动系统 notepad.exe 打开该文件；
 *    通过真实只读 /displays/list、/windows/list、/uia/list 观察自有 Notepad 窗口与元素，
 *    记录真实 controlType/nameDigest/rect/spatialRect/occlusion 等脱敏摘要；
 *    并用 tsx 加载产品 WindowUiaObservationProvider 做只读观察（元素优先，窗口级兜底）。
 * 2) 临时 Explorer：由 harness 启动 explorer.exe /n,<合成临时目录> 打开一个自有新窗口，
 *    通过真实只读路由观察窗口与元素（脱敏摘要），同样用产品 provider 做只读观察；
 *    绝不 kill 用户 explorer.exe，关闭时只对自有 HWND PostMessage WM_CLOSE。
 * 3) 真实应用目标上的 pet approach/指示链路：在隔离运行时用真实 /pet/command approach
 *    让桌宠接近自有 Notepad/Explorer 窗口中的真实观察目标（元素或窗口级）；
 *    观察 provider 只读恒 actionable=false，移动所需 verified/actionable=true 由 harness 显式规范化并如实标注；
 *    核对到达偏差、指示 DOM、前台/焦点不拦截、工作区/DPI 比值、不覆盖目标中心、写窗仲裁、写路由 0。
 * 4) 清理/脱敏：只关闭自有 Notepad/Explorer 窗口与自有进程（Explorer 仅关闭自有窗口，绝不 kill 用户 explorer.exe），
 *    核对基线非自有进程/窗口保留、端口 free、Electron 退出、临时数据根移除；
 *    证据仅保留脱敏摘要（无 token/原始 HWND/PID/本地用户路径/原始窗口标题/UIA 原文名称）。
 *
 * 隔离运行：独立 Next dev 42355 / Electron CDP 43155 / 数据根 D:/caches/temp/wbfm-v79-task7-real-apps；
 * 端口避开已用 42349–42354 / 43149–43154；运行前需 pnpm --filter @wbfm/shared build 与 @wbfm/desktop build。
 *
 * 边界：
 * - 桌面控制通道只调用只读路由 /displays/list、/windows/list、/uia/list；
 * - 桌宠命令只走 /pet/status 与 /pet/command 白名单（真实 pet Bearer）；
 * - 不调用 /windows/focus、/input/*、/app/launch、/browser*、/screen/snapshot 等写/激活/截屏路由；
 * - 不点击/不向目标应用输入/不读取用户文件/不操作用户已有窗口；Win32 只用于安排/关闭 harness 自己启动的自有窗口；
 * - 证据仅保留脱敏摘要，脚本失败也写 evidence 并在 finally 清理。
 *
 * 用法：
 *   node scripts/avatar/v79-task7-real-apps-matrix.mjs
 *     [--out=docs/plan/v7.9/evidence/task7-real-apps-20261218.json]
 *     [--raw-dir=D:/caches/temp/wbfm-v79-task7-real-apps]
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

const DEV_PORT = 42355;
const DEBUG_PORT = 43155;
const DEFAULT_RAW_DIR = 'D:/caches/temp/wbfm-v79-task7-real-apps';
const DEFAULT_OUT = 'docs/plan/v7.9/evidence/task7-real-apps-20261218.json';
const TSX_CLI = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const MODEL_ID = 'vrm:builtin:feibi';
const APPROACH_TOLERANCE_DIP = 4;
const PROVIDER_TTL_MS = 30_000;
const UIA_MAX_NODES = 300;
const SYNTHETIC_NOTE_NAME = 'wbfm-v79-task7-synthetic-note.txt';
const SYNTHETIC_NOTE_STEM = 'wbfm-v79-task7-synthetic-note';
const SYNTHETIC_EXPLORER_DIR_NAME = 'wbfm-v79-task7-explorer-fixture';
const SYNTHETIC_SAMPLE_FILES = ['wbfm-v79-task7-sample-alpha.txt', 'wbfm-v79-task7-sample-beta.txt'];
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
const PREFERRED_TARGET_TYPES = new Set([
  'Edit', 'Document', 'Text', 'Button', 'ListItem', 'DataItem', 'TreeItem',
  'Hyperlink', 'Link', 'TabItem', 'MenuItem', 'CheckBox', 'RadioButton', 'ComboBox', 'Image',
]);
const CONTAINER_ONLY_TYPES = new Set(['Pane', 'Window', 'Group', 'Custom', 'TitleBar']);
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
function systemExe(name) {
  return path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', name);
}
function currentHeadShort() {
  try {
    const out = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true });
    return out.status === 0 ? String(out.stdout).trim() : null;
  } catch { return null; }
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
    const BringWindowToTop = user32.func('bool __stdcall BringWindowToTop(uintptr_t h)');
    const AttachThreadInput = user32.func('bool __stdcall AttachThreadInput(uint32_t attach, uint32_t attachTo, bool on)');
    const SwitchToThisWindow = user32.func('void __stdcall SwitchToThisWindow(uintptr_t h, bool altTab)');
    const GetCurrentThreadId = kernel32.func('uint32_t __stdcall GetCurrentThreadId()');
    const num = (value) => Number(value ?? 0);
    const hwnd = (value) => Number(value ?? 0);
    return {
      HWND_TOP: 0,
      SWP_NOSIZE: 0x0001,
      SWP_NOMOVE: 0x0002,
      SWP_NOZORDER: 0x0004,
      SWP_NOACTIVATE: 0x0010,
      SWP_SHOWWINDOW: 0x0040,
      WM_CLOSE: 0x0010,
      fg: () => hwnd(GetForegroundWindow()),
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
  } catch (error) {
    console.error('[v79-t7-real-apps] loadWin32 failed:', String(error?.message ?? error));
    return null;
  }
}

function makeForegroundHelper(win32) {
  return {
    directFg: () => (win32 ? win32.fg() : null),
    activateOwn: async (hwnd) => {
      if (!win32 || !hwnd) return { ok: false, method: 'win32-unavailable', fgDigest: null, changedFromOther: false };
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
const client = createComputerChannelClient({ infoPath: input.infoPath, timeoutMs: 45000 });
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

function runProcessCapture(exe, args, { cwd = REPO_ROOT, timeoutMs = 60_000 } = {}) {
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

function sanitizeProviderResult(item, ownWindowPid) {
  if (!item) return null;
  if (!item.ok) return { id: item.id, ok: false, error: String(item.error ?? 'unknown').slice(0, 200) };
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
          processIdMatchesOwnWindow: t.providerIdentity?.processId === ownWindowPid,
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
  const syntheticDir = path.join(rawDir, 'synthetic');
  const notepadFile = path.join(syntheticDir, SYNTHETIC_NOTE_NAME);
  const explorerDir = path.join(syntheticDir, SYNTHETIC_EXPLORER_DIR_NAME);
  const outPath = path.resolve(options.out);
  const rawDirLabel = path.resolve(options.rawDir) === path.resolve(DEFAULT_RAW_DIR) ? DEFAULT_RAW_DIR : 'custom-raw-dir';
  mkdirSync(rawDir, { recursive: true });
  for (const clean of [dataRoot, userDataDir, syntheticDir, path.join(rawDir, 'electron-dist')]) {
    if (existsSync(clean)) rmSync(clean, { recursive: true, force: true });
  }
  mkdirSync(explorerDir, { recursive: true });
  writeFileSync(notepadFile, 'WBFM v7.9 Task 7 synthetic notepad fixture.\nCreated and removed by the acceptance harness; not user data.\n', 'utf8');
  for (const fileName of SYNTHETIC_SAMPLE_FILES) {
    writeFileSync(path.join(explorerDir, fileName), `WBFM v7.9 Task 7 synthetic sample file: ${fileName}\n`, 'utf8');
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
  const rawSensitive = [];
  const addSensitive = (value) => {
    if (value === undefined || value === null) return;
    const text = String(value).trim();
    if (text.length >= 2) rawSensitive.push(text);
  };
  const addSensitiveTitle = (title, markerLower) => {
    if (typeof title !== 'string') return;
    const lower = title.trim().toLowerCase();
    if (!lower) return;
    // 标题恰好等于合成标记（目录名/文件名）时，该合成名会在 environment.syntheticFiles 中有意出现；
    // 仅当标题含额外原文（如“ - Notepad”/本地化后缀/用户窗口标题）时才加入泄露扫描。
    if (markerLower && lower === markerLower) return;
    addSensitive(title);
  };
  const rawIdentifierList = [];
  const ownApps = { notepad: null, explorer: null };
  let win32 = null;
  let fgHelper = null;
  let discovery = null;
  let petToken = null;
  let petPage = null;
  let cdpSession = null;
  let app = null;
  let resourceState = null;
  let geometry = null;
  let displays = [];
  let displayIds = new Set();
  let geometryVersion = null;
  let primaryDisplay = null;
  let screenDisplays = [];
  let workAreaDip = null;
  let petInitial = null;
  let initialCtx = null;
  let petWidth = 270;
  let petHeight = 480;
  let environment = null;
  let electronWindowsDiag = null;
  let cleanupSummary = null;
  let fatalError = null;

  const record = (id, status, details, error = null) => {
    const entry = { id, status, details: details ?? null, ...(error ? { error } : {}) };
    checks.push(entry);
    console.log(`[v79-t7-real-apps] ${id}: ${status}${error ? ` err=${error}` : ''}`);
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
  const callChannel = async (route, body = {}, timeoutMs = 30_000) => {
    const kind = FORBIDDEN_ROUTES.has(route) ? 'forbidden' : (READ_ONLY_CHANNEL_ROUTES.has(route) ? 'readonly' : 'other');
    routeLog.push({ at: new Date().toISOString(), route, kind });
    return channelPost(discovery, route, body, timeoutMs);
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
    if (!discovery || !petToken || !app) return { skipped: true, reason: 'runtime-not-ready' };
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
  const physicalRectToDip = (display, rawSpatial) => {
    if (!display || !rawSpatial) return null;
    return {
      x: round(display.boundsDip.x + (rawSpatial.x - display.boundsPhysical.x) / display.scaleFactor, 3),
      y: round(display.boundsDip.y + (rawSpatial.y - display.boundsPhysical.y) / display.scaleFactor, 3),
      width: round(rawSpatial.width / display.scaleFactor, 3),
      height: round(rawSpatial.height / display.scaleFactor, 3),
    };
  };

  async function fetchWindowsRaw() {
    const res = await callChannel('/windows/list', {});
    const wins = Array.isArray(res.json?.windows) ? res.json.windows : [];
    return { status: res.status, windows: wins, rawJson: res.json };
  }

  function snapshotProcesses() {
    const command = "$p = @(Get-Process -Name explorer,notepad -ErrorAction SilentlyContinue | Select-Object ProcessName,Id); if ($p.Count -eq 0) { '' } else { $p | ConvertTo-Json -Compress }; exit 0";
    const out = spawnSync(powershellExe(), ['-NoProfile', '-Command', command], {
      encoding: 'utf8', windowsHide: true, timeout: 15_000,
    });
    if (out.status !== 0) return { ok: false, notepad: [], explorer: [], error: sanitizeError(out.stderr || 'powershell-failed') };
    const text = String(out.stdout ?? '').trim();
    if (!text) return { ok: true, notepad: [], explorer: [] };
    let parsed;
    try { parsed = JSON.parse(text); } catch { return { ok: false, notepad: [], explorer: [], error: 'process-list-parse-failed' }; }
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    const pick = (name) => rows
      .filter((row) => String(row?.ProcessName ?? '').toLowerCase() === name)
      .map((row) => Number(row?.Id))
      .filter((pid) => Number.isSafeInteger(pid) && pid > 0);
    return { ok: true, notepad: pick('notepad'), explorer: pick('explorer') };
  }

  function processListHasPid(processes, pid) {
    if (!processes?.ok || !pid) return false;
    return [...processes.notepad, ...processes.explorer].includes(pid);
  }

  async function waitWindowGone(entry, timeoutMs = 4000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      let gone = false;
      try {
        const res = await callChannel('/windows/list', {});
        const wins = Array.isArray(res.json?.windows) ? res.json.windows : [];
        gone = !wins.some((w) => String(w.handle) === String(entry.handle));
      } catch { gone = false; }
      if (gone) return true;
      if (Date.now() > deadline) return false;
      await sleep(220);
    }
  }

  async function waitOwnWindowRect(entry, expected, timeoutMs = 2000) {
    const deadline = Date.now() + timeoutMs;
    let last = null;
    let previous = null;
    for (;;) {
      try {
        const res = await callChannel('/windows/list', {});
        const wins = Array.isArray(res.json?.windows) ? res.json.windows : [];
        const own = wins.find((w) => String(w.handle) === String(entry.handle)) ?? null;
        last = own?.rect ?? last;
        if (own && expected && Math.abs(own.rect.x - expected.x) <= 4 && Math.abs(own.rect.y - expected.y) <= 4 &&
            Math.abs(own.rect.width - expected.width) <= 4 && Math.abs(own.rect.height - expected.height) <= 4) {
          await sleep(180);
          return own;
        }
        if (own && previous && sameRect(previous, own.rect, 0.5)) {
          await sleep(180);
          return own;
        }
        if (own) previous = own.rect;
      } catch { /* ignore */ }
      if (Date.now() > deadline) return last ? { handle: entry.handle, rect: last } : null;
      await sleep(200);
    }
  }

  function summarizeElementsForEvidence(entry, elements, displaysNow, geomVersion) {
    const dIds = new Set(displaysNow.map((d) => d.displayId));
    const marker = entry.syntheticMarkerLower;
    const controlTypes = {};
    const occlusion = {};
    let targetableVisible = 0;
    for (const el of elements) {
      const t = String(el?.controlType ?? 'unknown');
      controlTypes[t] = (controlTypes[t] ?? 0) + 1;
      const occ = String(el?.occlusion ?? 'unknown');
      occlusion[occ] = (occlusion[occ] ?? 0) + 1;
      const rawSpatial = el?.spatialRect ?? null;
      if (el?.occlusion === 'visible' && validSpatialRectPhysical(rawSpatial, dIds, geomVersion) &&
          el?.isOffscreen === false && el?.virtualized === false) targetableVisible += 1;
    }
    const rootWindowHandleCount = elements.filter((el) => String(el?.windowHandle ?? '') === String(entry.handle)).length;
    return {
      controlTypes,
      occlusionHistogram: occlusion,
      targetableVisibleCount: targetableVisible,
      rootWindowHandleCount,
      nonRootWindowHandleCount: elements.length - rootWindowHandleCount,
      observed: elements.slice(0, 30).map((el) => {
        const rawSpatial = el?.spatialRect ?? null;
        const name = typeof el?.name === 'string' ? el.name : '';
        return {
          controlType: el?.controlType ?? null,
          nameDigest: digestText(el?.name),
          nameLength: name.length,
          nameMatchesSyntheticMarker: name ? name.toLowerCase().includes(marker) : false,
          automationIdDigest: digestText(el?.automationId),
          automationIdPresent: Boolean(el?.automationId),
          runtimeIdPresent: Boolean(el?.runtimeId),
          runtimeIdDigest: digestText(el?.runtimeId),
          processIdMatchesOwnWindow: Number(el?.processId) === Number(entry.windowPid),
          windowHandleDigest: digestHandle(el?.windowHandle),
          windowHandleMatchesRoot: String(el?.windowHandle ?? '') === String(entry.handle),
          rect: el?.rect ?? null,
          spatialRect: rawSpatial,
          spatialRectValid: validSpatialRectPhysical(rawSpatial, dIds, geomVersion),
          interactable: el?.interactable === true,
          isOffscreen: el?.isOffscreen ?? null,
          virtualized: el?.virtualized ?? null,
          occlusion: el?.occlusion ?? null,
        };
      }),
    };
  }

  async function observeAppWindow(entry, label) {
    const displaysRes = await callChannel('/displays/list', {});
    const geom = displaysRes.json ?? {};
    const displaysNow = Array.isArray(geom.displays) ? geom.displays : [];
    const dIds = new Set(displaysNow.map((d) => d.displayId));
    const gVer = geom.geometryVersion ?? null;
    const windowsRes = await callChannel('/windows/list', {});
    const wins = Array.isArray(windowsRes.json?.windows) ? windowsRes.json.windows : [];
    const win = wins.find((w) => String(w.handle) === String(entry.handle)) ?? null;
    let uiaRes = null;
    let uiaError = null;
    try {
      uiaRes = await callChannel('/uia/list', { windowHandle: entry.handle, maxNodes: UIA_MAX_NODES }, 45_000);
    } catch (error) {
      uiaError = sanitizeError(error);
    }
    const json = uiaRes?.json ?? {};
    const elements = Array.isArray(json.elements) ? json.elements : [];
    const elementSummary = summarizeElementsForEvidence(entry, elements, displaysNow, gVer);
    const rawTitle = entry.rawTitle ?? (win?.title ?? '');
    const titleLower = String(rawTitle ?? '').toLowerCase();
    const display = primaryDisplay ? displaysNow.find((d) => d.displayId === primaryDisplay.displayId) ?? null : null;
    const windowSpatialValid = validSpatialRectPhysical(win?.spatialRect, dIds, gVer);
    const windowDipRect = windowSpatialValid && display && win?.spatialRect?.displayId === display.displayId
      ? physicalRectToDip(display, win.spatialRect) : null;
    const summary = {
      label,
      app: entry.app,
      at: new Date().toISOString(),
      window: win ? {
        listed: true,
        handleDigest: digestHandle(win.handle),
        processIdDigest: digestPid(win.processId),
        processName: win.processName ?? null,
        processIdMatchesOwnWindow: Number(win.processId) === Number(entry.windowPid),
        titleDigest: digestText(win.title),
        titleLength: typeof win.title === 'string' ? win.title.length : null,
        titleMatchesSyntheticMarker: typeof win.title === 'string' && win.title.toLowerCase().includes(entry.syntheticMarkerLower),
        rect: win.rect ?? null,
        spatialRect: win.spatialRect ?? null,
        spatialRectValid: windowSpatialValid,
        spatialScaleMatchesDisplay: Boolean(display && win.spatialRect && Math.abs((win.spatialRect.scaleFactor ?? 0) - display.scaleFactor) < 1e-9),
        isForeground: win.isForeground === true,
      } : { listed: false },
      route: {
        displaysStatus: displaysRes.status,
        windowsStatus: windowsRes.status,
        uiaStatus: uiaRes?.status ?? 0,
        uiaOk: uiaRes?.status === 200 && typeof json.windowTitle === 'string' && Array.isArray(json.elements),
        uiaErrorCode: uiaRes && uiaRes.status !== 200 ? (json?.errorCode ?? resErrorCodeSafe(json)) : null,
        error: uiaError,
        windowTitleDigest: digestText(json.windowTitle),
        windowTitleMatchesSyntheticMarker: typeof json.windowTitle === 'string' && json.windowTitle.toLowerCase().includes(entry.syntheticMarkerLower),
        rootHandleMatches: String(json.windowHandle ?? '') === String(entry.handle),
        totalNodes: typeof json.totalNodes === 'number' ? json.totalNodes : null,
        truncated: json.truncated === true,
        customDrawn: typeof json.customDrawn === 'boolean' ? json.customDrawn : null,
        offscreenNodes: typeof json.offscreenNodes === 'number' ? json.offscreenNodes : null,
        virtualizedNodes: typeof json.virtualizedNodes === 'number' ? json.virtualizedNodes : null,
        elementCount: elements.length,
      },
      elements: elementSummary,
      windowDipRect,
    };
    return { summary, elements, rawTitle, windowRaw: win, display, displaysNow, geomVersion: gVer };
  }

  function resErrorCodeSafe(res) {
    const code = res?.json?.errorCode ?? res?.json?.error ?? null;
    return typeof code === 'string' ? code.slice(0, 60) : null;
  }

  function buildElementDipRect(el, display) {
    const rawSpatial = el?.spatialRect ?? null;
    if (!display || !rawSpatial || rawSpatial.displayId !== display.displayId ||
        Math.abs((rawSpatial.scaleFactor ?? 0) - display.scaleFactor) >= 1e-9) return null;
    return physicalRectToDip(display, rawSpatial);
  }

  function predictedPetBounds(anchor) {
    return anchor ? {
      x: anchor.x - petWidth / 2, y: anchor.y - petHeight, width: petWidth, height: petHeight,
    } : null;
  }

  function centerInsideRect(point, rect) {
    if (!point || !rect) return false;
    return point.x >= rect.x && point.x <= rect.x + rect.width &&
      point.y >= rect.y && point.y <= rect.y + rect.height;
  }

  function selectApproachTargetFromObservation(obs, entry) {
    const display = obs.display;
    const wa = workAreaDip;
    if (!display || !wa || !obs.summary.window.listed) return { mode: null, reason: 'window-not-listed' };
    const gVer = obs.geomVersion;
    const dIds = new Set(obs.displaysNow.map((d) => d.displayId));
    const elements = obs.elements;
    const candidates = [];
    for (const el of elements) {
      const rawSpatial = el?.spatialRect ?? null;
      if (!validSpatialRectPhysical(rawSpatial, dIds, gVer)) continue;
      if (rawSpatial.displayId !== display.displayId) continue;
      if (el?.occlusion !== 'visible' || el?.isOffscreen !== false || el?.virtualized !== false) continue;
      if (el?.interactable !== true) continue;
      if (!rectValid(el?.rect)) continue;
      if (!(Number(el?.processId) > 0) || !el?.windowHandle || !el?.runtimeId) continue;
      // 只选顶级窗口句柄与所查询窗口一致的语义元素：产品 approach 到达前只读 reobserver 要求
      // providerIdentity.windowHandle 在 /windows/list 顶层窗口命中，且命中元素的 windowHandle 与之相等；
      // WinUI 部分元素（如 Pane/Document）暴露子 HWND，选中会被 reobserver 判 window-unavailable/target-mismatch。
      if (String(el.windowHandle) !== String(entry.handle)) continue;
      const controlType = String(el?.controlType ?? '');
      if (CONTAINER_ONLY_TYPES.has(controlType)) continue;
      const dipRect = buildElementDipRect(el, display);
      if (!dipRect) continue;
      const predicted = predictApproachAnchor(dipRect, wa, { width: petWidth, height: petHeight });
      if (predicted.status !== 'reachable') continue;
      const center = { x: round(dipRect.x + dipRect.width / 2, 3), y: round(dipRect.y + dipRect.height / 2, 3) };
      const petRect = predictedPetBounds(predicted.anchor);
      if (centerInsideRect(center, petRect)) continue;
      const area = dipRect.width * dipRect.height;
      const preferred = PREFERRED_TARGET_TYPES.has(controlType);
      candidates.push({
        mode: 'element', el, dipRect, predicted, center, petRect, area, preferred, controlType,
        kind: uiaKindFor(controlType),
      });
    }
    candidates.sort((a, b) => {
      if (a.preferred !== b.preferred) return a.preferred ? -1 : 1;
      if (a.el.occlusion !== b.el.occlusion) return a.el.occlusion === 'visible' ? -1 : 1;
      return b.area - a.area;
    });
    if (candidates.length > 0) return { ...candidates[0], reason: null };
    // 窗口级兜底：真实 /windows/list spatialRect（physicalGlobal）→ dipGlobal
    if (obs.summary.window.spatialRectValid && obs.summary.windowDipRect) {
      const dipRect = obs.summary.windowDipRect;
      const predicted = predictApproachAnchor(dipRect, wa, { width: petWidth, height: petHeight });
      const center = { x: round(dipRect.x + dipRect.width / 2, 3), y: round(dipRect.y + dipRect.height / 2, 3) };
      const petRect = predicted.status === 'reachable' ? predictedPetBounds(predicted.anchor) : null;
      if (predicted.status === 'reachable' && petRect && !centerInsideRect(center, petRect)) {
        return {
          mode: 'window', el: null, dipRect, predicted, center, petRect, kind: 'window',
          controlType: null, reason: null,
        };
      }
      return {
        mode: 'window', el: null, dipRect, predicted, center, petRect, kind: 'window',
        controlType: null, reason: predicted.status === 'reachable' ? 'center-covered' : 'predicted-unreachable',
      };
    }
    return { mode: null, reason: 'no-visible-targetable-element-or-window' };
  }

  function planProviderQueries(entry, obs) {
    const plans = [];
    const elements = obs.elements;
    const dIds = new Set(obs.displaysNow.map((d) => d.displayId));
    const gVer = obs.geomVersion;
    const usable = (el) => {
      const rawSpatial = el?.spatialRect ?? null;
      const name = typeof el?.name === 'string' ? el.name.trim() : '';
      const controlType = String(el?.controlType ?? '').trim();
      if (!name || !controlType) return false;
      if (el?.isOffscreen === true || el?.virtualized === true) return false;
      if (!rectValid(el?.rect)) return false;
      if (!(Number(el?.processId) > 0) || !el?.windowHandle || !el?.runtimeId) return false;
      // 与 approach reobserver 对齐：元素 windowHandle 必须是顶级窗口句柄，避免命中 WinUI 子 HWND 元素
      if (String(el.windowHandle) !== String(entry.handle)) return false;
      if (!validSpatialRectPhysical(rawSpatial, dIds, gVer)) return false;
      return true;
    };
    const usableElements = elements.filter(usable);
    const nameKey = (el) => `${String(el.controlType).toLowerCase()}::${String(el.name).trim().toLowerCase()}`;
    const countByName = new Map();
    for (const el of usableElements) countByName.set(nameKey(el), (countByName.get(nameKey(el)) ?? 0) + 1);
    const uniqueByName = usableElements.filter((el) => countByName.get(nameKey(el)) === 1);
    uniqueByName.sort((a, b) => {
      const prefA = PREFERRED_TARGET_TYPES.has(String(a.controlType)) ? 0 : 1;
      const prefB = PREFERRED_TARGET_TYPES.has(String(b.controlType)) ? 0 : 1;
      if (prefA !== prefB) return prefA - prefB;
      const occA = a.occlusion === 'visible' ? 0 : 1;
      const occB = b.occlusion === 'visible' ? 0 : 1;
      if (occA !== occB) return occA - occB;
      return ((b.rect?.width ?? 0) * (b.rect?.height ?? 0)) - ((a.rect?.width ?? 0) * (a.rect?.height ?? 0));
    });
    if (uniqueByName.length > 0) {
      const el = uniqueByName[0];
      const name = String(el.name);
      const controlType = String(el.controlType);
      plans.push({
        id: `${entry.app}-provider-uia-element`,
        mode: 'uia-element',
        query: {
          kind: 'uia-element', targetId: `v79-t7-real-apps-${entry.app}-provider`,
          windowHandle: entry.handle, name, controlType, maxNodes: UIA_MAX_NODES,
        },
        summary: {
          kind: 'uia-element',
          controlType,
          nameDigest: digestText(name),
          nameLength: name.length,
          nameMatchesSyntheticMarker: name.toLowerCase().includes(entry.syntheticMarkerLower),
          uniqueAmongUsable: true,
          occlusion: el.occlusion ?? null,
          expectedProviderKind: uiaKindFor(controlType),
        },
      });
    } else {
      const countByType = new Map();
      for (const el of usableElements) {
        const t = String(el.controlType).toLowerCase();
        countByType.set(t, (countByType.get(t) ?? 0) + 1);
      }
      const uniqueTypeEl = usableElements.find((el) => countByType.get(String(el.controlType).toLowerCase()) === 1);
      if (uniqueTypeEl) {
        const controlType = String(uniqueTypeEl.controlType);
        plans.push({
          id: `${entry.app}-provider-uia-element-type`,
          mode: 'uia-element',
          query: {
            kind: 'uia-element', targetId: `v79-t7-real-apps-${entry.app}-provider`,
            windowHandle: entry.handle, controlType, maxNodes: UIA_MAX_NODES,
          },
          summary: {
            kind: 'uia-element',
            controlType,
            nameDigest: null,
            uniqueControlTypeOnly: true,
            expectedProviderKind: uiaKindFor(controlType),
          },
        });
      }
    }
    // 窗口级兜底：真实 /windows/list 的窗口标题里包含合成标记（我们的自有窗口标题仅含合成路径名）
    const marker = entry.syntheticMarker;
    const titleHasMarker = typeof obs.rawTitle === 'string' && obs.rawTitle.toLowerCase().includes(entry.syntheticMarkerLower);
    const titleQuery = titleHasMarker ? marker : (obs.rawTitle ?? '');
    if (titleQuery) {
      plans.push({
        id: `${entry.app}-provider-window`,
        mode: 'window',
        query: {
          kind: 'window', targetId: `v79-t7-real-apps-${entry.app}-provider-window`,
          titleQuery,
        },
        summary: {
          kind: 'window',
          titleQueryDigest: digestText(titleQuery),
          titleQueryMatchesSyntheticMarker: titleQuery.toLowerCase().includes(entry.syntheticMarkerLower),
          expectedProviderKind: 'window',
        },
      });
    }
    return plans;
  }

  async function runProviderObservation(entry, obs, phase) {
    const plans = planProviderQueries(entry, obs);
    if (plans.length === 0) {
      const out = { phase, plans: [], attempts: [], chosen: null, chosenMode: null, error: 'no-provider-query-plan' };
      providerCallsLog.push(out);
      return out;
    }
    const raw = await runProviderCallsRaw({
      rawDir, discovery,
      calls: plans.map((p) => ({ id: p.id, query: p.query })),
    });
    const attempts = plans.map((plan, index) => {
      const sanitized = sanitizeProviderResult(raw[index], entry.windowPid);
      return {
        id: plan.id,
        mode: plan.mode,
        query: plan.summary,
        result: sanitized,
      };
    });
    const uniqueAttempt = attempts.find((a) => a.result?.ok === true && a.result?.status === 'unique') ?? null;
    const out = {
      phase,
      plans: plans.map((p) => ({ id: p.id, mode: p.mode, summary: p.summary })),
      attempts,
      chosen: uniqueAttempt,
      chosenMode: uniqueAttempt?.mode ?? null,
      chosenKind: uniqueAttempt?.result?.target?.kind ?? null,
      chosenActionable: uniqueAttempt?.result?.target?.actionable ?? null,
      chosenVerificationState: uniqueAttempt?.result?.target?.verificationState ?? null,
      lastStatus: attempts[attempts.length - 1]?.result?.status ?? null,
      lastReason: attempts[attempts.length - 1]?.result?.reason ?? null,
    };
    providerCallsLog.push(out);
    return out;
  }

  function summarizeObservedWindowRaw(win) {
    if (!win) return null;
    return {
      handleDigest: digestHandle(win.handle),
      processIdDigest: digestPid(win.processId),
      processName: win.processName ?? null,
      titleDigest: digestText(win.title),
      rect: win.rect ?? null,
      isForeground: win.isForeground === true,
    };
  }

  function launchOwnApp({ appName, exe, args, cwd }) {
    let spawnError = null;
    let child = null;
    try {
      child = spawn(exe, args, { cwd, detached: true, stdio: 'ignore', shell: false, windowsHide: false });
      child.on('error', (error) => { spawnError = sanitizeError(error); });
    } catch (error) {
      spawnError = sanitizeError(error);
    }
    const childPid = Number(child?.pid);
    if (Number.isSafeInteger(childPid) && childPid > 0) addSensitive(childPid);
    try { child?.unref?.(); } catch { /* ignore */ }
    return { appName, childPid: Number.isSafeInteger(childPid) && childPid > 0 ? childPid : null, spawnError };
  }

  async function pollForNewOwnWindow({ appName, baselineHandles, predicate, timeoutMs = 15_000 }) {
    const deadline = Date.now() + timeoutMs;
    let last = null;
    while (Date.now() < deadline) {
      const cat = await fetchWindowsRaw();
      last = cat;
      const fresh = cat.windows.filter((w) => !baselineHandles.has(String(w.handle)));
      const matched = fresh.find(predicate);
      if (matched) return { found: matched, freshCount: fresh.length, catalog: cat };
      await sleep(320);
    }
    return { found: null, freshCount: 0, catalog: last };
  }

  async function arrangeAndObserveApp(entry) {
    const waPhys = dipRectToPhysical(primaryDisplay, workAreaDip);
    const winW = Math.max(360, Math.min(820, Math.round(waPhys.width * 0.34)));
    const winH = Math.max(260, Math.min(520, Math.round(waPhys.height * 0.34)));
    const candidates = [
      { xRatio: 0.50, yRatio: 0.16 },
      { xRatio: 0.38, yRatio: 0.16 },
      { xRatio: 0.62, yRatio: 0.16 },
      { xRatio: 0.50, yRatio: 0.26 },
      { xRatio: 0.38, yRatio: 0.26 },
    ];
    const attempts = [];
    let best = null;
    for (let i = 0; i < candidates.length; i += 1) {
      const c = candidates[i];
      let winX = Math.round(waPhys.x + waPhys.width * c.xRatio - winW / 2);
      let winY = Math.round(waPhys.y + waPhys.height * c.yRatio - winH / 2);
      winX = Math.min(waPhys.x + waPhys.width - winW, Math.max(waPhys.x, winX));
      winY = Math.min(waPhys.y + waPhys.height - winH, Math.max(waPhys.y, winY));
      if (win32) {
        try {
          if (win32.isIconic(entry.hwnd)) win32.showWindow(entry.hwnd, 9);
          win32.setPos(entry.hwnd, win32.HWND_TOP, winX, winY, winW, winH, win32.SWP_NOZORDER | win32.SWP_NOACTIVATE | win32.SWP_SHOWWINDOW);
        } catch { /* ignore */ }
      }
      const listed = await waitOwnWindowRect(entry, { x: winX, y: winY, width: winW, height: winH });
      await sleep(220);
      const obs = await observeAppWindow(entry, `${entry.app}-placement-${i}`);
      const target = selectApproachTargetFromObservation(obs, entry);
      const attempt = {
        index: i,
        requestedPhysical: { x: winX, y: winY, width: winW, height: winH },
        actualPhysical: listed ? { x: listed.rect.x, y: listed.rect.y, width: listed.rect.width, height: listed.rect.height } : null,
        targetMode: target.mode ?? null,
        targetReason: target.reason ?? null,
        targetControlType: target.controlType ?? null,
        targetDipRect: target.dipRect ?? null,
        targetOcclusion: target.mode === 'element' ? (target.el?.occlusion ?? null) : null,
        targetPredictedStatus: target.predicted?.status ?? null,
        elementCountObserved: obs.summary.route.elementCount,
        uiaStatus: obs.summary.route.uiaStatus,
        customDrawn: obs.summary.route.customDrawn,
      };
      attempts.push(attempt);
      if (target.mode && target.predicted?.status === 'reachable' && !target.reason) {
        best = { attemptIndex: i, obs, target, attempt };
        break;
      }
      if (!best || (target.mode && !target.reason)) best = { attemptIndex: i, obs, target, attempt };
    }
    const chosen = best ?? { attemptIndex: attempts.length - 1, obs: null, target: null, attempt: attempts[attempts.length - 1] ?? null };
    entry.placement = {
      attempts,
      chosenAttemptIndex: chosen.attemptIndex,
      note: 'harness 仅对自有临时 Notepad/Explorer 窗口用 Win32 SetWindowPos 调整位置与大小，便于真实只读 /uia/list 观察到未被遮挡且可达的目标；不点击/不输入目标应用。',
    };
    entry.observation = chosen.obs;
    entry.target = chosen.target;
    return chosen;
  }

  async function runRealAppApproachFlow({ entry, targetId }) {
    const preClear = await clearApproach(`preclear-${entry.app}`);
    // 观察前先把自有目标窗口提到前台（只操作 harness 自己启动的窗口），避免被另一自有窗口遮挡导致只能选窗口级目标
    const preActivation = await fgHelper.activateOwn(entry.hwnd);
    await sleep(220);
    const freshObs = await observeAppWindow(entry, `${entry.app}-approach-observe`);
    const targetInfo = selectApproachTargetFromObservation(freshObs, entry);
    if (!targetInfo.mode || targetInfo.reason) {
      return {
        ok: false, reason: targetInfo.reason ?? 'no-target',
        details: { app: entry.app, preClear, preActivation, observation: freshObs.summary, targetSelection: { mode: targetInfo.mode ?? null, reason: targetInfo.reason ?? null } },
      };
    }
    const s = freshObs.summary;
    const display = primaryDisplay;
    const dipRect = targetInfo.dipRect;
    const predicted = targetInfo.predicted;
    const mode = targetInfo.mode;
    const el = targetInfo.el;
    const expectedKind = targetInfo.kind;
    const wa = workAreaDip;

    const harnessNormalization = {
      source: mode === 'element'
        ? `real /uia/list ${el.controlType} element of harness-launched temporary ${entry.app} window (synthetic path under isolated temp data root; name/automationId/runtimeId redacted to digests in evidence)`
        : `real /windows/list window rect of harness-launched temporary ${entry.app} window (synthetic path under isolated temp data root; title redacted to digest in evidence)`,
      rawSpatialRect: mode === 'element' ? (el.spatialRect ?? null) : (s.window.spatialRect ?? null),
      dipRect,
      expectedKind,
      displayId: display.displayId,
      formula: 'dipGlobal = display.boundsDip + (physicalGlobal - display.boundsPhysical) / display.scaleFactor',
      transformations: [
        'physicalGlobal→dipGlobal（按同一 DisplayGeometry/scaleFactor 换算）',
        'verificationState=verified（harness 按真实唯一观测构造）',
        'actionable=true（仅移动/指示验收场景显式升级；产品 WindowUiaObservationProvider 只读观察原始输出恒 actionable=false，见 providerObservation）',
      ],
      note: 'harness 规范化；不是原始 /uia/list、/windows/list 或 provider 的直接输出。',
    };

    const observationChecks = {
      windowListed: s.window.listed === true,
      windowProcessMatchesOwnWindow: s.window.processIdMatchesOwnWindow === true,
      windowTitleContainsSyntheticMarker: s.window.titleMatchesSyntheticMarker === true,
      windowSpatialRectValid: s.window.spatialRectValid === true,
      windowSpatialScaleMatchesDisplay: s.window.spatialScaleMatchesDisplay === true,
      targetModeElementOrWindow: mode === 'element' || mode === 'window',
      targetSpatialRectValid: validSpatialRectPhysical(mode === 'element' ? el?.spatialRect : s.window.spatialRect, new Set(freshObs.displaysNow.map((d) => d.displayId)), freshObs.geomVersion),
      targetDisplayMatchesPrimary: (mode === 'element' ? el?.spatialRect?.displayId : s.window.spatialRect?.displayId) === display.displayId,
      targetScaleMatchesDisplay: Number((mode === 'element' ? el?.spatialRect?.scaleFactor : s.window.spatialRect?.scaleFactor) ?? 0) === display.scaleFactor,
      targetOcclusionVisible: mode === 'element' ? el?.occlusion === 'visible' : true,
      targetNotOffscreenOrVirtualized: mode === 'element' ? (el?.isOffscreen === false && el?.virtualized === false) : true,
      targetInteractable: mode === 'element' ? el?.interactable === true : true,
      petCtxAtStartMatchesDisplay: true,
    };

    // 由 predictApproachAnchor 选择与目标保持距离的起始位置
    let startRect = null;
    const anchorTopY = Math.round(predicted.anchor.y - petHeight);
    const targetCenterX = dipRect.x + dipRect.width / 2;
    const minCenter = wa.x + 8 + petWidth / 2;
    const maxCenter = wa.x + wa.width - 8 - petWidth / 2;
    const clampCenter = (cx) => Math.min(maxCenter, Math.max(minCenter, cx));
    const horizontalClear = (cx) => (cx + petWidth / 2 <= dipRect.x - 8) ||
      (cx - petWidth / 2 >= dipRect.x + dipRect.width + 8);
    const rawCandidates = [
      predicted.anchor.x <= targetCenterX ? predicted.anchor.x - 300 : predicted.anchor.x + 300,
      predicted.anchor.x <= targetCenterX ? predicted.anchor.x + 300 : predicted.anchor.x - 300,
      dipRect.x - petWidth / 2 - 80,
      dipRect.x + dipRect.width + petWidth / 2 + 80,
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
    const startY = Math.min(wa.y + wa.height - petHeight - 8, Math.max(wa.y + 8, anchorTopY));
    startRect = { x: Math.round(centerX - petWidth / 2), y: Math.round(startY), width: petWidth, height: petHeight };

    const placed = await setupPetBounds(startRect);
    await sleep(300);
    const boundsBefore = await petBoundsNow();
    const petCtxAtStart = await petSpatialContext();
    const petCtxMatchesDisplay = Boolean(petCtxAtStart &&
      petCtxAtStart.displayId === display.displayId &&
      petCtxAtStart.geometryVersion === geometryVersion &&
      Math.abs((petCtxAtStart.scaleFactor ?? 0) - display.scaleFactor) < 1e-9);
    observationChecks.petCtxAtStartMatchesDisplay = petCtxMatchesDisplay;

    const activation = await fgHelper.activateOwn(entry.hwnd);
    await sleep(240);
    const fgBefore = win32.fg();
    const petFocusBefore = await petWindowFocused();
    const activeBefore = await activeElementNow();

    await resetStats();
    await setCapture({ captureWrites: true, captureStacks: true });
    await resetRendererEvents();
    const fgPreCommand = win32.fg();
    const now = Date.now();
    const providerIdentity = mode === 'element'
      ? {
        provider: 'uia',
        windowHandle: String(el.windowHandle || entry.handle),
        processId: Number(el.processId) > 0 ? Number(el.processId) : entry.windowPid,
        uiaPath: `RuntimeId:${el.runtimeId || el.automationId || 'target'}`.slice(0, 512),
      }
      : {
        provider: 'uia',
        windowHandle: entry.handle,
        processId: entry.windowPid,
        uiaPath: 'window',
      };
    const target = {
      targetId,
      observationGeneration: 1,
      providerIdentity,
      kind: expectedKind,
      verificationState: 'verified',
      actionable: true,
      confidence: 0.8,
      targetRect: {
        space: 'dipGlobal',
        x: dipRect.x, y: dipRect.y, width: dipRect.width, height: dipRect.height,
        displayId: display.displayId,
        scaleFactor: display.scaleFactor,
        geometryVersion,
        observedAt: now,
      },
      approachAnchor: null,
      observedAt: now,
      expiresAt: now + 60_000,
    };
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
    await sleep(950);
    const finalEv = await mainEvent();
    const boundsAfterWait = await petBoundsNow();
    const roam = await petRoamSnapshot();
    const motion = await petMotionSnapshot();
    const statsNow = await readStats();
    const dom = await inspectIndicatorDom(petPage);
    const rendererEvents = await readRendererEvents();
    const fgAfter = win32.fg();
    const petFocusAfter = await petWindowFocused();
    const foreground = {
      activation,
      fgBeforeDigest: digestHandle(fgBefore),
      fgAfterDigest: digestHandle(fgAfter),
      targetForegroundBefore: fgBefore === entry.hwnd,
      targetForegroundAfter: fgAfter === entry.hwnd,
      fgUnchanged: fgBefore !== null && fgBefore === fgAfter,
      petFocusedBefore: petFocusBefore?.focused ?? null,
      petFocusedAfter: petFocusAfter?.focused ?? null,
      petFocusedStayedFalse: petFocusBefore?.focused === false && petFocusAfter?.focused === false,
      petVisibleBefore: petFocusBefore?.visible ?? null,
      petVisibleAfter: petFocusAfter?.visible ?? null,
      activeElementBefore: activeBefore,
      activeElementAfter: dom.activeElement,
      activeElementUnchanged: activeBefore === dom.activeElement,
      activeElementNotPromptButton: !String(dom.activeElement ?? '').startsWith('pet-target-'),
      fgPreCommandDigest: digestHandle(fgPreCommand),
      fgPostCommandDigest: digestHandle(fgPostCommand),
    };
    foreground.fgPreCommandMatchesBefore = foreground.fgPreCommandDigest === foreground.fgBeforeDigest;
    foreground.fgPostCommandMatchesPreCommand = foreground.fgPostCommandDigest === foreground.fgPreCommandDigest;
    if (fgAfter && fgAfter !== entry.hwnd) {
      const winsRes = await callChannel('/windows/list', {});
      const wins = Array.isArray(winsRes.json?.windows) ? winsRes.json.windows : [];
      const match = wins.find((w) => digestHandle(w.handle) === digestHandle(fgAfter)) ?? null;
      const isOwnElectron = (electronWindowsDiag ?? []).some((x) => x.handleDigest === digestHandle(fgAfter));
      foreground.fgAfterMeta = match ? {
        listed: true,
        titleDigest: digestText(match.title),
        titleMatchesSyntheticMarker: typeof match.title === 'string' && match.title.toLowerCase().includes(entry.syntheticMarkerLower),
        processName: match.processName ?? null,
        processIdMatchesOwnWindow: Number(match.processId) === Number(entry.windowPid),
        matchesElectronOwnWindow: isOwnElectron,
        rect: match.rect ?? null,
      } : { listed: false, matchesElectronOwnWindow: isOwnElectron };
      foreground.externalForegroundInterference = !isOwnElectron && !(match && Number(match.processId) === Number(entry.windowPid));
    } else {
      foreground.externalForegroundInterference = false;
    }
    if (foreground.targetForegroundBefore) foregroundRecords.push({ id: `flow:${entry.app}:${targetId}`, ...foreground });

    // 产品 provider 真实只读观察（恒 actionable=false）；用同一观测步骤的查询计划
    let providerObservation = null;
    let providerErr = null;
    try {
      providerObservation = await runProviderObservation(entry, freshObs, `real-app-${entry.app}-approach`);
    } catch (error) {
      providerErr = sanitizeError(error);
    }
    const providerChosen = providerObservation?.chosen ?? null;
    const providerUnique = providerChosen?.result?.ok === true && providerChosen?.result?.status === 'unique';
    const providerExpectedKind = providerChosen?.query?.expectedProviderKind ?? null;
    const providerKind = providerChosen?.result?.target?.kind ?? null;
    const providerActionableFalse = providerUnique && providerChosen?.result?.target?.actionable === false;
    const providerTargetDisplayMatches = providerUnique &&
      providerChosen?.result?.target?.targetRect?.displayId === display.displayId &&
      providerChosen?.result?.target?.targetRect?.space === 'physicalGlobal';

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
    const targetCenter = { x: round(dipRect.x + dipRect.width / 2, 3), y: round(dipRect.y + dipRect.height / 2, 3) };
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
    const inWorkArea = (point) => Boolean(point && wa.width > 0 && wa.height > 0 &&
      point.x >= wa.x && point.x <= wa.x + wa.width && point.y >= wa.y && point.y <= wa.y + wa.height);
    const ratioOf = (point) => point && wa.width > 0 && wa.height > 0 ? {
      x: round((point.x - wa.x) / wa.width, 4),
      y: round((point.y - wa.y) / wa.height, 4),
    } : null;
    const petCenterAfter = boundsAfterWait ? {
      x: boundsAfterWait.x + boundsAfterWait.width / 2, y: boundsAfterWait.y + boundsAfterWait.height / 2,
    } : null;
    const ratios = {
      workAreaDip: wa,
      targetCenter: ratioOf(targetCenter),
      actualAnchor: ratioOf(actualAnchor),
      petCenterAfter: ratioOf(petCenterAfter),
      dpiScaleRatio: round(display.scaleFactor, 4),
      spatialRectScaleMatchesDisplay: Number((mode === 'element' ? el?.spatialRect?.scaleFactor : s.window.spatialRect?.scaleFactor) ?? 0) === display.scaleFactor,
      arrivalDeltaOverPetSize: deltaToAnchor ? {
        dxOverPetWidth: round(Math.abs(deltaToAnchor.centerDx) / petWidth, 4),
        dyOverPetHeight: round(Math.abs(deltaToAnchor.bottomDy) / petHeight, 4),
      } : null,
      displacementDistanceOverPetWidth: displacement ? round(displacement.distance / petWidth, 4) : null,
    };
    const ratiosOk = Boolean(
      ratios.workAreaDip && ratios.workAreaDip.width > 0 && ratios.workAreaDip.height > 0 &&
      ratios.targetCenter && ratios.actualAnchor && ratios.petCenterAfter &&
      [ratios.targetCenter, ratios.actualAnchor, ratios.petCenterAfter].every((r) => r.x >= 0 && r.x <= 1 && r.y >= 0 && r.y <= 1) &&
      inWorkArea(targetCenter) && inWorkArea(actualAnchor) && inWorkArea(petCenterAfter) &&
      ratios.spatialRectScaleMatchesDisplay === true &&
      ratios.arrivalDeltaOverPetSize &&
      ratios.arrivalDeltaOverPetSize.dxOverPetWidth <= round(APPROACH_TOLERANCE_DIP / petWidth, 4) + 1e-6 &&
      ratios.arrivalDeltaOverPetSize.dyOverPetHeight <= round(APPROACH_TOLERANCE_DIP / petHeight, 4) + 1e-6,
    );

    // 识别主进程全屏目标高亮 overlay 窗口（v7.9 Task 6 target-highlight-overlay 使用独立全屏 BrowserWindow）：
    // task7MainPatch 全局统计 BrowserWindow.prototype.setBounds，会把 overlay 的 setBounds(displayBoundsDip) 计入；
    // 本脚本按窗口列表与显示 bounds 将该类 overlay 写单列，pet 移动写仍按仲裁者严格校验。
    let electronWindowsAtIndication = null;
    try {
      const wins = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => {
        let url = '';
        let title = '';
        let hwnd = 0;
        try { url = w.webContents.getURL(); } catch { /* ignore */ }
        try { title = w.getTitle(); } catch { /* ignore */ }
        try {
          const buf = w.getNativeWindowHandle();
          hwnd = buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0);
        } catch { /* ignore */ }
        return {
          id: w.id,
          urlKind: url.startsWith('data:') ? 'data' : (url.startsWith('http') ? 'http' : 'other'),
          titleMatchesOverlayConstant: title === 'Target Highlight',
          bounds: w.getBounds(),
          visible: w.isVisible(),
          hwnd,
        };
      }));
      electronWindowsAtIndication = wins.map((w) => ({
        id: w.id,
        urlKind: w.urlKind,
        titleMatchesProductOverlayConstant: w.titleMatchesOverlayConstant,
        bounds: w.bounds,
        visible: w.visible,
        handleDigest: digestHandle(w.hwnd),
      }));
    } catch { electronWindowsAtIndication = null; }
    const displayDipBounds = display.boundsDip;
    const overlayWindowDetected = Boolean(electronWindowsAtIndication?.some((w) =>
      w.titleMatchesProductOverlayConstant || (
        w.visible && w.bounds.x === displayDipBounds.x && w.bounds.y === displayDipBounds.y &&
        w.bounds.width === displayDipBounds.width && w.bounds.height === displayDipBounds.height
      )));
    const stats = statsNow?.stats ?? null;
    const writes = Array.isArray(statsNow?.writes) ? statsNow.writes : [];
    const sizeKey = `${petWidth}x${petHeight}`;
    const arbiterSources = new Set(['roam', 'arbiter-coalesced']);
    const isOverlayWrite = (w) => overlayWindowDetected && w.kind === 'setBounds' &&
      w.x === displayDipBounds.x && w.y === displayDipBounds.y &&
      w.width === displayDipBounds.width && w.height === displayDipBounds.height &&
      `${w.width}x${w.height}` !== sizeKey;
    const overlayWrites = writes.filter(isOverlayWrite);
    const petWrites = writes.filter((w) => !isOverlayWrite(w));
    const petSources = {};
    const petSizeKeys = {};
    let petOutsideArbiter = 0;
    for (const w of petWrites) {
      petSources[w.source] = (petSources[w.source] ?? 0) + 1;
      if (!w.arbiter) petOutsideArbiter += 1;
      const k = `${w.width}x${w.height}`;
      petSizeKeys[k] = (petSizeKeys[k] ?? 0) + 1;
    }
    const writeStatsOk = Boolean(stats && petWrites.length > 0 && petOutsideArbiter === 0 &&
      stats.setPositionCount === 0 &&
      Object.keys(petSources).length > 0 &&
      Object.keys(petSources).every((k) => arbiterSources.has(k)) &&
      (petSources.roam ?? 0) > 0 &&
      Object.keys(petSizeKeys).length === 1 && Object.keys(petSizeKeys)[0] === sizeKey &&
      petWrites.every((w) => arbiterSources.has(w.source) && w.arbiter === true));
    const writesAfterArrival = petWrites.filter((w) => w.t >= arrivedAt);
    const overlayWritesAfterArrival = overlayWrites.filter((w) => w.t >= arrivedAt);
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

    const checksObj = {
      ...observationChecks,
      providerUnique,
      providerReadOnlyActionableFalse: providerActionableFalse,
      providerKindMatches: providerUnique && providerKind === providerExpectedKind,
      providerTargetDisplayMatches,
      httpOk, approachingSeen, indicatingEvent, indicationMatches, indicationDisplayMatches, indicationAnchorMatchesPlan,
      planReachable, movementIdOk, winGenOk, decisionOk, anchorMatchesPredicted, arrivedAtAnchor, movedEnough,
      targetCenterNotCovered: !targetCenterCoveredByPet,
      ratiosOk, writeStatsOk, postArrivalZero, roamStopped, motionIdle, boundsStableAfter, domOk, rendererOk,
    };
    const pass = Object.values(checksObj).every(Boolean);
    const details = {
      app: entry.app,
      preClear,
      preActivation,
      targetSource: {
        mode,
        controlType: mode === 'element' ? el.controlType : null,
        nameDigest: mode === 'element' ? digestText(el.name) : null,
        nameMatchesSyntheticMarker: mode === 'element' ? String(el.name).toLowerCase().includes(entry.syntheticMarkerLower) : null,
        expectedKind,
        uiaKindMapping: mode === 'element' ? uiaKindFor(el.controlType) : 'window',
      },
      appObservation: s,
      harnessNormalization,
      targetSummary: summarizeTarget(target),
      providerObservation,
      providerErr,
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
      ratios,
      movementId: finalSnap?.movementId ?? null,
      windowGeneration: { initial: initialCtx.windowGeneration, event: finalEv?.windowGeneration ?? null },
      electronWindowsAtIndication,
      overlayWindowDetected,
      writes: {
        rawStatsAllBrowserWindows: {
          productWrites: stats?.productCount ?? null,
          setupCount: stats?.setupCount ?? null,
          setPositionCount: stats?.setPositionCount ?? null,
          outsideArbiter: stats?.outsideArbiter ?? null,
          sources: stats?.sources ?? null,
          sizeKeys: stats?.sizeKeys ?? null,
          minGapMs: round(stats?.minGapMs ?? null, 2),
          maxWritesIn1s: stats?.maxWritesIn1s ?? null,
        },
        petMovementWrites: petWrites.length,
        petSources,
        petOutsideArbiter,
        petSizeKeys,
        petWritesAfterArrival: writesAfterArrival.length,
        overlayWindowDetected,
        overlayWritesCount: overlayWrites.length,
        overlayWritesAfterArrival: overlayWritesAfterArrival.length,
        overlayWriteClassificationNote: 'task7MainPatch 全局拦截 BrowserWindow.setBounds，因此全屏目标高亮 overlay 窗口（title=Target Highlight / data 静态页，bounds=display.boundsDip）的 setBounds 会以 source=unknown/arbiter=false 计入 rawStatsAllBrowserWindows；本脚本按 overlay 窗口存在 + 显示 bounds 精确匹配将其单列为 overlayWrites，pet 移动写仅以 petMovementWrites 校验全经仲裁者。',
        samplePetWrites: petWrites.length ? [petWrites[0], petWrites[Math.floor(petWrites.length / 2)], petWrites[petWrites.length - 1]].map((w) => ({
          tOffsetMs: w.t - tCmd, kind: w.kind, x: w.x, y: w.y, width: w.width, height: w.height, source: w.source, arbiter: w.arbiter,
        })) : [],
        sampleOverlayWrites: overlayWrites.length ? overlayWrites.slice(0, 4).map((w) => ({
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
    if (overlayWrites.length > 0 && !findings.some((f) => f.id === 'harness-main-patch-counts-overlay-window-write')) {
      findings.push({
        id: 'harness-main-patch-counts-overlay-window-write',
        severity: 'needs-review',
        message: '真机观测：v7.9 Task 6 全屏目标高亮 overlay（独立 BrowserWindow，title=Target Highlight，target-highlight-overlay.ts 中 setBounds(displayBoundsDip)）在 approach/indicating 期间产生 1 次全屏 setBounds；既有 v78 task7MainPatch 全局拦截 BrowserWindow.prototype.setBounds 且未区分窗口归属，将其以 source=unknown/arbiter=false 计入 productCount/outsideArbiter。该写不是 pet 移动写（pet 移动写全部经仲裁者、尺寸 270x480）；本脚本已在 writes 中单列 overlayWrites 并保留 rawStatsAllBrowserWindows，未改产品源码或既有 main patch。',
      });
    }
    flowsSummary.push({
      app: entry.app,
      targetMode: mode,
      targetControlType: details.targetSource.controlType,
      expectedKind,
      targetId,
      targetRectDip: dipRect,
      actualAnchor,
      movementId: finalSnap?.movementId ?? null,
      phase: finalSnap?.phase ?? null,
      targetCenterCoveredByPet,
      providerKind,
      providerActionable: providerChosen?.result?.target?.actionable ?? null,
      status: pass ? 'PASS' : (planReachable ? 'FAIL' : 'UNCOVERED'),
    });
    return { ok: pass, details };
  }

  function foregroundSnapshotSummary(foreground) {
    return {
      activation: foreground.activation,
      fgBeforeDigest: foreground.fgBeforeDigest,
      fgAfterDigest: foreground.fgAfterDigest,
      targetForegroundBefore: foreground.targetForegroundBefore,
      targetForegroundAfter: foreground.targetForegroundAfter,
      fgUnchanged: foreground.fgUnchanged,
      petFocusedBefore: foreground.petFocusedBefore,
      petFocusedAfter: foreground.petFocusedAfter,
      petFocusedStayedFalse: foreground.petFocusedStayedFalse,
      petVisibleBefore: foreground.petVisibleBefore,
      petVisibleAfter: foreground.petVisibleAfter,
      activeElementBefore: foreground.activeElementBefore,
      activeElementAfter: foreground.activeElementAfter,
      activeElementUnchanged: foreground.activeElementUnchanged,
      activeElementNotPromptButton: foreground.activeElementNotPromptButton,
      fgPreCommandDigest: foreground.fgPreCommandDigest,
      fgPostCommandDigest: foreground.fgPostCommandDigest,
      fgPreCommandMatchesBefore: foreground.fgPreCommandMatchesBefore,
      fgPostCommandMatchesPreCommand: foreground.fgPostCommandMatchesPreCommand,
      externalForegroundInterference: foreground.externalForegroundInterference === true,
      fgAfterMeta: foreground.fgAfterMeta ?? null,
    };
  }

  // ── 自有窗口/进程清理（只动 harness 启动的自有对象） ──
  async function cleanupOwnApps() {
    const result = {
      notepad: null,
      explorer: null,
      nonOwnedPreserved: null,
      tempDataRootRemoved: false,
      notes: [
        '只关闭 harness 自己启动/定位的自有窗口与自有进程；Explorer 绝不被 kill（Explorer 仅对自有新窗口 PostMessage WM_CLOSE）。',
      ],
    };
    const closeWindowWithMessage = async (entry) => {
      const out = {
        app: entry.app,
        launched: entry.launched === true,
        windowFound: Boolean(entry.hwnd),
        handleDigest: entry.hwnd ? digestHandle(entry.handle) : null,
        closedByMessage: false,
        closeAttempts: 0,
        windowGone: null,
        neverKilledNonOwned: true,
      };
      if (!entry.hwnd) return out;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        out.closeAttempts += 1;
        try { if (win32?.postClose(entry.hwnd)) out.closedByMessage = true; } catch { /* ignore */ }
        const gone = await waitWindowGone(entry, 3200);
        if (gone) { out.windowGone = true; break; }
      }
      if (out.windowGone === null) out.windowGone = await waitWindowGone(entry, 1200);
      return out;
    };

    // Notepad：关闭自有窗口；仅当仍有自有非基线 notepad.exe 时才结束该自有进程
    if (ownApps.notepad) {
      const entry = ownApps.notepad;
      const out = await closeWindowWithMessage(entry);
      const baselinePids = new Set(entry.baselineProcessPids ?? []);
      const candidates = [entry.windowPid, entry.spawnedChildPid]
        .map((v) => Number(v)).filter((v) => Number.isSafeInteger(v) && v > 0 && !baselinePids.has(v));
      let procs = snapshotProcesses();
      let aliveOwn = candidates.filter((pid) => procs.ok && procs.notepad.includes(pid));
      out.killedOwnProcess = false;
      out.killedOwnPidDigests = [];
      if (aliveOwn.length > 0) {
        for (const pid of aliveOwn) {
          try {
            spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
            out.killedOwnPidDigests.push(digestPid(pid));
          } catch { /* ignore */ }
        }
        out.killedOwnProcess = true;
        await sleep(700);
        procs = snapshotProcesses();
        aliveOwn = candidates.filter((pid) => procs.ok && procs.notepad.includes(pid));
      }
      out.ownProcessAliveAfter = aliveOwn.length > 0;
      out.windowGoneAfter = entry.hwnd ? await waitWindowGone(entry, 1500) : true;
      out.spawnedChildDigest = digestPid(entry.spawnedChildPid);
      out.windowPidDigest = digestPid(entry.windowPid);
      out.baselineNotepadPidsUntouched = baselinePids.size === 0 ||
        [...baselinePids].every((pid) => procs.ok && procs.notepad.includes(pid));
      result.notepad = out;
    }

    // Explorer：绝不 kill explorer.exe；只对自有窗口 PostMessage WM_CLOSE，随后核对基线窗口/进程保留
    if (ownApps.explorer) {
      const entry = ownApps.explorer;
      const out = await closeWindowWithMessage(entry);
      out.neverKilledExplorerProcess = true;
      out.explorerProcessKilled = false;
      out.handleDigest = digestHandle(entry.handle);
      out.windowGoneAfter = entry.hwnd ? await waitWindowGone(entry, 1500) : true;
      out.spawnedChildDigest = digestPid(entry.spawnedChildPid);
      const baselineSet = new Set(entry.baselineProcessPids ?? []);
      out.spawnedChildWasNewProcess = Boolean(entry.spawnedChildPid && !baselineSet.has(entry.spawnedChildPid));
      if (out.spawnedChildWasNewProcess) {
        // 仅等待并观察自有 explorer 子进程自然退出（窗口关闭后），绝不 kill explorer.exe。
        const exitDeadline = Date.now() + 4000;
        let alive = true;
        while (Date.now() < exitDeadline) {
          const procsNow = snapshotProcesses();
          alive = procsNow.ok && procsNow.explorer.includes(entry.spawnedChildPid);
          if (!alive) break;
          await sleep(300);
        }
        out.spawnedChildExitedAfterWindowClose = !alive;
        out.spawnedChildAliveAfterWait = alive;
      } else {
        out.spawnedChildExitedAfterWindowClose = null;
        out.spawnedChildAliveAfterWait = null;
      }
      result.explorer = out;
    }

    // 基线非自有进程/窗口保留核对（用户 explorer/notepad 不变）
    const procsAfter = snapshotProcesses();
    const baselineExplorerPids = [...new Set(ownApps.explorer?.baselineProcessPids ?? [])];
    const baselineNotepadPids = [...new Set(ownApps.notepad?.baselineProcessPids ?? [])];
    const baselineWindowMap = new Map();
    for (const bw of (ownApps.explorer?.baselineExplorerWindows ?? [])) {
      baselineWindowMap.set(String(bw.handle), bw);
    }
    const baselineExplorerWindows = [...baselineWindowMap.values()];
    let currentWins = [];
    try {
      const res = await callChannel('/windows/list', {});
      currentWins = Array.isArray(res.json?.windows) ? res.json.windows : [];
    } catch { currentWins = []; }
    const currentHandles = new Set(currentWins.map((w) => String(w.handle)));
    const preservedBaselineWindows = baselineExplorerWindows.filter((b) => currentHandles.has(String(b.handle)));
    result.nonOwnedPreserved = {
      baselineExplorerProcessCount: baselineExplorerPids.length,
      baselineExplorerProcessesAliveAll: procsAfter.ok && baselineExplorerPids.every((pid) => procsAfter.explorer.includes(pid)),
      baselineNotepadProcessCount: baselineNotepadPids.length,
      baselineNotepadProcessesAliveAll: procsAfter.ok && baselineNotepadPids.every((pid) => procsAfter.notepad.includes(pid)),
      baselineNonOwnedWindowCount: baselineExplorerWindows.length,
      baselineNonOwnedWindowsPreservedCount: preservedBaselineWindows.length,
      baselineNonOwnedWindowsPreservedAll: preservedBaselineWindows.length === baselineExplorerWindows.length,
      ownExplorerWindowStillListed: Boolean(ownApps.explorer?.hwnd && currentHandles.has(String(ownApps.explorer.handle))),
      ownNotepadWindowStillListed: Boolean(ownApps.notepad?.hwnd && currentHandles.has(String(ownApps.notepad.handle))),
      processNamesOnly: true,
    };
    return result;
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

    const next = await startNextDev({ port: DEV_PORT, dataRoot, rawDir, label: 'v79-t7-real-apps' });
    resourceState = { next };
    const devUrl = `http://127.0.0.1:${DEV_PORT}`;
    const electron = await launchElectronTask7({
      dataRoot, userDataDir, rawDir, devUrl, debugPort: DEBUG_PORT, electronExe: tempElectronExe, label: 'v79-t7-real-apps-electron',
    });
    resourceState.electron = electron;
    app = electron.app;
    await app.evaluate(task7MainPatch, Date.now());
    await setCapture({ captureWrites: true, captureStacks: true });
    discovery = await waitForDiscovery(dataRoot, 90_000);
    win32 = await loadWin32();
    if (!win32) throw new Error('koffi/Win32 不可用，无法安排/关闭自有 Notepad/Explorer 窗口与 pet 位置');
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
    screenDisplays = await app.evaluate(({ screen }) => screen.getAllDisplays().map((d) => ({
      id: String(d.id), bounds: d.bounds, workArea: d.workArea, scaleFactor: d.scaleFactor,
    })));
    workAreaDip = workAreaFor(primaryDisplay);
    if (!workAreaDip || !(workAreaDip.width > 0 && workAreaDip.height > 0)) throw new Error('缺少主显示器工作区 DIP 信息');

    // 打开隔离桌宠窗（真实 /pet/command action=open）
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
      return {
        status: ok ? 'PASS' : 'FAIL',
        details: {
          petStatusBeforeOpen: { status: statusBefore.status, ok: statusBefore.json?.ok ?? false, open: statusBefore.json?.open ?? null },
          openCommand: { status: openRes.status, ok: openRes.json?.ok ?? false, open: openRes.json?.open ?? null, modelId: openRes.json?.modelId ?? null },
          petPage: pageInfo,
          hookedRendererEvents: hooked,
          cdpSessionAvailable: Boolean(cdpSession),
          windowGeneration: ctx.windowGeneration,
          geometryVersion: ctx.geometryVersion,
          displayId: ctx.displayId,
          petBounds: bounds,
        },
      };
    });
    if (!petInitial) throw new Error('桌宠窗未成功打开，后续矩阵无法执行');
    initialCtx = petInitial.ctx;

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
      harnessApps: {
        notepad: 'system notepad.exe launched by harness with a synthetic text file under isolated temp data root',
        explorer: 'system explorer.exe /n,<synthetic temp folder> launched by harness; own new window closed only via PostMessage WM_CLOSE; explorer.exe never killed',
        syntheticFiles: [
          `synthetic/${SYNTHETIC_NOTE_NAME}`,
          `synthetic/${SYNTHETIC_EXPLORER_DIR_NAME}/${SYNTHETIC_SAMPLE_FILES[0]}`,
          `synthetic/${SYNTHETIC_EXPLORER_DIR_NAME}/${SYNTHETIC_SAMPLE_FILES[1]}`,
        ],
        syntheticRootLabel: `${DEFAULT_RAW_DIR}/synthetic`,
        noUserFilesRead: true,
        noInputSentToApps: true,
      },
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
      localHour: new Date().getHours(),
      dataRootLabel: `${DEFAULT_RAW_DIR}/data`,
      rawDirLabel,
      repoHeadAtStart: repoHead,
      desktopDistNote: '由本轮运行前 pnpm --filter @wbfm/shared build 与 pnpm --filter @wbfm/desktop build 更新的 ignored dist',
    };

    // ── 1) 临时 Notepad ──────────────────────────────────────────────
    let notepadEntry = null;
    await step('real-app-notepad-observation', async () => {
      const baselineProcs = snapshotProcesses();
      if (!baselineProcs.ok) throw new Error(`进程快照失败：${baselineProcs.error ?? 'unknown'}`);
      for (const pid of baselineProcs.notepad) { addSensitive(pid); rawIdentifierList.push(String(pid)); }
      for (const pid of baselineProcs.explorer) { addSensitive(pid); rawIdentifierList.push(String(pid)); }
      if (baselineProcs.notepad.length > 0) {
        return {
          status: 'UNCOVERED',
          details: {
            reason: '检测到已有用户 notepad.exe 进程，遵守“不操作已有用户窗口”边界：不启动/不触碰用户 Notepad 会话。',
            baselineNotepadProcessCount: baselineProcs.notepad.length,
          },
        };
      }
      const baselineCat = await fetchWindowsRaw();
      const baselineHandles = new Set(baselineCat.windows.map((w) => String(w.handle)));
      const baselineNotepadWindows = baselineCat.windows.filter((w) => String(w.processName ?? '').toLowerCase() === 'notepad');
      if (baselineNotepadWindows.length > 0) {
        return {
          status: 'UNCOVERED',
          details: {
            reason: '检测到已有用户 Notepad 窗口，遵守“不操作已有用户窗口”边界：不启动/不触碰用户 Notepad 会话。',
            baselineNotepadWindowCount: baselineNotepadWindows.length,
          },
        };
      }
      const notepadExe = existsSync(systemExe('notepad.exe')) ? systemExe('notepad.exe') : 'notepad.exe';
      const launch = launchOwnApp({ appName: 'notepad', exe: notepadExe, args: [notepadFile], cwd: syntheticDir });
      notepadEntry = {
        app: 'notepad',
        launched: !launch.spawnError,
        spawnError: launch.spawnError,
        spawnedChildPid: launch.childPid,
        baselineProcessPids: baselineProcs.notepad,
        handle: null, hwnd: null, windowPid: null, windowProcessName: null,
        rawTitle: null,
        syntheticMarker: SYNTHETIC_NOTE_STEM,
        syntheticMarkerLower: SYNTHETIC_NOTE_STEM.toLowerCase(),
        baselineHandles,
      };
      ownApps.notepad = notepadEntry;
      const poll = await pollForNewOwnWindow({
        appName: 'notepad',
        baselineHandles,
        predicate: (w) => String(w.title ?? '').toLowerCase().includes(SYNTHETIC_NOTE_STEM.toLowerCase()) ||
          (String(w.processName ?? '').toLowerCase() === 'notepad' && String(w.title ?? '').length > 0),
        timeoutMs: 15_000,
      });
      if (!poll.found) {
        return {
          status: 'UNCOVERED',
          details: {
            reason: '启动系统 notepad.exe 后未在 /windows/list 观察到自有新窗口（可能受系统会话/UWP/权限限制），不操作任何非自有窗口。',
            launched: notepadEntry.launched,
            spawnError: launch.spawnError,
            spawnedChildDigest: digestPid(launch.childPid),
            freshWindowCount: poll.freshCount,
          },
        };
      }
      const w = poll.found;
      const windowPid = Number(w.processId);
      if (baselineProcs.notepad.includes(windowPid)) {
        return {
          status: 'UNCOVERED',
          details: {
            reason: '新窗口 PID 与基线 notepad 进程重合，判定为既有用户会话，不操作该窗口。',
            freshWindowCount: poll.freshCount,
          },
        };
      }
      notepadEntry.handle = String(w.handle);
      notepadEntry.hwnd = Number(w.handle);
      notepadEntry.windowPid = windowPid;
      notepadEntry.windowProcessName = w.processName ?? 'Notepad';
      notepadEntry.rawTitle = w.title;
      addSensitive(w.handle); addSensitive(windowPid); addSensitiveTitle(w.title, SYNTHETIC_NOTE_STEM.toLowerCase());
      rawIdentifierList.push(String(w.handle), String(windowPid));
      // 等待窗口标题补充合成文件名（部分 Win11 Notepad 首帧标题可能延迟更新）
      if (!String(notepadEntry.rawTitle ?? '').toLowerCase().includes(SYNTHETIC_NOTE_STEM.toLowerCase())) {
        const titleDeadline = Date.now() + 3000;
        while (Date.now() < titleDeadline) {
          const cat = await fetchWindowsRaw();
          const freshOwn = cat.windows.find((x) => String(x.handle) === String(notepadEntry.handle));
          if (freshOwn && String(freshOwn.title ?? '').toLowerCase().includes(SYNTHETIC_NOTE_STEM.toLowerCase())) {
            notepadEntry.rawTitle = freshOwn.title;
            addSensitiveTitle(freshOwn.title, SYNTHETIC_NOTE_STEM.toLowerCase());
            break;
          }
          await sleep(220);
        }
      }
      await sleep(420);
      const chosen = await arrangeAndObserveApp(notepadEntry);
      const obs = chosen.obs;
      const s = obs?.summary ?? null;
      if (s && s.elements.nonRootWindowHandleCount > 0 &&
          !findings.some((f) => f.id === 'winui-uia-elements-non-root-window-handle')) {
        findings.push({
          id: 'winui-uia-elements-non-root-window-handle',
          severity: 'needs-review',
          message: `真实应用观测：${notepadEntry.app}（Windows 11 WinUI Notepad）UIA 元素中 ${s.elements.nonRootWindowHandleCount}/${s.elements.rootWindowHandleCount + s.elements.nonRootWindowHandleCount} 个元素的 NativeWindowHandle 不是所查询顶级窗口句柄（如 Pane/Document 暴露子 HWND）；产品 WindowUiaObservationProvider 元素目标沿用 element.windowHandle，而 approach 到达前只读 reobserver 要求 providerIdentity.windowHandle 命中 /windows/list 顶层窗口且与命中元素 windowHandle 一致，若选中这类元素会以 window-unavailable/target-mismatch 停止。本脚本仅选择顶级句柄一致的语义元素或窗口级目标验证主链路，并在 provider 查询中显式过滤非顶级句柄元素；未修改产品代码。`,
        });
      }
      const placementOk = Boolean(notepadEntry.placement && notepadEntry.placement.attempts.some((a) => a.targetMode));
      if (!s) {
        return {
          status: 'UNCOVERED',
          details: {
            reason: '自有 Notepad 窗口已定位但观察/放置未取得有效采样。',
            window: summarizeObservedWindowRaw(w),
            placement: notepadEntry.placement,
          },
        };
      }
      const uiaOk = s.route.uiaOk === true;
      const elementCount = s.route.elementCount ?? 0;
      const customDrawn = s.route.customDrawn === true;
      const baseWindowOk = s.window.listed === true && s.window.spatialRectValid === true &&
        s.window.processIdMatchesOwnWindow === true && placementOk;
      let status = 'PASS';
      let reason = null;
      if (!baseWindowOk) {
        status = 'FAIL';
        reason = 'own-window-not-observed-correctly';
      } else if (!uiaOk) {
        status = 'UNCOVERED';
        reason = `uia-list-unavailable:${s.route.uiaErrorCode ?? s.route.error ?? 'unknown'}`;
      } else if (elementCount === 0 || customDrawn) {
        status = 'UNCOVERED';
        reason = customDrawn ? 'uia-custom-drawn' : 'uia-empty-tree';
      }
      return {
        status,
        details: {
          reason,
          app: 'notepad',
          launched: notepadEntry.launched,
          spawnError: launch.spawnError,
          spawnedChildDigest: digestPid(notepadEntry.spawnedChildPid),
          window: summarizeObservedWindowRaw(w),
          placement: notepadEntry.placement,
          observation: s,
          targetSelection: notepadEntry.target ? {
            mode: notepadEntry.target.mode ?? null,
            reason: notepadEntry.target.reason ?? null,
            controlType: notepadEntry.target.controlType ?? null,
            dipRect: notepadEntry.target.dipRect ?? null,
            predictedStatus: notepadEntry.target.predicted?.status ?? null,
          } : null,
          checks: {
            windowListed: s.window.listed === true,
            windowProcessMatchesOwnWindow: s.window.processIdMatchesOwnWindow === true,
            windowTitleContainsSyntheticMarker: s.window.titleMatchesSyntheticMarker === true,
            windowSpatialRectValid: s.window.spatialRectValid === true,
            windowSpatialScaleMatchesDisplay: s.window.spatialScaleMatchesDisplay === true,
            placementFoundTarget: placementOk,
            uiaOk,
            elementCount,
            customDrawn,
          },
          boundaryNote: status === 'PASS'
            ? '真实只读 /windows/list + /uia/list 观察自有临时 Notepad 窗口成功；元素名称/标题/自动化ID/runtimeId 仅保存摘要。'
            : 'Windows 11 Notepad（WinUI/UWP）若 UIA 空树/自绘或权限不足，按真实结果记 UNCOVERED，不伪造元素。',
        },
      };
    });

    let notepadProvider = null;
    await step('real-app-notepad-provider', async () => {
      if (!notepadEntry || !notepadEntry.handle || !notepadEntry.observation) {
        return {
          status: 'UNCOVERED',
          details: { reason: '未取得自有 Notepad 窗口有效观察，无法用产品 provider 查询唯一目标。' },
        };
      }
      const obs = await observeAppWindow(notepadEntry, 'notepad-provider-observe');
      const provider = await runProviderObservation(notepadEntry, obs, 'real-app-notepad');
      notepadProvider = provider;
      notepadEntry.provider = provider;
      const chosen = provider.chosen;
      if (!chosen) {
        const last = provider.attempts[provider.attempts.length - 1];
        const reason = last?.result?.reason ?? last?.result?.error ?? provider.error ?? 'no-unique-target';
        const status = ['empty', 'custom-drawn', 'offscreen', 'virtualized', 'result-truncated', 'uia_permission_denied', 'uia_unavailable'].includes(reason)
          ? 'UNCOVERED' : 'FAIL';
        return {
          status,
          details: {
            reason: `provider 未能返回唯一目标：${reason}`,
            provider,
            observation: obs.summary,
          },
        };
      }
      const target = chosen.result.target;
      const checks = {
        providerUnique: true,
        actionableFalse: target.actionable === false,
        providerKindMatches: target.kind === chosen.query.expectedProviderKind,
        providerTargetDisplayMatches: target.targetRect?.displayId === primaryDisplay.displayId &&
          target.targetRect?.space === 'physicalGlobal',
        providerIdentityProcessMatchesOwnWindow: target.providerIdentity?.processIdMatchesOwnWindow === true,
        chosenMode: chosen.mode,
      };
      const pass = checks.providerUnique && checks.actionableFalse && checks.providerKindMatches &&
        checks.providerTargetDisplayMatches && checks.providerIdentityProcessMatchesOwnWindow;
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          provider,
          observation: obs.summary,
          checks,
          note: '产品 WindowUiaObservationProvider 只读观察真实 Notepad：元素唯一查询优先；若无唯一元素则窗口级观察兜底。产品 provider 恒 actionable=false，本步骤不伪造可执行升级。',
        },
      };
    });

    // ── 2) 临时 Explorer（自有新窗口；绝不 kill 用户 explorer.exe） ──
    let explorerEntry = null;
    await step('real-app-explorer-observation', async () => {
      const baselineProcs = snapshotProcesses();
      if (!baselineProcs.ok) throw new Error(`进程快照失败：${baselineProcs.error ?? 'unknown'}`);
      for (const pid of baselineProcs.explorer) { addSensitive(pid); rawIdentifierList.push(String(pid)); }
      for (const pid of baselineProcs.notepad) { addSensitive(pid); rawIdentifierList.push(String(pid)); }
      const baselineCat = await fetchWindowsRaw();
      const baselineHandles = new Set(baselineCat.windows.map((w) => String(w.handle)));
      const baselineExplorerWindows = baselineCat.windows.filter((w) => String(w.processName ?? '').toLowerCase() === 'explorer');
      for (const bw of baselineExplorerWindows) {
        addSensitive(bw.handle);
        rawIdentifierList.push(String(bw.handle));
        if (typeof bw.title === 'string' && bw.title.length >= 4) addSensitive(bw.title);
      }
      const explorerExe = existsSync(systemExe('explorer.exe')) ? systemExe('explorer.exe') : 'explorer.exe';
      // /n 强制打开新窗口；目标目录为隔离数据根下的合成临时目录
      const launch = launchOwnApp({ appName: 'explorer', exe: explorerExe, args: [`/n,${explorerDir}`], cwd: syntheticDir });
      explorerEntry = {
        app: 'explorer',
        launched: !launch.spawnError,
        spawnError: launch.spawnError,
        spawnedChildPid: launch.childPid,
        baselineProcessPids: baselineProcs.explorer,
        baselineExplorerWindows,
        handle: null, hwnd: null, windowPid: null, windowProcessName: null,
        rawTitle: null,
        syntheticMarker: SYNTHETIC_EXPLORER_DIR_NAME,
        syntheticMarkerLower: SYNTHETIC_EXPLORER_DIR_NAME.toLowerCase(),
      };
      ownApps.explorer = explorerEntry;
      const poll = await pollForNewOwnWindow({
        appName: 'explorer',
        baselineHandles,
        predicate: (w) => String(w.processName ?? '').toLowerCase() === 'explorer' &&
          typeof w.title === 'string' && w.title.toLowerCase().includes(SYNTHETIC_EXPLORER_DIR_NAME.toLowerCase()),
        timeoutMs: 15_000,
      });
      if (!poll.found) {
        // 检查是否把用户已有 Explorer 窗口改成了合成目录（不应发生，也不关闭该窗口）
        const reused = poll.catalog?.windows?.find((w) =>
          String(w.processName ?? '').toLowerCase() === 'explorer' &&
          baselineHandles.has(String(w.handle)) &&
          typeof w.title === 'string' && w.title.toLowerCase().includes(SYNTHETIC_EXPLORER_DIR_NAME.toLowerCase()));
        ownApps.explorer = explorerEntry;
        return {
          status: 'UNCOVERED',
          details: {
            reason: reused
              ? 'explorer.exe /n 未产生新窗口，却观察到已有非自有 Explorer 窗口标题变为合成目录；判定为系统复用了既有窗口，未关闭/未操作该窗口。'
              : '启动 explorer.exe /n,<合成临时目录> 后未在 /windows/list 观察到自有新 Explorer 窗口（可能受系统/沙箱限制），不操作任何非自有窗口。',
            launched: explorerEntry.launched,
            spawnError: launch.spawnError,
            spawnedChildDigest: digestPid(launch.childPid),
            reusedExistingExplorerWindowDetected: Boolean(reused),
            freshWindowCount: poll.freshCount,
            baselineExplorerWindowCount: baselineExplorerWindows.length,
          },
        };
      }
      const w = poll.found;
      explorerEntry.handle = String(w.handle);
      explorerEntry.hwnd = Number(w.handle);
      explorerEntry.windowPid = Number(w.processId);
      explorerEntry.windowProcessName = w.processName ?? 'explorer';
      explorerEntry.rawTitle = w.title;
      addSensitive(w.handle); addSensitive(w.processId);
      addSensitiveTitle(w.title, SYNTHETIC_EXPLORER_DIR_NAME.toLowerCase());
      rawIdentifierList.push(String(w.handle), String(w.processId));
      // 等待窗口标题补充合成目录名（Explorer 新窗口首帧标题可能先是“正在处理…”等本地化文本）
      if (!String(explorerEntry.rawTitle ?? '').toLowerCase().includes(SYNTHETIC_EXPLORER_DIR_NAME.toLowerCase())) {
        const titleDeadline = Date.now() + 3000;
        while (Date.now() < titleDeadline) {
          const cat = await fetchWindowsRaw();
          const freshOwn = cat.windows.find((x) => String(x.handle) === String(explorerEntry.handle));
          if (freshOwn && String(freshOwn.title ?? '').toLowerCase().includes(SYNTHETIC_EXPLORER_DIR_NAME.toLowerCase())) {
            explorerEntry.rawTitle = freshOwn.title;
            addSensitiveTitle(freshOwn.title, SYNTHETIC_EXPLORER_DIR_NAME.toLowerCase());
            break;
          }
          await sleep(220);
        }
      }
      await sleep(450);
      const chosen = await arrangeAndObserveApp(explorerEntry);
      const obs = chosen.obs;
      const s = obs?.summary ?? null;
      if (s && s.elements.nonRootWindowHandleCount > 0 &&
          !findings.some((f) => f.id === 'uia-elements-non-root-window-handle-explorer')) {
        findings.push({
          id: 'uia-elements-non-root-window-handle-explorer',
          severity: 'info',
          message: `真实应用观测：Explorer 自有窗口 UIA 元素中 ${s.elements.nonRootWindowHandleCount}/${s.elements.rootWindowHandleCount + s.elements.nonRootWindowHandleCount} 个元素的 NativeWindowHandle 非所查询顶级窗口句柄；本脚本只对顶级句柄一致的语义元素做 provider/approach 身份，其余按摘要记录。`,
        });
      }
      const placementOk = Boolean(explorerEntry.placement && explorerEntry.placement.attempts.some((a) => a.targetMode));
      if (!s) {
        return {
          status: 'UNCOVERED',
          details: {
            reason: '自有 Explorer 窗口已定位但观察/放置未取得有效采样。',
            window: summarizeObservedWindowRaw(w),
            placement: explorerEntry.placement,
          },
        };
      }
      const uiaOk = s.route.uiaOk === true;
      const elementCount = s.route.elementCount ?? 0;
      const customDrawn = s.route.customDrawn === true;
      const baseWindowOk = s.window.listed === true && s.window.spatialRectValid === true &&
        s.window.processIdMatchesOwnWindow === true && placementOk;
      let status = 'PASS';
      let reason = null;
      if (!baseWindowOk) {
        status = 'FAIL';
        reason = 'own-window-not-observed-correctly';
      } else if (!uiaOk) {
        status = 'UNCOVERED';
        reason = `uia-list-unavailable:${s.route.uiaErrorCode ?? s.route.error ?? 'unknown'}`;
      } else if (elementCount === 0 || customDrawn) {
        status = 'UNCOVERED';
        reason = customDrawn ? 'uia-custom-drawn' : 'uia-empty-tree';
      }
      const explorerOwnWindow = String(w.processName ?? '').toLowerCase() === 'explorer' &&
        !baselineHandles.has(String(w.handle));
      return {
        status,
        details: {
          reason,
          app: 'explorer',
          launched: explorerEntry.launched,
          spawnError: launch.spawnError,
          spawnedChildDigest: digestPid(explorerEntry.spawnedChildPid),
          window: summarizeObservedWindowRaw(w),
          ownWindowIsNewHandleNotInBaseline: explorerOwnWindow,
          windowProcessIsExistingExplorerProcess: baselineProcs.explorer.includes(Number(w.processId)),
          baselineExplorerProcessCount: baselineProcs.explorer.length,
          baselineExplorerWindowCount: baselineExplorerWindows.length,
          placement: explorerEntry.placement,
          observation: s,
          targetSelection: explorerEntry.target ? {
            mode: explorerEntry.target.mode ?? null,
            reason: explorerEntry.target.reason ?? null,
            controlType: explorerEntry.target.controlType ?? null,
            dipRect: explorerEntry.target.dipRect ?? null,
            predictedStatus: explorerEntry.target.predicted?.status ?? null,
          } : null,
          checks: {
            windowListed: s.window.listed === true,
            windowProcessMatchesOwnWindow: s.window.processIdMatchesOwnWindow === true,
            windowTitleContainsSyntheticMarker: s.window.titleMatchesSyntheticMarker === true,
            windowSpatialRectValid: s.window.spatialRectValid === true,
            windowSpatialScaleMatchesDisplay: s.window.spatialScaleMatchesDisplay === true,
            ownWindowIsNewHandleNotInBaseline: explorerOwnWindow,
            placementFoundTarget: placementOk,
            uiaOk,
            elementCount,
            customDrawn,
          },
          boundaryNote: status === 'PASS'
            ? '真实只读 /windows/list + /uia/list 观察自有临时 Explorer 新窗口成功；元素名称/标题/自动化ID/runtimeId 仅保存摘要；未 kill 用户 explorer.exe。'
            : 'Explorer 若受系统/沙箱限制返回空树/自定义 UI/权限错误，按真实结果记 UNCOVERED 并写明原因，不伪造元素。',
        },
      };
    });

    let explorerProvider = null;
    await step('real-app-explorer-provider', async () => {
      if (!explorerEntry || !explorerEntry.handle || !explorerEntry.observation) {
        return {
          status: 'UNCOVERED',
          details: { reason: '未取得自有 Explorer 窗口有效观察，无法用产品 provider 查询唯一目标。' },
        };
      }
      const obs = await observeAppWindow(explorerEntry, 'explorer-provider-observe');
      const provider = await runProviderObservation(explorerEntry, obs, 'real-app-explorer');
      explorerProvider = provider;
      explorerEntry.provider = provider;
      const chosen = provider.chosen;
      if (!chosen) {
        const last = provider.attempts[provider.attempts.length - 1];
        const reason = last?.result?.reason ?? last?.result?.error ?? provider.error ?? 'no-unique-target';
        const status = ['empty', 'custom-drawn', 'offscreen', 'virtualized', 'result-truncated', 'ambiguous-name', 'uia_permission_denied', 'uia_unavailable'].includes(reason)
          ? 'UNCOVERED' : 'FAIL';
        return {
          status,
          details: {
            reason: `provider 未能返回唯一目标：${reason}`,
            provider,
            observation: obs.summary,
          },
        };
      }
      const target = chosen.result.target;
      const checks = {
        providerUnique: true,
        actionableFalse: target.actionable === false,
        providerKindMatches: target.kind === chosen.query.expectedProviderKind,
        providerTargetDisplayMatches: target.targetRect?.displayId === primaryDisplay.displayId &&
          target.targetRect?.space === 'physicalGlobal',
        providerIdentityProcessMatchesOwnWindow: target.providerIdentity?.processIdMatchesOwnWindow === true,
        chosenMode: chosen.mode,
      };
      const pass = checks.providerUnique && checks.actionableFalse && checks.providerKindMatches &&
        checks.providerTargetDisplayMatches && checks.providerIdentityProcessMatchesOwnWindow;
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          provider,
          observation: obs.summary,
          checks,
          note: '产品 WindowUiaObservationProvider 只读观察真实 Explorer 自有窗口：元素唯一查询优先（含命名候选摘要）；无唯一元素/树截断时窗口级观察兜底。产品 provider 恒 actionable=false。',
        },
      };
    });

    // ── 3) 真实目标上的 approach/指示链路 ─────────────────────────────
    await step('real-app-approach-indication', async () => {
      const candidates = [];
      if (notepadEntry?.handle && notepadEntry.target?.mode) candidates.push(notepadEntry);
      if (explorerEntry?.handle && explorerEntry.target?.mode) candidates.push(explorerEntry);
      if (candidates.length === 0) {
        return {
          status: 'UNCOVERED',
          details: {
            reason: '本轮未能定位可观察的自有 Notepad/Explorer 窗口目标（元素或窗口级），真实应用目标 approach/指示链路未覆盖。',
            notepad: notepadEntry ? { windowFound: Boolean(notepadEntry.handle), targetMode: notepadEntry.target?.mode ?? null } : null,
            explorer: explorerEntry ? { windowFound: Boolean(explorerEntry.handle), targetMode: explorerEntry.target?.mode ?? null } : null,
          },
        };
      }
      // 优先 Notepad（按任务描述至少一个真实应用目标）；若不可用则回退 Explorer
      let chosenEntry = candidates[0];
      let flow = null;
      for (const entry of candidates) {
        chosenEntry = entry;
        flow = await runRealAppApproachFlow({ entry, targetId: `v79-t7-real-apps-${entry.app}-target` });
        if (flow.ok) break;
        if (flow.reason === 'no-visible-targetable-element-or-window' || flow.reason === 'predicted-unreachable' ||
            flow.reason === 'no-target') {
          continue;
        }
        break;
      }
      const postClear = await clearApproach(`post-${chosenEntry.app}`);
      if (!flow) {
        return {
          status: 'UNCOVERED',
          details: { reason: '没有可执行的真实应用目标。', postClear },
        };
      }
      if (!flow.ok) {
        const uncovered = ['no-target', 'no-visible-targetable-element-or-window', 'predicted-unreachable', 'center-covered'].includes(flow.reason);
        return {
          status: uncovered ? 'UNCOVERED' : 'FAIL',
          details: { reason: flow.reason ?? 'approach-flow-failed', postClear, ...flow.details },
        };
      }
      return {
        status: 'PASS',
        details: {
          app: chosenEntry.app,
          postClear,
          ...flow.details,
          note: 'harness 用真实只读 /windows/list+/uia/list 观察自有临时 Notepad/Explorer 窗口，并按 DisplayGeometry 规范化 dipGlobal + 显式 verified/actionable=true 供 /pet/command approach；产品 provider 原始结果另见 providerObservation（恒 actionable=false）。未向目标应用发送任何点击/键盘输入。',
        },
      };
    });

    // ── 前台/焦点不拦截汇总 ──
    await step('indicator-non-interception-foreground-focus', async () => {
      const qualified = foregroundRecords.filter((r) => r.targetForegroundBefore === true);
      if (qualified.length === 0) {
        return {
          status: 'UNCOVERED',
          details: {
            reason: '未能把自有临时 Notepad/Explorer 窗口安排为前台（前台锁/外部窗口抢占），无法评估到达后前台保持。',
            records: foregroundRecords.map(foregroundSnapshotSummary),
          },
        };
      }
      const external = qualified.filter((r) => r.externalForegroundInterference === true);
      const productScoped = qualified.filter((r) => r.externalForegroundInterference !== true);
      if (productScoped.length === 0) {
        return {
          status: 'UNCOVERED',
          details: {
            reason: '全部合格场景在到达后前台被外部窗口接管，无法评估产品自身是否保持前台（已如实记录外部窗口摘要）。',
            externalForegroundInterruptions: external.map(foregroundSnapshotSummary),
            records: foregroundRecords.map(foregroundSnapshotSummary),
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
          externalInterruptions: external.map(foregroundSnapshotSummary),
          records: foregroundRecords.map(foregroundSnapshotSummary),
          note: 'harness 通过 Win32 仅将自己启动的自有临时 Notepad/Explorer 窗口安排为前台；不调用 /windows/focus 或任何键盘/鼠标写路由；未向目标应用发送输入。若到达后前台被非自有窗口/非本隔离 Electron 的外部窗口接管（externalForegroundInterference=true），按 /windows/list 摘要如实标注并排除出 fgUnchangedAll。',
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
          providerProbeCalls: providerCallsLog.map((p) => ({
            phase: p.phase,
            chosenMode: p.chosenMode ?? null,
            chosenKind: p.chosenKind ?? null,
            chosenActionable: p.chosenActionable ?? null,
            attempts: (p.attempts ?? []).map((a) => ({ id: a.id, mode: a.mode, status: a.result?.status ?? null, reason: a.result?.reason ?? null })),
          })),
          harnessOwnOsCalls: {
            appLaunch: 'spawn notepad.exe with synthetic temp text file; spawn explorer.exe /n,<synthetic temp folder> (not /app/launch)',
            windowArrangement: 'Win32 SetWindowPos/ShowWindow on own launched Notepad/Explorer window only',
            foreground: 'Win32 SetForegroundWindow/BringWindowToTop/AttachThreadInput on own launched window only',
            close: 'Win32 PostMessage WM_CLOSE on own window only; Explorer process never killed; own Notepad process killed only on WM_CLOSE timeout after verifying non-baseline',
            petPlacement: 'task7MainPatch setupBounds harness only (setupCount excluded from product writes)',
          },
          note: '仅调用只读 /displays/list、/windows/list、/uia/list 与 /pet/status、/pet/command 白名单；未调用 /windows/focus、/input/*、/app/launch、/browser*、/screen/snapshot。provider tsx 只读复核仅使用只读 windowList/uiaList。',
        },
      };
    });
  } catch (error) {
    fatalError = sanitizeError(error);
    findings.push({ id: 'matrix-run-blocked', severity: 'blocker', message: fatalError });
    console.error(`[v79-t7-real-apps] blocked: ${fatalError}`);
  } finally {
    // 1) 清掉可能残留的 approach 会话（只走 pet 白名单）
    try { await clearApproach('finally-clear'); } catch { /* ignore */ }
    // 2) 关闭自有 Notepad/Explorer 窗口与自有进程（绝不 kill 用户 explorer.exe）
    let ownCleanup = null;
    try {
      ownCleanup = await cleanupOwnApps();
    } catch (error) {
      ownCleanup = { error: sanitizeError(error) };
      findings.push({ id: 'cleanup-own-apps-error', severity: 'error', message: ownCleanup.error });
    }
    // 3) 关闭隔离 Electron/Next 并确认端口 free
    let runtimeCleanup = null;
    try {
      runtimeCleanup = await cleanupRuntime({
        electron: resourceState?.electron,
        next: resourceState?.next,
        fixtureServer: null,
        ports,
        electronPid: resourceState?.electron?.pid ?? null,
      });
    } catch (error) {
      runtimeCleanup = { error: sanitizeError(error) };
      findings.push({ id: 'cleanup-runtime-error', severity: 'error', message: runtimeCleanup.error });
    }
    resourceState = null;
    // 4) 清理隔离临时数据根（合成文件、复制 Electron、用户数据、日志）
    let tempDataRootRemoved = false;
    for (let attempt = 0; attempt < 2 && !tempDataRootRemoved; attempt += 1) {
      try {
        if (existsSync(rawDir)) rmSync(rawDir, { recursive: true, force: true });
        tempDataRootRemoved = !existsSync(rawDir);
      } catch { tempDataRootRemoved = !existsSync(rawDir); }
      if (!tempDataRootRemoved) await sleep(600);
    }
    if (ownCleanup && typeof ownCleanup === 'object' && !ownCleanup.error) {
      ownCleanup.tempDataRootRemoved = tempDataRootRemoved;
    }
    cleanupSummary = {
      ownApps: ownCleanup,
      runtime: runtimeCleanup,
      tempDataRootRemoved,
    };
  }

  // ── 清理/脱敏校验（无论成功或失败都写 evidence） ──
  const ownAppsCleanup = cleanupSummary?.ownApps ?? null;
  const runtimeCleanup = cleanupSummary?.runtime ?? { error: 'cleanup-not-run' };
  const tempDataRootRemoved = cleanupSummary?.tempDataRootRemoved === true;
  const notepadCleanup = ownAppsCleanup?.notepad ?? null;
  const explorerCleanup = ownAppsCleanup?.explorer ?? null;
  const nonOwnedPreserved = ownAppsCleanup?.nonOwnedPreserved ?? null;
  const ownNotepadClean = !ownApps.notepad
    ? true
    : Boolean(
      notepadCleanup &&
      notepadCleanup.ownProcessAliveAfter === false &&
      (ownApps.notepad.hwnd ? notepadCleanup.windowGoneAfter === true : true)
    );
  const ownExplorerWindowClean = !ownApps.explorer || !ownApps.explorer.hwnd
    ? true
    : Boolean(explorerCleanup && explorerCleanup.closedByMessage === true && explorerCleanup.windowGoneAfter === true &&
        explorerCleanup.explorerProcessKilled === false && explorerCleanup.neverKilledExplorerProcess === true);
  if (explorerCleanup?.spawnedChildWasNewProcess === true && explorerCleanup?.spawnedChildAliveAfterWait === true &&
      !findings.some((f) => f.id === 'explorer-own-child-process-lingered')) {
    findings.push({
      id: 'explorer-own-child-process-lingered',
      severity: 'info',
      message: '自有 Explorer 窗口已通过 PostMessage WM_CLOSE 关闭；explorer.exe /n 派生的新 explorer 子进程在关闭等待窗口后仍在运行（共享 shell 进程，遵守边界未 kill，继续观察其自然退出）。',
    });
  }
  const nonOwnedOk = !nonOwnedPreserved || (
    nonOwnedPreserved.baselineExplorerProcessesAliveAll === true &&
    nonOwnedPreserved.baselineNotepadProcessesAliveAll === true &&
    nonOwnedPreserved.baselineNonOwnedWindowsPreservedAll === true
  );
  const cleanupOk = Boolean(
    ownNotepadClean && ownExplorerWindowClean && nonOwnedOk &&
    runtimeCleanup?.allPortsFree === true && runtimeCleanup?.electronProcessAlive !== true && tempDataRootRemoved
  );

  const evidence = {
    schema: '7.9-task7-real-apps-evidence-v1',
    task: 'v7.9 Task 7 real-apps matrix: temporary Notepad / temporary Explorer own window / real-target approach+indication / cleanup+redaction',
    capturedAt: new Date().toISOString(),
    startedAt,
    script: 'scripts/avatar/v79-task7-real-apps-matrix.mjs',
    fixtureScript: null,
    harnessApps: ['system notepad.exe (synthetic temp file)', 'system explorer.exe /n,<synthetic temp dir> (own new window only)'],
    runCommand: 'node scripts/avatar/v79-task7-real-apps-matrix.mjs',
    passed: false,
    status: 'pending',
    summary: { total: 0, passed: 0, failed: 0, uncovered: 0, blocked: 0 },
    matrix: checks,
    environment: environment ?? { os: os.platform(), node: process.version, geometryVersion, dataRootLabel: `${DEFAULT_RAW_DIR}/data` },
    ports: { nextDev: DEV_PORT, electronDebug: DEBUG_PORT },
    isolation: {
      dataRootLabel: `${DEFAULT_RAW_DIR}/data`,
      userDataLabel: `${DEFAULT_RAW_DIR}/user-data`,
      syntheticRootLabel: `${DEFAULT_RAW_DIR}/synthetic`,
      rawDirLabel,
      tempElectronCopyDirLabel: `${DEFAULT_RAW_DIR}/electron-dist`,
      hostsOrEnvModified: false,
      aclOrDepsModified: false,
      petEndpointTokenRedacted: true,
      launchMode: 'direct (no WBFM_SANDBOX_HOST; isolated cwd rawDir)',
    },
    harnessNormalization: {
      note: '真实应用 observation provider 只读恒 actionable=false；移动/指示场景中，真实 /uia/list 元素或 /windows/list 窗口 physicalGlobal 矩形按同一 DisplayGeometry 转 dipGlobal，并由 harness 显式设 verificationState=verified、actionable=true（已在各目标步骤如实标注），产品 provider 原始结果另见 providerObservation。',
    },
    taskReferences: {
      existingTask7Evidence: 'docs/plan/v7.9/evidence/task7-ac5-matrix-20261218.json',
      existingTask7TargetTypesEvidence: 'docs/plan/v7.9/evidence/task7-ac5-target-types-20261218.json',
      existingTask7ApproachEvidence: 'docs/plan/v7.9/evidence/task7-approach-indicator-20261218.json',
      tasksDoc: 'docs/plan/v7.9/tasks.md Task 7 与 AC-5',
    },
    observations: {
      flows: flowsSummary,
      providerCalls: providerCallsLog,
      routeCalls: routeLog,
      foregroundRecords: foregroundRecords.map(foregroundSnapshotSummary),
    },
    cleanup: {
      ownApps: ownAppsCleanup,
      runtime: runtimeCleanup,
      tempDataRootRemoved,
      nonOwnedPreserved,
    },
    failures: [],
    uncovered: [],
    blockers: [],
    findings,
    notes,
  };

  if (fatalError) {
    evidence.blockers.push({ stage: 'matrix-run', message: fatalError });
  }
  notes.push(
    '仅通过隔离 Electron 控制通道调用只读 /displays/list、/windows/list、/uia/list；桌宠命令只调用 /pet/status 与 /pet/command（真实 pet Bearer）；未调用 /windows/focus、/input/*、/app/launch、/browser*、/screen/snapshot。',
    '真实应用边界（用户已批准）：harness 仅临时启动系统 notepad.exe（打开隔离数据根下合成临时文本文件）与 explorer.exe /n,<隔离数据根下合成临时目录>；不点击/不输入/不读取用户文件/不操作用户已有窗口。',
    'Explorer 为共享 shell 进程：自有窗口通过比较启动前后 /windows/list 句柄集合定位（新 HWND 且标题包含合成目录名），关闭仅对该自有 HWND PostMessage WM_CLOSE；绝不 kill 用户 explorer.exe；若 explorer.exe /n 派生新的自有 explorer 子进程，仅等待并观察其在窗口关闭后自然退出（不作为基线进程、不 kill）；关闭后核对启动前基线 explorer 进程与既有窗口保留。',
    'Notepad 为 harness 启动的自有进程：仅在启动前无既有 notepad 进程时启动；关闭先 PostMessage WM_CLOSE，仅当仍有自有非基线 notepad 进程时才按 PID 结束该自有进程。',
    '真实 /windows/list + /uia/list 观察记录的窗口标题、UIA 元素 name/automationId/runtimeId 均只保存摘要（sha256 前缀/布尔标记），证据不落原始窗口标题、UIA 原文名称、原始 HWND/PID 或本地用户路径。',
    '产品 WindowUiaObservationProvider 只读复核：优先唯一 UIA 元素查询（Edit/Document/Text/Button/ListItem 等实际存在元素），若无唯一元素/树截断则窗口级观察兜底；产品 provider 只读观察恒 actionable=false，与 harness 为移动场景显式升级的 verified/actionable=true 区分记录。',
    '真实目标 approach/指示：使用真实 /pet/command approach，核对到达偏差 ≤4 DIP、指示 DOM/渲染事件、前台与焦点不拦截、工作区/DPI 比例、不覆盖目标中心、写窗全部经仲裁者、到点后 0 写、写路由 0。',
    'Windows 11 Notepad（WinUI/UWP）或 Explorer 若因系统/权限/沙箱限制出现 UIA 空树/自绘/权限错误，按真实结果记 UNCOVERED 并写明原因，不伪造元素或 PASS。',
    `隔离运行：Next dev ${DEV_PORT} / Electron CDP ${DEBUG_PORT} / 数据根 ${DEFAULT_RAW_DIR}；运行前已更新 ignored dist（pnpm --filter @wbfm/shared build && pnpm --filter @wbfm/desktop build）；未修改产品源码/既有证据/fixture/tasks.md/README.md。`,
    '脚本失败也会写出 evidence（blocked）并在 finally 清理自有 Notepad/Explorer 窗口/自有进程、Electron/Next 与临时数据根；证据脱敏扫描 token/原始 HWND/PID/本地用户路径/原始窗口标题。',
  );

  // 脱敏扫描（在写入前对完整 evidence JSON 做检查）
  const rawJsonWithCleanup = JSON.stringify({ ...evidence, cleanup: { ...evidence.cleanup, ownApps: ownAppsCleanup } });
  const tokenAbsent = !petToken || !rawJsonWithCleanup.includes(petToken);
  const digitsPattern = (value) => value ? new RegExp(`(?<!\\d)${String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`) : null;
  const leakedRawIdentifiers = rawIdentifierList.filter((value) => {
    const p = digitsPattern(value);
    return p && p.test(rawJsonWithCleanup);
  });
  const rawIdentifierAbsent = leakedRawIdentifiers.length === 0;
  const rawSensitiveLeaks = rawSensitive.filter((value) => {
    if (/^\d+$/.test(value)) {
      const p = digitsPattern(value);
      return p && p.test(rawJsonWithCleanup);
    }
    return rawJsonWithCleanup.includes(value);
  });
  // 只报告泄露数量与摘要，不打印敏感原值
  const sensitiveLeaksRedacted = rawSensitiveLeaks.map((v) => ({ length: v.length, digest: digestText(v) }));
  const rawSensitiveAbsent = rawSensitiveLeaks.length === 0;
  const localUserPathAbsent = !(
    /[A-Za-z]:\\\\Users\\\\/i.test(rawJsonWithCleanup) || /[A-Za-z]:\\Users\\/i.test(rawJsonWithCleanup) ||
    /\/Users\/[A-Za-z0-9._-]+\//i.test(rawJsonWithCleanup)
  );
  const redactionPass = tokenAbsent && rawIdentifierAbsent && rawSensitiveAbsent && localUserPathAbsent;

  record('evidence-cleanup-and-redaction', cleanupOk && redactionPass ? 'PASS' : 'FAIL', {
    allPortsFree: runtimeCleanup?.allPortsFree ?? null,
    portStates: runtimeCleanup?.portStates ?? null,
    electronProcessAlive: runtimeCleanup?.electronProcessAlive ?? null,
    cleanupSteps: runtimeCleanup?.steps ?? null,
    ownNotepadClean,
    ownExplorerWindowClean,
    nonOwnedOk,
    tempDataRootRemoved,
    notepadCleanup,
    explorerCleanup,
    nonOwnedPreserved,
    errors: [notepadCleanup?.error, explorerCleanup?.error, runtimeCleanup?.error].filter(Boolean),
    redaction: {
      tokenAbsent,
      rawIdentifierAbsent,
      rawSensitiveAbsent,
      localUserPathAbsent,
      redactionPass,
      scannedRawIdentifierCount: rawIdentifierList.length,
      scannedRawSensitiveCount: rawSensitive.length,
      leakedRawIdentifierCount: leakedRawIdentifiers.length,
      leakedRawSensitiveCount: rawSensitiveLeaks.length,
      leakedRawSensitiveSummaries: sensitiveLeaksRedacted,
      note: '证据仅保存脱敏摘要（句柄/PID 为 sha256 摘要；标题/UIA 名称为摘要或合成标记布尔值；不含 pet token/原始 HWND/PID/本地用户路径/原始窗口标题）。',
    },
    note: '自有 Notepad 窗口+自有进程已关闭（必要时仅结束非基线自有进程）；Explorer 仅对自有新窗口 PostMessage WM_CLOSE，explorer.exe 从未被 kill；基线 explorer/notepad 进程与既有窗口保留；端口 free、Electron 已退出、隔离临时数据根已清理。',
  });

  evidence.matrix = checks;
  const failures = checks.filter((c) => c.status === 'FAIL');
  const uncovered = checks.filter((c) => c.status === 'UNCOVERED');
  const blocked = checks.filter((c) => c.status === 'BLOCKED');
  evidence.failures = failures;
  evidence.uncovered = uncovered;
  evidence.blockers = fatalError ? [...evidence.blockers] : blocked;
  evidence.notes = notes;
  evidence.summary = {
    total: checks.length,
    passed: checks.filter((c) => c.status === 'PASS').length,
    failed: failures.length,
    uncovered: uncovered.length,
    blocked: evidence.blockers.length,
  };
  evidence.passed = failures.length === 0 && !fatalError;
  evidence.status = fatalError ? 'blocked' : (failures.length > 0 ? 'failed' : ((uncovered.length || evidence.blockers.length) ? 'passed-with-uncovered' : 'passed'));

  await mkdir(path.dirname(outPath), { recursive: true });
  await writeFile(outPath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({
    outPath,
    passed: evidence.passed,
    status: evidence.status,
    summary: evidence.summary,
    failures: failures.map((f) => ({ id: f.id, error: f.error ?? null, status: f.status })),
    uncovered: uncovered.map((u) => ({ id: u.id, reason: u.details?.reason ?? null })),
    cleanup: {
      ownNotepadClean,
      ownExplorerWindowClean,
      nonOwnedOk,
      tempDataRootRemoved,
      allPortsFree: runtimeCleanup?.allPortsFree ?? null,
      electronProcessAlive: runtimeCleanup?.electronProcessAlive ?? null,
      redactionPass,
    },
  }, null, 2));
  if (!evidence.passed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[v79-t7-real-apps] fatal: ${sanitizeError(error)}`);
    process.exitCode = 1;
  });
}
