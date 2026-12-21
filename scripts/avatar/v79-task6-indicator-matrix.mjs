/**
 * v7.9 Task 6 T6-3 目标指示/确认/多义候选/生命周期回归真机矩阵。
 *
 * 隔离运行：独立 Next dev 42358 / Electron CDP 43158 / 数据根 D:/caches/temp/wbfm-v79-task6-indicator；
 * 不改 hosts/依赖/ACL/系统环境；不操作用户应用。
 *
 * 覆盖（对应 docs/plan/archive/v7/v7.9/closure-plan.md 波次 2 T6-3）：
 * 1) 候选严格契约：真实 /pet/command 拒绝非法候选（actionable=true / 额外字段 / 超过 8 个 → 422），
 *    重复 candidateId / 窗口身份不一致整组丢弃 fail-closed（不伪造、不自动补全）；
 * 2) 多义候选：真实 needs_confirmation 会话 + 2 个真实 Duplicate Action 候选，展示全部候选、不自动选一、
 *    确认按钮禁用且 CDP 真点击无效果；显式选择候选后确认可用；
 * 3) 空候选：真实 needs_confirmation 无候选 → 不确定文案 + 禁用确认 + 仅重选/取消；CDP 点击禁用确认无效；
 * 4) confirm / reselect / cancel 均通过 CDP Input.dispatchMouseEvent 真点击 pet 窗口自身页面坐标（isTrusted）：
 *    indicating 相位真实 approach 到达后 CDP 选择候选并确认（隐藏提示、保留高亮层、主进程事件不变、零写、不点目标应用）；
 *    reselect → 主进程 stopped/reselect；cancel → 主进程 stopped/user-cancelled；旧 DOM 坐标点击不复活；
 * 5) TTL 过期清理（提示/高亮消失、主进程过期停止、旧按钮坐标点击无效）、旧 generation/旧 session 选中状态不泄漏
 *    （旧 Promise/旧 generation 待决动作清理由 web 定向测试 target-indicator-hook.test.tsx 同基线回归）；
 * 6) 显式 origin 门控：工作/会议只读快照经真实 SSE 链路进入 PetStage，background 建议不误弹（idle 可见、
 *    meeting/working 隐藏、恢复 idle 重现）；user-request 显式请求在 meeting/working 下仍可见（真实 /pet/command 会话 + 合成事件）；
 * 7) zh/en i18n：经隔离 /api/settings 切换 en-US / 恢复 zh-CN 并重载 pet 页，真实 DOM 文案（标题/提示/按钮/aria/overlay label）切换正确；
 * 8) CDP 点击不抢前台/焦点、activeElement 不落入提示按钮、pet 写窗 0、目标应用未被点击；
 * 9) 只读路由 /displays/list、/windows/list、/uia/list + /pet/status、/pet/command 白名单，写/激活/输入路由 0。
 *
 * 边界：
 * - 桌面控制通道只调用只读路由，桌宠命令仅 /pet/command 白名单（真实 pet Bearer）；
 * - CDP Input.dispatchMouseEvent 注入 pet 窗口自身页面坐标真实点击（isTrusted），非 OS 硬件点击，不向目标应用发送输入；
 * - 工作/会议信号：隔离页面通过工装 route 响应真实 SSE 帧（真实 useWorkSignals 解析 + PetStage 门控）；
 *   生产无 meeting 工作信号写入入口，不伪造外部 provider 信号；待验证完成后恢复 idle 快照；
 * - background origin 门控通过隔离主进程向 pet 窗口发送合法只读 approach 事件注入（标注注入路径），
 *   user-request 同时验证真实 /pet/command 会话；
 * - 语言切换仅通过隔离 Next /api/settings 更新（不涉及桌面控制通道写路由），测试后恢复 zh-CN；
 * - 证据仅保留脱敏摘要（原始句柄/PID/token/本地路径不落盘）。
 *
 * 用法（运行前先 pnpm --filter @wbfm/shared build 与 pnpm --filter @wbfm/desktop build）：
 *   node scripts/avatar/v79-task6-indicator-matrix.mjs
 *     [--out=docs/plan/archive/v7/v7.9/evidence/task6-indicator-matrix-20261220.json]
 *     [--raw-dir=D:/caches/temp/wbfm-v79-task6-indicator]
 */
/* global globalThis, document, location, window, getComputedStyle */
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

const DEV_PORT = 42358;
const DEBUG_PORT = 43158;
const DEFAULT_RAW_DIR = 'D:/caches/temp/wbfm-v79-task6-indicator';
const DEFAULT_OUT = 'docs/plan/archive/v7/v7.9/evidence/task6-indicator-matrix-20261220.json';
const FIXTURE_SCRIPT = path.join(REPO_ROOT, 'scripts', 'avatar', 'v79-task2-uia-fixture.ps1');
const MAIN_TITLE = 'WBFM V79 Task6 Indicator Fixture';
const MODEL_ID = 'vrm:builtin:feibi';
// TTL 测点取 1200ms：早于外部只读信号监控首轮 UIA 复核（1500ms+探测耗时），
// 避免只读 /uia/list 枚举整棵桌宠 Electron UIA 树期间短暂阻塞渲染线程而干扰 TTL 清理计时。
const TTL_MS = 1200;
const EXPIRY_REASONS = new Set(['target-expired', 'expired']);
const EXTERNAL_INTERRUPT_REASONS = new Set(['user-clicked-elsewhere', 'occluded', 'scroll-gone', 'window-closed']);
const READ_ONLY_CHANNEL_ROUTES = new Set(['/displays/list', '/windows/list', '/uia/list']);
const PET_ROUTES = new Set(['/pet/status', '/pet/command']);
const FORBIDDEN_ROUTES = new Set([
  '/windows/focus', '/input/mouse-move', '/input/mouse-click', '/input/mouse-scroll',
  '/input/keyboard-type', '/input/keyboard-press', '/app/launch',
  '/browser/open', '/browser/read', '/browser/snapshot', '/browser/click', '/browser/type', '/browser/close',
  '/screen/snapshot',
]);
const ZH = {
  promptTitle: '是这个吗？',
  uncertainPromptTitle: '可能是这个，是吗？',
  ambiguousPromptTitle: '可能是指下面哪一个？',
  candidatesUnavailableTitle: '暂时无法列出候选',
  confirmLabel: '是这个',
  reselectLabel: '重选',
  cancelLabel: '取消',
  uncertainHint: '不确定，请由你点选确认',
  candidatesUnavailableHint: '未能列出候选，可重选或取消',
  overlayLabel: '目标位置',
  uncertainOverlayLabel: '可能在这附近',
  promptAriaLabel: '目标确认',
};
const EN = {
  promptTitle: 'Is it this one?',
  uncertainPromptTitle: 'Maybe this one?',
  ambiguousPromptTitle: 'Which one of these could it be?',
  candidatesUnavailableTitle: 'Candidates unavailable',
  confirmLabel: 'This one',
  reselectLabel: 'Reselect',
  cancelLabel: 'Cancel',
  uncertainHint: 'Not sure — please confirm by clicking',
  candidatesUnavailableHint: 'Could not list candidates; reselect or cancel',
  overlayLabel: 'Target location',
  uncertainOverlayLabel: 'Maybe around here',
  promptAriaLabel: 'Target confirmation',
};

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
function sameRect(a, b, tol = 0.01) {
  if (!a || !b) return false;
  return ['x', 'y', 'width', 'height'].every((k) => Math.abs(a[k] - b[k]) <= tol);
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
    origin: ev.origin ?? null,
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
    } : null,
    candidates: Array.isArray(ev.candidates) ? ev.candidates.map((c) => ({
      candidateId: c.candidateId ?? null, labelSummary: c.labelSummary ?? null, confidence: c.confidence ?? null,
      targetId: c.target?.targetId ?? null, verificationState: c.target?.verificationState ?? null,
      actionable: c.target?.actionable ?? null,
    })) : [],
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
    writesDetail: Array.isArray(statsNow.writes) ? statsNow.writes.map((w) => ({
      kind: w.kind ?? null, source: w.source ?? null, arbiter: w.arbiter === true,
      width: w.width ?? null, height: w.height ?? null,
      stackTop: Array.isArray(w.stackTop)
        ? w.stackTop.map((line) => String(line).replace(/\(.*\)/g, '(…)').slice(0, 160)) : [],
    })) : [],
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
  const findings = [];
  const notes = [];
  const rawSensitive = [];
  const foregroundRecords = [];
  const clickEventsLog = [];
  const workPushes = [];
  const settingsSwitches = [];
  const observations = {};
  const rawTiming = {};

  let fixtureMain = null;
  let mainInfo = null;
  let mainReady = null;
  let clickLogPath = null;
  let fixturePid = null;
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
  let primaryDisplay = null;
  let petInitial = null;
  let petHwndRaw = null;
  let cleanupEvidence = null;
  let electronEnvForEvidence = null;
  let finalStats = null;
  let workStateKey = 'idle';
  let syntheticSeq = 0;
  let lastArtifacts = null;

  const record = (id, status, details, error = null) => {
    const entry = { id, status, details: details ?? null, ...(error ? { error } : {}) };
    checks.push(entry);
    console.log(`[v79-t6-t3] ${id}: ${status}${error ? ` err=${error}` : ''}`);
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
  const injectApproachEvent = (event) => app.evaluate(({ BrowserWindow }, payload) => {
    const win = BrowserWindow.getAllWindows().find((w) => {
      try { return w.webContents.getURL().includes('/pet'); } catch { return false; }
    });
    if (!win) return false;
    win.webContents.send('pet:approach-event', payload);
    return true;
  }, event);

  const installPageHooks = async (page) => page.evaluate(() => {
    const portals = Array.from(document.querySelectorAll('nextjs-portal'));
    const devPortals = portals.map((p) => {
      const r = p.getBoundingClientRect();
      return { rect: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) } };
    });
    for (const p of portals) {
      try {
        p.style.setProperty('pointer-events', 'none', 'important');
        p.style.setProperty('display', 'none', 'important');
      } catch { /* ignore */ }
    }
    window.__t63HideDevPortal = () => {
      for (const p of document.querySelectorAll('nextjs-portal')) {
        try {
          p.style.setProperty('pointer-events', 'none', 'important');
          p.style.setProperty('display', 'none', 'important');
        } catch { /* ignore */ }
      }
    };
    window.__t63ClickLog = window.__t63ClickLog ?? [];
    window.__t63Events = window.__t63Events ?? [];
    window.__t63Heartbeat = window.__t63Heartbeat ?? [];
    if (!window.__t63HeartbeatTimer) {
      window.__t63HeartbeatTimer = setInterval(() => {
        window.__t63Heartbeat.push(Date.now());
        if (window.__t63Heartbeat.length > 900) window.__t63Heartbeat.splice(0, window.__t63Heartbeat.length - 900);
      }, 150);
    }
    if (!window.__t63HooksInstalled) {
      window.__t63HooksInstalled = true;
      for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click']) {
        window.addEventListener(type, (event) => {
          try {
            const t = event.target;
            const el = t && typeof t.closest === 'function' ? t.closest('[data-testid]') : null;
            window.__t63ClickLog.push({
              type: event.type, isTrusted: event.isTrusted,
              targetTestId: el ? el.getAttribute('data-testid') : null,
              clientX: Math.round(event.clientX), clientY: Math.round(event.clientY),
            });
          } catch { /* ignore */ }
        }, true);
      }
      const bridge = window.wbfm?.pet;
      if (typeof bridge?.onApproachEvent === 'function') {
        try { window.__t63Unsub?.(); } catch { /* ignore */ }
        window.__t63Unsub = bridge.onApproachEvent((e) => {
          try {
            window.__t63Events.push({
              at: Date.now(),
              generation: e?.generation ?? null,
              origin: e?.origin ?? null,
              phase: e?.snapshot?.phase ?? null,
              sessionId: e?.snapshot?.sessionId ?? null,
              epoch: e?.snapshot?.epoch ?? null,
              stopReason: e?.snapshot?.stopReason ?? null,
              targetId: e?.snapshot?.target?.targetId ?? null,
              candidateIds: Array.isArray(e?.candidates) ? e.candidates.map((c) => c?.candidateId ?? null) : [],
            });
          } catch { /* ignore */ }
        });
      }
    }
    return {
      urlPath: location.pathname,
      htmlLang: document.documentElement.lang,
      petFlag: document.documentElement.dataset.pet === '1',
      hasStageRoot: Boolean(document.querySelector('[data-presence]')),
      hasBridgeOnApproachEvent: typeof window.wbfm?.pet?.onApproachEvent === 'function',
      hasBridgeControlApproach: typeof window.wbfm?.pet?.controlApproach === 'function',
      hasBridgeGetSpatialContext: typeof window.wbfm?.pet?.getSpatialContext === 'function',
      devPortals,
      devPortalHidden: document.querySelectorAll('nextjs-portal').length === portals.length &&
        portals.every((p) => p.style.display === 'none'),
    };
  });
  const readPageEvents = () => petPage?.evaluate(() => (window.__t63Events ?? []).slice()) ?? Promise.resolve([]);
  const readPageHtmlLang = () => petPage?.evaluate(() => document.documentElement.lang) ?? Promise.resolve(null);
  const waitHtmlLang = async (expected, timeoutMs = 5000) => {
    const deadline = Date.now() + timeoutMs;
    let last = null;
    for (;;) {
      last = await readPageHtmlLang().catch(() => null);
      if (last === expected) return { ok: true, last, expected };
      if (Date.now() > deadline) return { ok: false, last, expected };
      await sleep(120);
    }
  };
  const activeElementNow = () => petPage ? petPage.evaluate(() => {
    const ae = document.activeElement;
    return ae ? (ae.getAttribute('data-testid') || ae.tagName) : 'none';
  }).catch(() => 'none') : Promise.resolve('none');

  async function inspectIndicatorDom() {
    if (!petPage) return null;
    return petPage.evaluate(() => {
      const layer = document.querySelector('[data-testid="pet-target-highlight-layer"]');
      const prompt = document.querySelector('[data-testid="pet-target-confirm-prompt"]');
      const rectOf = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          x: Math.round(r.x * 10) / 10, y: Math.round(r.y * 10) / 10,
          width: Math.round(r.width * 10) / 10, height: Math.round(r.height * 10) / 10,
        };
      };
      let layerInfo = null;
      let label = null;
      let marker = null;
      let frame = null;
      let pointerAllNone = null;
      let focusableInLayer = 0;
      if (layer) {
        const all = [layer, ...layer.querySelectorAll('*')];
        pointerAllNone = all.every((el) => getComputedStyle(el).pointerEvents === 'none');
        const focusSelector = 'button,a[href],input,select,textarea,[tabindex]:not([tabindex="-1"]),[contenteditable="true"]';
        focusableInLayer = all.filter((el) => el.matches(focusSelector)).length;
        label = layer.querySelector('[data-testid="pet-target-highlight-label"]')?.textContent ?? null;
        const markerEl = layer.querySelector('[data-testid="pet-target-highlight-marker"]');
        marker = markerEl ? { side: markerEl.getAttribute('data-edge'), rect: rectOf(markerEl) } : null;
        const frameEl = layer.querySelector('[data-testid="pet-target-highlight-frame"]');
        frame = frameEl ? rectOf(frameEl) : null;
        layerInfo = {
          testid: layer.getAttribute('data-testid'),
          session: layer.getAttribute('data-indicator-session'),
          tone: layer.getAttribute('data-indicator-tone'),
          ariaHidden: layer.getAttribute('aria-hidden'),
          pointerEvents: getComputedStyle(layer).pointerEvents,
          rect: rectOf(layer),
        };
      }
      let promptInfo = null;
      if (prompt) {
        const buttons = Array.from(prompt.querySelectorAll('button')).map((b) => ({
          testid: b.getAttribute('data-testid'),
          label: (b.textContent ?? '').trim(),
          tabIndex: b.tabIndex,
          disabled: Boolean(b.disabled),
          ariaPressed: b.getAttribute('aria-pressed'),
          pointerEvents: getComputedStyle(b).pointerEvents,
          rect: rectOf(b),
        }));
        const candidates = Array.from(prompt.querySelectorAll('button[data-testid^="pet-target-candidate-"]')).map((b) => ({
          testid: b.getAttribute('data-testid'),
          selected: b.getAttribute('data-selected') === 'true',
          ariaPressed: b.getAttribute('aria-pressed') === 'true',
          text: (b.textContent ?? '').trim().slice(0, 120),
          rect: rectOf(b),
        }));
        promptInfo = {
          testid: prompt.getAttribute('data-testid'),
          session: prompt.getAttribute('data-indicator-session'),
          tone: prompt.getAttribute('data-indicator-tone'),
          requiresSelection: prompt.getAttribute('data-indicator-requires-selection'),
          candidatesUnavailable: prompt.getAttribute('data-indicator-candidates-unavailable'),
          interactive: prompt.getAttribute('data-pet-indicator-interactive'),
          role: prompt.getAttribute('role'),
          ariaLabel: prompt.getAttribute('aria-label'),
          title: prompt.querySelector('[data-testid="pet-target-confirm-title"]')?.textContent ?? null,
          hint: prompt.querySelector('[data-testid="pet-target-confirm-hint"]')?.textContent ?? null,
          buttons,
          candidates,
          rect: rectOf(prompt),
        };
      }
      return {
        present: Boolean(layer),
        layer: layerInfo,
        pointerAllNone,
        focusableInLayer,
        label,
        marker,
        frame,
        prompt: promptInfo,
        activeElement: (() => {
          try {
            const ae = document.activeElement;
            return ae ? (ae.getAttribute('data-testid') || ae.tagName) : 'none';
          } catch { return 'none'; }
        })(),
        inner: [window.innerWidth, window.innerHeight],
      };
    });
  }
  const waitDom = async (predicate, timeoutMs, label) => {
    const deadline = Date.now() + timeoutMs;
    let last = null;
    for (;;) {
      last = await inspectIndicatorDom().catch(() => null);
      if (last && predicate(last)) return { ok: true, dom: last, label };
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
      if (Date.now() > deadline) {
        throw new Error(`等待 approach 事件超时 ${label}: ${JSON.stringify({
          phase: last?.snapshot?.phase ?? null, stopReason: last?.snapshot?.stopReason ?? null,
          sessionId: last?.snapshot?.sessionId ?? null, targetId: last?.snapshot?.target?.targetId ?? null,
        })}`);
      }
      await sleep(65);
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
        return { matched: false, timedOut: true, label, stopReason: snap?.stopReason ?? null, phase: snap?.phase ?? null, event: last };
      }
      await sleep(60);
    }
  };
  const waitStoppedReasonAny = async (minGeneration, reasons, timeoutMs, label) => {
    const reasonList = reasons instanceof Set ? [...reasons] : reasons;
    const deadline = Date.now() + timeoutMs;
    let last = null;
    for (;;) {
      last = await mainEvent().catch(() => null);
      const snap = last?.snapshot;
      if (snap?.phase === 'stopped' && snap?.sessionId === null && (last?.generation ?? 0) > minGeneration) {
        const stopReason = snap?.stopReason ?? null;
        return { matched: !reasonList || reasonList.includes(stopReason), stopReason, event: last, timedOut: false, label };
      }
      if (Date.now() > deadline) {
        return { matched: false, timedOut: true, label, stopReason: snap?.stopReason ?? null, phase: snap?.phase ?? null, event: last };
      }
      await sleep(60);
    }
  };
  const clearApproach = async (label) => {
    const cur = await mainEvent().catch(() => null);
    const active = Boolean(cur && cur.snapshot?.phase !== 'stopped' && cur.snapshot?.phase !== 'idle' && cur.snapshot?.sessionId !== null);
    if (!active) {
      const gone = await waitDom((d) => !d.present && !d.prompt, 2000, `${label}:already-idle-gone`);
      return { skipped: true, currentEvent: summarizeEvent(cur), domGone: gone.ok };
    }
    const preGen = cur?.generation ?? 0;
    const res = await callPet('/pet/command', { action: 'approach', target: { action: 'clear' } });
    const stopped = await waitStopped(preGen, 'cleared', 4000, `${label}:stopped`);
    const gone = await waitDom((d) => !d.present && !d.prompt, 3000, `${label}:dom-gone`);
    return {
      skipped: false, status: res.status, ok: res.json?.ok === false ? false : res.status === 200,
      stopped: summarizeEvent(stopped.event), stopReason: stopped.stopReason,
      domGone: gone.ok,
    };
  };
  const waitPetPage = async (timeoutMs = 45_000) => {
    const deadline = Date.now() + timeoutMs;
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
          if (info.hasStageRoot) return { page, info };
        } catch { /* navigating */ }
      }
      await sleep(280);
    }
    return null;
  };

  const clickPetButton = async (testid, { waitMs = 280 } = {}) => {
    if (!cdpSession) return { ok: false, reason: 'cdp-session-unavailable' };
    const info = await petPage.evaluate((tid) => {
      try { window.__t63HideDevPortal?.(); } catch { /* ignore */ }
      const btn = document.querySelector(`[data-testid="${tid}"]`);
      if (!btn) return { found: false };
      const r = btn.getBoundingClientRect();
      const x = r.x + r.width / 2;
      const y = r.y + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      const hitId = hit && typeof hit.closest === 'function'
        ? (hit.closest('[data-testid]')?.getAttribute('data-testid') ?? null) : null;
      const hitDump = document.elementsFromPoint(x, y).slice(0, 5).map((el) => ({
        tag: el.tagName,
        testid: el.getAttribute('data-testid'),
        cls: String(el.className ?? '').slice(0, 80),
      }));
      return {
        found: true,
        rect: { x: +r.x.toFixed(2), y: +r.y.toFixed(2), width: +r.width.toFixed(2), height: +r.height.toFixed(2) },
        x: +x.toFixed(2), y: +y.toFixed(2),
        disabled: Boolean(btn.disabled),
        inner: [window.innerWidth, window.innerHeight],
        hitTestId: hitId,
        hitInsideButton: Boolean(hit && btn.contains(hit)),
        hitDump,
        pointerEvents: getComputedStyle(btn).pointerEvents,
      };
    }, testid);
    if (!info.found) return { ok: false, reason: 'button-not-found', info };
    await petPage.evaluate(() => { window.__t63ClickLog = []; });
    await cdpSession.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: info.x, y: info.y, button: 'none', buttons: 0 });
    await cdpSession.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: info.x, y: info.y, button: 'left', buttons: 1, clickCount: 1 });
    await sleep(35);
    await cdpSession.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: info.x, y: info.y, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(waitMs);
    const clickLog = await petPage.evaluate(() => (window.__t63ClickLog ?? []).slice());
    const clickDelivered = clickLog.some((e) => e.type === 'click' && e.isTrusted === true && e.targetTestId === testid);
    const recordOut = {
      testid, method: 'CDP Input.dispatchMouseEvent', info, clickLog, clickDelivered,
      note: 'CDP 注入到 pet 窗口自身渲染进程坐标的鼠标事件（isTrusted 由 Chromium 输入管线生成）；非 OS 级硬件点击，不操作用户/目标应用。',
    };
    clickEventsLog.push({ at: new Date().toISOString(), ...recordOut });
    return { ok: true, ...recordOut };
  };
  const petTargetTestidCount = () => petPage
    ? petPage.evaluate(() => document.querySelectorAll('[data-testid^="pet-target-"]').length).catch(() => null)
    : Promise.resolve(null);
  const rendererOldSessionNotRevived = (events, sessionId, stopReason) => {
    const stopIdx = (events ?? []).findIndex((e) => e.phase === 'stopped' && e.sessionId === null && e.stopReason === stopReason);
    if (stopIdx < 0) return false;
    const active = new Set(['looking', 'approaching', 'arrived', 'indicating']);
    return (events ?? []).slice(stopIdx + 1).every((e) => e.sessionId !== sessionId || !active.has(e.phase));
  };

  const dipRectToDip = (spatialRect, display) => ({
    x: round(display.boundsDip.x + (spatialRect.x - display.boundsPhysical.x) / display.scaleFactor, 3),
    y: round(display.boundsDip.y + (spatialRect.y - display.boundsPhysical.y) / display.scaleFactor, 3),
    width: round(spatialRect.width / display.scaleFactor, 3),
    height: round(spatialRect.height / display.scaleFactor, 3),
  });
  const providerIdentityOf = (el) => ({
    provider: 'uia',
    windowHandle: String(mainInfo.handle),
    processId: typeof el.processId === 'number' && el.processId > 0 ? el.processId : fixturePid,
    uiaPath: `RuntimeId:${el.runtimeId || el.automationId || 'unknown'}`.slice(0, 512),
  });
  const observeFixture = async () => {
    const uiaRes = await callChannel('/uia/list', { windowHandle: mainInfo.handle, maxNodes: 240 });
    const elements = Array.isArray(uiaRes.json?.elements) ? uiaRes.json.elements : [];
    const byAuto = (automationId) => elements.find((el) => el?.automationId === automationId) ?? null;
    const findDuplicate = (index) => elements
      .filter((el) => el?.controlType === 'Button' && el?.name === 'Duplicate Action' && rectValid(el?.spatialRect))
      .sort((a, b) => (a.spatialRect.y - b.spatialRect.y) || (a.spatialRect.x - b.spatialRect.x))[index] ?? null;
    const primary = byAuto('primaryButton') ?? elements.find((el) => el?.controlType === 'Button' && el?.name === 'Primary Action') ?? null;
    const dupA = byAuto('duplicateButtonA') ?? findDuplicate(0);
    const dupB = byAuto('duplicateButtonB') ?? findDuplicate(1);
    return { uiaRes, elements, primary, dupA, dupB };
  };
  const makeTarget = ({
    targetId, rect, display, observedAt, expiresAt, kind = 'button',
    observationGeneration = 1, actionable = true, verificationState = 'verified', confidence = 0.8,
    providerIdentity,
  }) => ({
    targetId,
    observationGeneration,
    providerIdentity,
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
  const makeCandidate = ({
    candidateId, labelSummary, confidence, el, targetId, display, observedAt, expiresAt,
  }) => {
    const rect = dipRectToDip(el.spatialRect, display);
    return {
      candidateId,
      labelSummary,
      confidence,
      target: makeTarget({
        targetId, rect, display, observedAt, expiresAt, kind: 'button',
        observationGeneration: 1, actionable: false, verificationState: 'needs_confirmation',
        confidence, providerIdentity: providerIdentityOf(el),
      }),
    };
  };
  const buildArtifacts = async () => {
    const obs = await observeFixture();
    if (!obs.primary?.spatialRect || !rectValid(obs.primary.spatialRect) ||
        !obs.dupA?.spatialRect || !rectValid(obs.dupA.spatialRect) ||
        !obs.dupB?.spatialRect || !rectValid(obs.dupB.spatialRect)) {
      throw new Error(`fixture 观察缺少 Primary/Duplicate 元素: ${JSON.stringify({
        primary: Boolean(obs.primary), dupA: Boolean(obs.dupA), dupB: Boolean(obs.dupB), status: obs.uiaRes.status,
      })}`);
    }
    const now = Date.now();
    const primaryDipRect = dipRectToDip(obs.primary.spatialRect, primaryDisplay);
    const dupADipRect = dipRectToDip(obs.dupA.spatialRect, primaryDisplay);
    const dupBDipRect = dipRectToDip(obs.dupB.spatialRect, primaryDisplay);
    const makeVerified = (targetId, ttlMs = 60_000) => makeTarget({
      targetId, rect: primaryDipRect, display: primaryDisplay, observedAt: now, expiresAt: now + ttlMs,
      providerIdentity: providerIdentityOf(obs.primary),
    });
    const makeAmbiguous = (targetId, ttlMs = 60_000) => makeTarget({
      targetId, rect: primaryDipRect, display: primaryDisplay, observedAt: now, expiresAt: now + ttlMs,
      verificationState: 'needs_confirmation', actionable: false, confidence: 0.5,
      providerIdentity: providerIdentityOf(obs.primary),
    });
    const candidates = (prefix, observedAt = now, expiresAt = now + 60_000) => [
      makeCandidate({
        candidateId: 'cand-a', labelSummary: 'Duplicate Action（上）', confidence: 0.72,
        el: obs.dupA, targetId: `${prefix}-cand-a`, display: primaryDisplay, observedAt, expiresAt,
      }),
      makeCandidate({
        candidateId: 'cand-b', labelSummary: 'Duplicate Action（下）', confidence: 0.64,
        el: obs.dupB, targetId: `${prefix}-cand-b`, display: primaryDisplay, observedAt, expiresAt,
      }),
    ];
    const artifacts = {
      observedAt: now, primary: obs.primary, dupA: obs.dupA, dupB: obs.dupB,
      primaryDipRect, dupADipRect, dupBDipRect,
      makeVerified, makeAmbiguous, candidates,
      providerIdentity: providerIdentityOf(obs.primary),
    };
    lastArtifacts = artifacts;
    return artifacts;
  };
  const startApproach = async ({ target, candidates, roamingAllowed = false }) => callPet('/pet/command', {
    action: 'approach',
    target: {
      action: 'set', target, roamingAllowed,
      ...(candidates !== undefined ? { candidates } : {}),
    },
  });
  const waitLooking = (targetId, timeoutMs = 5000) => waitEvent((e) =>
    e.snapshot?.phase === 'looking' && e.snapshot?.target?.targetId === targetId, timeoutMs, `looking:${targetId}`);
  const buildSyntheticEvent = ({ origin, target, sessionId, generation }) => {
    const ctx = petInitial.ctx;
    const display = {
      displayId: ctx.displayId,
      geometryVersion: ctx.geometryVersion,
      scaleFactor: ctx.scaleFactor,
    };
    const epoch = 1;
    return {
      windowGeneration: ctx.windowGeneration,
      geometryVersion: ctx.geometryVersion,
      generation,
      origin,
      display,
      snapshot: {
        phase: 'looking', epoch, sessionId, activityId: `${sessionId}:a`,
        target, plan: null, indication: null, movementId: null,
        windowGeneration: ctx.windowGeneration, lastPosition: null, stopReason: null, intents: [],
      },
      decision: {
        outcome: 'look', accepted: true, phase: 'looking', reason: 'roaming-disabled',
        epoch, sessionId, activityId: `${sessionId}:a`, targetId: target.targetId,
        observationGeneration: target.observationGeneration, movementId: null,
        windowGeneration: ctx.windowGeneration, plan: null, indication: null, intents: [], warnings: [],
      },
    };
  };
  const buildSyntheticStop = (generation) => {
    const ctx = petInitial.ctx;
    return {
      windowGeneration: ctx.windowGeneration,
      geometryVersion: ctx.geometryVersion,
      generation,
      origin: 'user-request',
      display: { displayId: ctx.displayId, geometryVersion: ctx.geometryVersion, scaleFactor: ctx.scaleFactor },
      snapshot: {
        phase: 'stopped', epoch: 1, sessionId: null, activityId: null,
        target: null, plan: null, indication: null, movementId: null,
        windowGeneration: ctx.windowGeneration, lastPosition: null, stopReason: 'cleared', intents: [],
      },
      decision: {
        outcome: 'stopped', accepted: true, phase: 'stopped', reason: 'cleared',
        epoch: 1, sessionId: null, activityId: null, targetId: null, observationGeneration: null,
        movementId: null, windowGeneration: ctx.windowGeneration, plan: null, indication: null, intents: [], warnings: [],
      },
    };
  };
  const injectSyntheticLooking = async ({ origin, target, sessionId }) => {
    syntheticSeq += 1;
    const event = buildSyntheticEvent({ origin, target, sessionId, generation: 1000 + syntheticSeq });
    const ok = await injectApproachEvent(event);
    return { ok, event: summarizeEvent(event) };
  };
  const injectSyntheticStop = async (_sessionId) => {
    syntheticSeq += 1;
    const event = buildSyntheticStop(1000 + syntheticSeq);
    const ok = await injectApproachEvent(event);
    return { ok, event: summarizeEvent(event) };
  };

  const classifyFg = (raw) => {
    if (raw === null || raw === undefined) return 'unknown';
    if (mainInfo && raw === mainInfo.hwnd) return 'fixture';
    if (petHwndRaw !== null && raw === petHwndRaw) return 'pet';
    return 'other';
  };
  const activateFixture = async () => {
    if (!win32 || !fgHelper) return { ok: false, reason: 'win32-unavailable' };
    const activation = await fgHelper.activateOwn(mainInfo.hwnd);
    await sleep(180);
    const beforeRaw = win32.fg();
    return { ok: beforeRaw === mainInfo.hwnd, activation, beforeRaw, beforeKind: classifyFg(beforeRaw) };
  };
  const pushForegroundRecord = (id, pre) => ({
    id,
    fixtureForegroundBefore: pre.beforeKind === 'fixture',
    beforeKind: pre.beforeKind,
    afterKind: pre.afterKind,
    fgBeforeDigest: digestHandle(pre.beforeRaw),
    fgAfterDigest: digestHandle(pre.afterRaw),
    fgUnchanged: pre.beforeRaw === pre.afterRaw,
    petFocusedBefore: pre.petFocusedBefore,
    petFocusedAfter: pre.petFocusedAfter,
    petFocusedStayedFalse: pre.petFocusedBefore === false && pre.petFocusedAfter === false,
    activeElementBefore: pre.activeElementBefore,
    activeElementAfter: pre.activeElementAfter,
    activeElementUnchanged: pre.activeElementBefore === pre.activeElementAfter,
    activeElementNotPromptButton: !String(pre.activeElementAfter ?? '').startsWith('pet-target-'),
    externalForegroundInterference: pre.beforeKind === 'fixture' && pre.afterKind === 'other',
  });
  // 注意：此函数会被序列化进页面 addInitScript 外部调用，页面内以入参 snapshot 为准。
  const buildWorkSnapshot = (kind, seq) => {
    const nowIso = new Date().toISOString();
    const signals = [];
    if (kind === 'meeting') {
      signals.push({
        key: 'meeting:v79-t63', source: 'meeting', runId: 'v79-t63', title: 'Synthetic Meeting Signal',
        outcome: 'running', attention: 'none', activity: 'meeting', stepLabel: null,
        completedSteps: 1, totalSteps: 2, startedAt: nowIso, updatedAt: nowIso, endedAt: null,
        errorReason: null, deepLink: '',
      });
    } else if (kind === 'working') {
      signals.push({
        key: 'task:v79-t63', source: 'task', runId: 'v79-t63', title: 'Synthetic Working Task',
        outcome: 'running', attention: 'none', activity: 'executing', stepLabel: 'Executing synthetic step',
        completedSteps: 1, totalSteps: 2, startedAt: nowIso, updatedAt: nowIso, endedAt: null,
        errorReason: null, deepLink: '',
      });
    }
    return { seq, generatedAt: nowIso, signals, approvals: [] };
  };
  let workSeq = 0;
  const installWorkStreamPatch = () => petPage.addInitScript(() => {
    if (window.__t63WorkPatched) return;
    const origFetch = window.fetch.bind(window);
    window.__t63WorkFetchCount = 0;
    window.__t63WorkPushes = [];
    window.__t63WorkEncoder = new TextEncoder();
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : (input && typeof input.url === 'string' ? input.url : '');
      if (url.includes('/api/work-signals/stream')) {
        window.__t63WorkFetchCount += 1;
        const stream = new ReadableStream({
          start(controller) {
            window.__t63WorkController = controller;
          },
        });
        return Promise.resolve(new Response(stream, {
          status: 200,
          headers: { 'content-type': 'text/event-stream; charset=utf-8' },
        }));
      }
      return origFetch(input, init);
    };
    window.__t63PushWorkSnapshot = (snapshot) => {
      if (!window.__t63WorkController) return false;
      const frame = `event: work_signal\ndata: ${JSON.stringify(snapshot)}\n\n`;
      window.__t63WorkController.enqueue(window.__t63WorkEncoder.encode(frame));
      window.__t63WorkPushes.push({
        at: Date.now(),
        seq: snapshot.seq ?? null,
        kind: Array.isArray(snapshot.signals) && snapshot.signals.length ? snapshot.signals[0].source : 'idle',
      });
      return true;
    };
    window.__t63WorkPatched = true;
  });
  const waitWorkController = async (timeoutMs = 8000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const info = await petPage.evaluate(() => ({
        patched: window.__t63WorkPatched === true,
        fetches: window.__t63WorkFetchCount ?? 0,
        hasController: Boolean(window.__t63WorkController),
      })).catch(() => null);
      if (info?.hasController) return { ok: true, ...info };
      if (Date.now() > deadline) return { ok: false, info };
      await sleep(120);
    }
  };
  const pushWorkSnapshot = async (kind) => {
    workSeq += 1;
    const snapshot = buildWorkSnapshot(kind, workSeq);
    const pushed = await petPage.evaluate((snap) => (typeof window.__t63PushWorkSnapshot === 'function'
      ? window.__t63PushWorkSnapshot(snap) : false), snapshot);
    const entry = { at: Date.now(), seq: snapshot.seq, kind };
    workPushes.push(entry);
    return { ok: pushed === true, ...entry };
  };
  const putLanguage = async (language) => {
    try {
      const res = await fetch(`http://127.0.0.1:${DEV_PORT}/api/settings`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ language }),
        signal: AbortSignal.timeout(10_000),
      });
      let json = null;
      try { json = await res.json(); } catch { /* non-json */ }
      const entry = {
        at: new Date().toISOString(), language, status: res.status,
        ok: res.ok && json?.success !== false,
        savedLanguage: json?.data?.language ?? json?.language ?? null,
      };
      settingsSwitches.push(entry);
      return entry;
    } catch (error) {
      const entry = { at: new Date().toISOString(), language, status: 0, ok: false, error: sanitizeError(error) };
      settingsSwitches.push(entry);
      return entry;
    }
  };
  const reloadPetPage = async () => {
    await petPage.reload({ waitUntil: 'domcontentloaded' });
    const found = await waitPetPage(45_000);
    if (!found) throw new Error('pet 页面重载后未就绪');
    petPage = found.page;
    await sleep(650);
    const hookInfo = await installPageHooks(petPage);
    cdpSession = await petPage.context().newCDPSession(petPage).catch(() => null);
    return hookInfo;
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

    const next = await startNextDev({ port: DEV_PORT, dataRoot, rawDir, label: 'v79-t6-t3' });
    resourceState = { next, electron: null };
    const devUrl = `http://127.0.0.1:${DEV_PORT}`;
    const electron = await launchElectronTask7({
      dataRoot, userDataDir, rawDir, devUrl, debugPort: DEBUG_PORT, electronExe: tempElectronExe, label: 'v79-t6-t3-electron',
    });
    resourceState.electron = electron;
    if (electron.pid) rawSensitive.push({ label: 'electron-pid', value: String(electron.pid), numeric: true });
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
    if (!win32) throw new Error('koffi/Win32 不可用，无法安排前台/焦点观测');

    // 自有 WPF fixture：主屏右上安全区
    const fixtureX = Math.round(primaryDisplay.boundsPhysical.x + primaryDisplay.boundsPhysical.width * 0.55);
    const fixtureY = Math.round(primaryDisplay.boundsPhysical.y + primaryDisplay.boundsPhysical.height * 0.06);
    mainReady = path.join(rawDir, 'fixture-main.ready');
    clickLogPath = `${mainReady}.clicks`;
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
        await sleep(350);
      }
      if (!found) throw new Error('fixture 主窗口未出现在 /windows/list');
    }

    // ── 1) 真实只读 UIA 观察（Primary + Duplicate A/B） ─────────────────────
    await step('fixture-readonly-uia-observation', async () => {
      const obs = await observeFixture();
      const summarize = (el, name) => el ? {
        name: el.name ?? null, automationId: el.automationId ?? null,
        runtimeIdDigest: digestText(el.runtimeId), runtimeIdPresent: Boolean(el.runtimeId),
        controlType: el.controlType ?? null, processIdMatchesFixture: el.processId === fixturePid,
        windowHandleDigest: digestHandle(el.windowHandle),
        windowHandleMatchesRoot: String(el.windowHandle ?? '') === String(mainInfo.handle),
        rect: el.rect ?? null, spatialRect: el.spatialRect ?? null,
        rectValid: rectValid(el.rect), spatialRectValid: rectValid(el.spatialRect),
        occlusion: el.occlusion ?? null, nameSynthetic: name === null ? null : (typeof el.name === 'string' && el.name.length > 0),
      } : null;
      const primary = summarize(obs.primary, 'Primary Action');
      const dupA = summarize(obs.dupA, null);
      const dupB = summarize(obs.dupB, null);
      const details = {
        geometryVersion: geometry.geometryVersion,
        displayCount: displays.length,
        fixturePlacementPhysical: { x: fixtureX, y: fixtureY },
        uia: {
          httpStatus: obs.uiaRes.status, elementCount: obs.elements.length,
          primary, duplicateA: dupA, duplicateB: dupB,
          duplicateRefsDistinct: Boolean(obs.dupA?.runtimeId && obs.dupB?.runtimeId && obs.dupA.runtimeId !== obs.dupB.runtimeId),
        },
        primaryDipRect: dipRectToDip(obs.primary.spatialRect, primaryDisplay),
        duplicateADipRect: dipRectToDip(obs.dupA.spatialRect, primaryDisplay),
        duplicateBDipRect: dipRectToDip(obs.dupB.spatialRect, primaryDisplay),
      };
      const pass = Boolean(
        obs.uiaRes.status === 200 && primary && dupA && dupB &&
        primary.controlType === 'Button' && primary.name === 'Primary Action' &&
        primary.runtimeIdPresent && primary.processIdMatchesFixture && primary.windowHandleMatchesRoot &&
        primary.rectValid && primary.spatialRectValid &&
        dupA.controlType === 'Button' && dupB.controlType === 'Button' &&
        dupA.name === 'Duplicate Action' && dupB.name === 'Duplicate Action' &&
        dupA.runtimeIdPresent && dupB.runtimeIdPresent &&
        dupA.processIdMatchesFixture && dupB.processIdMatchesFixture &&
        dupA.rectValid && dupB.rectValid && dupA.spatialRectValid && dupB.spatialRectValid &&
        details.uia.duplicateRefsDistinct,
      );
      await buildArtifacts();
      return { status: pass ? 'PASS' : 'FAIL', details };
    });
    if (!lastArtifacts) throw new Error('未取得 fixture Primary/Duplicate 真实 UIA 元素，后续矩阵无法执行');

    // ── 2) 打开隔离桌宠 + 页面钩子/CDP ──────────────────────────────────────
    await step('pet-window-open-isolated', async () => {
      const statusBefore = await callPet('/pet/status', {});
      const openRes = await callPet('/pet/command', { action: 'open', modelId: MODEL_ID });
      const found = await waitPetPage(45_000);
      if (!found) throw new Error(`等待 /pet 桌宠页面就绪超时（open=${JSON.stringify(openRes)}）`);
      petPage = found.page;
      await sleep(750);
      const hookInfo = await installPageHooks(petPage);
      cdpSession = await petPage.context().newCDPSession(petPage).catch(() => null);
      const bounds = await petBoundsNow();
      const ctx = await petSpatialContext();
      const isOpen = await petIsOpen();
      if (!bounds || !ctx || !ctx.windowGeneration) throw new Error(`桌宠窗上下文缺失 bounds=${JSON.stringify(bounds)} ctx=${JSON.stringify(ctx)}`);
      const rawPet = await petRawHandle().catch(() => null);
      if (rawPet) {
        petHwndRaw = rawPet;
        rawSensitive.push({ label: 'pet-hwnd', value: String(rawPet), numeric: true });
      }
      petInitial = { bounds, ctx, pageInfo: found.info, htmlLang: hookInfo.htmlLang };
      const beforeDom = await inspectIndicatorDom();
      const ok = openRes.status === 200 && openRes.json?.ok === true && openRes.json?.open === true &&
        isOpen === true && bounds.width > 0 && bounds.height > 0 && ctx.windowGeneration >= 1 &&
        hookInfo.hasBridgeOnApproachEvent === true && hookInfo.hasBridgeControlApproach === true &&
        Boolean(cdpSession) && beforeDom?.present === false && beforeDom?.prompt === null;
      observations.petWindow = {
        windowGeneration: ctx.windowGeneration, geometryVersion: ctx.geometryVersion,
        displayId: ctx.displayId, scaleFactor: ctx.scaleFactor, bounds,
        page: hookInfo, cdpSessionAvailable: Boolean(cdpSession),
      };
      return {
        status: ok ? 'PASS' : 'FAIL',
        details: {
          petStatusBeforeOpen: { status: statusBefore.status, ok: statusBefore.json?.ok ?? false, open: statusBefore.json?.open ?? null },
          openCommand: { status: openRes.status, ok: openRes.json?.ok ?? false, open: openRes.json?.open ?? null, modelId: openRes.json?.modelId ?? null },
          petPage: hookInfo,
          cdpSessionAvailable: Boolean(cdpSession),
          windowGeneration: ctx.windowGeneration, geometryVersion: ctx.geometryVersion,
          displayId: ctx.displayId, scaleFactor: ctx.scaleFactor, petBounds: bounds,
          initialDom: { present: beforeDom?.present ?? null, prompt: beforeDom?.prompt ?? null },
        },
      };
    });
    if (!petInitial) throw new Error('桌宠窗未成功打开，后续矩阵无法执行');

    // ── 3) 候选严格校验（真实 /pet/command）：非法整包拒绝 / 语义非法整组丢弃 ──
    await step('candidates-strict-validation', async () => {
      await clearApproach('strict-preclear');
      const before = await mainEvent();
      const beforeGen = before?.generation ?? 0;
      const { primaryDipRect, dupADipRect, candidates } = lastArtifacts;
      const now = Date.now();
      const makeAmbig = (targetId) => makeTarget({
        targetId, rect: primaryDipRect, display: primaryDisplay, observedAt: now, expiresAt: now + 60_000,
        verificationState: 'needs_confirmation', actionable: false, confidence: 0.5,
        providerIdentity: lastArtifacts.providerIdentity,
      });
      const valid = candidates('strict-valid');
      const invalidActionable = {
        candidateId: 'bad-actionable', labelSummary: '非法可操作候选', confidence: 0.5,
        target: { ...valid[0].target, targetId: 'bad-actionable-target', actionable: true },
      };
      const invalidExtraField = {
        ...valid[0], candidateId: 'bad-extra', extraField: 'must-reject',
        target: { ...valid[0].target, targetId: 'bad-extra-target' },
      };
      const nine = Array.from({ length: 9 }, (_, i) => ({
        candidateId: `many-${i}`, labelSummary: `候选 ${i}`, confidence: 0.5,
        target: {
          ...valid[0].target, targetId: `many-target-${i}`,
          targetRect: { ...valid[0].target.targetRect, x: Math.round(dupADipRect.x + i) },
        },
      }));
      const dupIds = [
        { ...valid[0], candidateId: 'same-id', target: { ...valid[0].target, targetId: 'dup-target-1' } },
        { ...valid[1], candidateId: 'same-id', target: { ...valid[1].target, targetId: 'dup-target-2' } },
      ];
      const mismatchIdentity = [
        {
          ...valid[0], candidateId: 'mismatch-window',
          target: {
            ...valid[0].target, targetId: 'mismatch-window-target',
            providerIdentity: { ...valid[0].target.providerIdentity, windowHandle: '999999999' },
          },
        },
      ];
      const resActionable = await startApproach({ target: makeAmbig('strict-reject-actionable'), candidates: [invalidActionable] });
      const evAfterActionable = await mainEvent();
      const resExtra = await startApproach({ target: makeAmbig('strict-reject-extra'), candidates: [invalidExtraField] });
      const evAfterExtra = await mainEvent();
      const resNine = await startApproach({ target: makeAmbig('strict-reject-nine'), candidates: nine });
      const evAfterNine = await mainEvent();
      const noSessionAfterRejects = [evAfterActionable, evAfterExtra, evAfterNine].every((ev) =>
        !ev || ev.snapshot?.phase === 'stopped' || ev.snapshot?.phase === 'idle' || (ev.generation ?? 0) <= beforeGen);
      // 语义非法（重复 candidateId / 窗口身份不一致）：schema 通过但整组丢弃 fail-closed → 会话无候选
      const resDup = await startApproach({ target: makeAmbig('strict-dup-drop'), candidates: dupIds });
      let dupLooking = null;
      let dupEv = null;
      let dupDom = null;
      if (resDup.status === 200 && resDup.json?.ok === true) {
        dupLooking = await waitLooking('strict-dup-drop');
        dupEv = dupLooking;
        const domWait = await waitDom((d) => Boolean(d.prompt), 3500, 'strict-dup-prompt');
        dupDom = domWait.dom;
        await clearApproach('strict-dup-clear');
      }
      const resMismatch = await startApproach({ target: makeAmbig('strict-mismatch-drop'), candidates: mismatchIdentity });
      let mismatchEv = null;
      if (resMismatch.status === 200 && resMismatch.json?.ok === true) {
        mismatchEv = await waitLooking('strict-mismatch-drop');
        await clearApproach('strict-mismatch-clear');
      }
      const dupCandidates = Array.isArray(dupEv?.candidates) ? dupEv.candidates.length : 0;
      const mismatchCandidates = Array.isArray(mismatchEv?.candidates) ? mismatchEv.candidates.length : 0;
      const checks = {
        actionableRejected422: resActionable.status === 422 && resActionable.json?.ok !== true &&
          typeof resActionable.json?.error === 'string',
        extraFieldRejected422: resExtra.status === 422 && resExtra.json?.ok !== true &&
          typeof resExtra.json?.error === 'string',
        overMaxRejected422: resNine.status === 422 && resNine.json?.ok !== true &&
          typeof resNine.json?.error === 'string',
        noSessionAfterSchemaRejects: noSessionAfterRejects,
        duplicateIdsDroppedFailClosed: resDup.status === 200 && resDup.json?.ok === true &&
          dupCandidates === 0 && dupDom?.prompt?.candidatesUnavailable === 'true' && dupDom?.prompt?.candidates?.length === 0,
        mismatchIdentityDroppedFailClosed: resMismatch.status === 200 && resMismatch.json?.ok === true &&
          mismatchCandidates === 0,
      };
      return {
        status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL',
        details: {
          checks,
          schemaRejects: {
            actionable: { status: resActionable.status, error: resActionable.json?.error ?? null },
            extraField: { status: resExtra.status, error: resExtra.json?.error ?? null },
            overMax: { status: resNine.status, error: resNine.json?.error ?? null },
          },
          semanticDrop: {
            duplicateIds: {
              status: resDup.status, ok: resDup.json?.ok ?? false,
              eventCandidates: dupCandidates,
              domEmptyTitle: dupDom?.prompt?.title ?? null,
              domCandidatesUnavailable: dupDom?.prompt?.candidatesUnavailable ?? null,
              domCandidateCount: dupDom?.prompt?.candidates?.length ?? null,
            },
            mismatchIdentity: {
              status: resMismatch.status, ok: resMismatch.json?.ok ?? false,
              eventCandidates: mismatchCandidates,
            },
          },
        },
      };
    });

    // ── 4) 多义候选：展示全部、不自动选一、确认禁用、CDP 禁用确认点击无效 ──
    await step('candidates-multi-no-auto-select-confirm-disabled', async () => {
      await clearApproach('multi-no-select-preclear');
      const preFg = await activateFixture();
      const preFocus = await petWindowFocused();
      const preActive = await activeElementNow();
      const { primaryDipRect, dupADipRect, dupBDipRect, candidates } = lastArtifacts;
      const now = Date.now();
      const target = makeTarget({
        targetId: 'v79-t63-multi-no-select', rect: primaryDipRect, display: primaryDisplay,
        observedAt: now, expiresAt: now + 60_000, verificationState: 'needs_confirmation', actionable: false,
        confidence: 0.5, providerIdentity: lastArtifacts.providerIdentity,
      });
      const cands = candidates('v79-t63-multi-no-select');
      const res = await startApproach({ target, candidates: cands, roamingAllowed: false });
      const looking = await waitLooking(target.targetId);
      const sessionKey = `${looking.snapshot?.sessionId ?? ''}:${looking.snapshot?.epoch ?? ''}`;
      const promptWait = await waitDom((d) => Boolean(d.prompt) && d.prompt.candidates?.length === 2, 4000, 'multi-prompt');
      const dom = promptWait.dom;
      const candidatesInfo = dom?.prompt?.candidates ?? [];
      const confirmBtn = dom?.prompt?.buttons?.find((b) => b.testid === 'pet-target-confirm') ?? null;
      const stageBefore = await mainEvent();
      const genBefore = stageBefore?.generation ?? 0;
      const domBeforeClick = JSON.stringify(dom?.prompt ?? null);
      const disabledClick = await clickPetButton('pet-target-confirm');
      const afterDisabledEv = await mainEvent();
      const domAfterDisabled = await inspectIndicatorDom();
      const domAfterClick = JSON.stringify(domAfterDisabled?.prompt ?? null);
      const afterFgRaw = win32.fg();
      const afterFocus = await petWindowFocused();
      const afterActive = await activeElementNow();
      const fgRecord = pushForegroundRecord('multi-no-auto-select', {
        beforeKind: preFg.beforeKind, afterKind: classifyFg(afterFgRaw),
        beforeRaw: preFg.beforeRaw, afterRaw: afterFgRaw,
        petFocusedBefore: preFocus?.focused ?? null, petFocusedAfter: afterFocus?.focused ?? null,
        activeElementBefore: preActive, activeElementAfter: afterActive,
      });
      foregroundRecords.push(fgRecord);
      const clearOut = await clearApproach('multi-no-select-clear');
      const checks = {
        commandOk: res.status === 200 && res.json?.ok === true,
        eventHasTwoCandidatesInOrder: (looking.candidates ?? []).length === 2 &&
          looking.candidates[0].candidateId === 'cand-a' && looking.candidates[1].candidateId === 'cand-b',
        promptVisibleTitleAmbiguous: Boolean(dom?.prompt) &&
          dom.prompt.title === ZH.ambiguousPromptTitle && dom.prompt.hint === ZH.uncertainHint &&
          dom.prompt.requiresSelection === 'true' && dom.prompt.candidatesUnavailable === 'false' &&
          dom.prompt.session === sessionKey,
        layerVisibleUncertain: dom?.present === true && dom.layer?.tone === 'uncertain' &&
          dom.layer?.session === sessionKey && dom.label === ZH.uncertainOverlayLabel &&
          dom.pointerAllNone === true,
        candidatesListedNotAutoSelected: candidatesInfo.length === 2 &&
          candidatesInfo[0].testid === 'pet-target-candidate-cand-a' &&
          candidatesInfo[1].testid === 'pet-target-candidate-cand-b' &&
          candidatesInfo.every((c) => c.selected === false && c.ariaPressed === false) &&
          candidatesInfo[0].text.includes('72%') && candidatesInfo[1].text.includes('64%'),
        confirmDisabledInitially: confirmBtn?.disabled === true && confirmBtn?.label === ZH.confirmLabel &&
          dom.prompt.buttons.find((b) => b.testid === 'pet-target-reselect')?.disabled === false &&
          dom.prompt.buttons.find((b) => b.testid === 'pet-target-cancel')?.disabled === false,
        disabledConfirmClickNoEffect: disabledClick.ok === true && disabledClick.info?.hitInsideButton === true &&
          disabledClick.info?.disabled === true && domAfterClick === domBeforeClick &&
          (afterDisabledEv?.generation ?? 0) === genBefore && afterDisabledEv?.snapshot?.phase === 'looking',
        clearedAfter: clearOut.domGone === true && clearOut.stopReason === 'cleared',
      };
      const details = {
        checks, sessionKey, targetRect: roundRect(primaryDipRect),
        candidateRects: { a: roundRect(dupADipRect), b: roundRect(dupBDipRect) },
        lookingEvent: summarizeEvent(looking),
        dom: { present: dom?.present, layer: dom?.layer, label: dom?.label, prompt: dom?.prompt, pointerAllNone: dom?.pointerAllNone },
        disabledConfirmClick: {
          ok: disabledClick.ok, info: disabledClick.info ?? null,
          clickDelivered: disabledClick.clickDelivered ?? null,
          clickLogTypes: (disabledClick.clickLog ?? []).map((e) => e.type),
        },
        afterDisabledClick: { promptStillSame: domAfterClick === domBeforeClick, mainGeneration: afterDisabledEv?.generation ?? null },
        foreground: fgRecord,
        clearOut,
      };
      observations.multiNoAutoSelect = details;
      return { status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL', details };
    });

    // ── 5) CDP 选择候选 + 重选（reselect）+ 旧 generation/状态清理 ──────────
    await step('candidates-reselect-cdp-old-generation-cleanup', async () => {
      await clearApproach('reselect-preclear');
      const preFg = await activateFixture();
      const preFocus = await petWindowFocused();
      const preActive = await activeElementNow();
      const { primaryDipRect, candidates } = lastArtifacts;
      const now = Date.now();
      const targetA = makeTarget({
        targetId: 'v79-t63-reselect-old', rect: primaryDipRect, display: primaryDisplay,
        observedAt: now, expiresAt: now + 60_000, verificationState: 'needs_confirmation', actionable: false,
        confidence: 0.5, providerIdentity: lastArtifacts.providerIdentity,
      });
      const resA = await startApproach({ target: targetA, candidates: candidates('v79-t63-reselect-old'), roamingAllowed: false });
      const lookingA = await waitLooking(targetA.targetId);
      const sessionKeyA = `${lookingA.snapshot?.sessionId ?? ''}:${lookingA.snapshot?.epoch ?? ''}`;
      const genA = lookingA.generation ?? 0;
      await waitDom((d) => Boolean(d.prompt) && d.prompt.candidates?.length === 2, 4000, 'reselect-promptA');
      const selectB = await clickPetButton('pet-target-candidate-cand-b');
      const domSelected = await waitDom((d) => {
        const cands = d.prompt?.candidates ?? [];
        const confirm = d.prompt?.buttons?.find((b) => b.testid === 'pet-target-confirm');
        return cands.some((c) => c.testid === 'pet-target-candidate-cand-b' && c.selected) &&
          cands.filter((c) => c.selected).length === 1 && confirm?.disabled === false;
      }, 2500, 'reselect-selected-b');
      const confirmBeforeReselect = domSelected.dom?.prompt?.buttons?.find((b) => b.testid === 'pet-target-confirm') ?? null;
      const reselectClick = await clickPetButton('pet-target-reselect');
      const stoppedA = await waitStopped(genA, 'reselect', 4000, 'reselect-stop');
      const domGone = await waitDom((d) => !d.present && !d.prompt, 3000, 'reselect-dom-gone');
      const testidsAfterStop = await petTargetTestidCount();
      await sleep(300);
      const evAfterStop = await mainEvent();
      const eventsAfterReselect = await readPageEvents();
      const oldSessionNotRevived = rendererOldSessionNotRevived(eventsAfterReselect, lookingA.snapshot?.sessionId ?? null, 'reselect');
      // 新会话 B：同名候选 ID，选中态/确认态必须清零，sessionKey/generation 递增
      const targetB = makeTarget({
        targetId: 'v79-t63-reselect-new', rect: primaryDipRect, display: primaryDisplay,
        observedAt: Date.now(), expiresAt: Date.now() + 60_000, verificationState: 'needs_confirmation', actionable: false,
        confidence: 0.5, providerIdentity: lastArtifacts.providerIdentity,
      });
      const resB = await startApproach({ target: targetB, candidates: candidates('v79-t63-reselect-new'), roamingAllowed: false });
      const lookingB = await waitLooking(targetB.targetId);
      const sessionKeyB = `${lookingB.snapshot?.sessionId ?? ''}:${lookingB.snapshot?.epoch ?? ''}`;
      const domBWait = await waitDom((d) => Boolean(d.prompt) && d.prompt.candidates?.length === 2, 4000, 'reselect-promptB');
      const domB = domBWait.dom;
      const confirmB = domB?.prompt?.buttons?.find((b) => b.testid === 'pet-target-confirm') ?? null;
      const afterFgRaw = win32.fg();
      const afterFocus = await petWindowFocused();
      const afterActive = await activeElementNow();
      const fgRecord = pushForegroundRecord('reselect-old-generation', {
        beforeKind: preFg.beforeKind, afterKind: classifyFg(afterFgRaw),
        beforeRaw: preFg.beforeRaw, afterRaw: afterFgRaw,
        petFocusedBefore: preFocus?.focused ?? null, petFocusedAfter: afterFocus?.focused ?? null,
        activeElementBefore: preActive, activeElementAfter: afterActive,
      });
      foregroundRecords.push(fgRecord);
      const clearB = await clearApproach('reselect-clearB');
      const checks = {
        commandOk: resA.status === 200 && resA.json?.ok === true && resB.status === 200 && resB.json?.ok === true,
        candidateSelectCdp: selectB.ok === true && selectB.clickDelivered === true &&
          domSelected.ok === true &&
          domSelected.dom.prompt.candidates.find((c) => c.testid === 'pet-target-candidate-cand-a')?.selected === false &&
          confirmBeforeReselect?.disabled === false,
        reselectCdpStopsWithReason: reselectClick.ok === true && reselectClick.clickDelivered === true &&
          stoppedA.matched && stoppedA.stopReason === 'reselect' &&
          evAfterStop?.snapshot?.sessionId === null && evAfterStop?.snapshot?.target === null &&
          evAfterStop?.snapshot?.indication === null,
        domCleanedAfterReselect: domGone.ok === true && testidsAfterStop === 0,
        oldGenerationNotRevived: oldSessionNotRevived && evAfterStop?.snapshot?.phase === 'stopped',
        newSessionGenerationAdvanced: sessionKeyB !== sessionKeyA && (lookingB.generation ?? 0) > (lookingA.generation ?? 0),
        selectionStateNotLeaked: domB?.present === true && domB.layer?.session === sessionKeyB &&
          domB.prompt?.session === sessionKeyB &&
          (domB.prompt?.candidates ?? []).length === 2 &&
          (domB.prompt?.candidates ?? []).every((c) => c.selected === false && c.ariaPressed === false) &&
          confirmB?.disabled === true && domB.prompt?.requiresSelection === 'true',
        sessionBCleared: clearB.domGone === true && clearB.stopReason === 'cleared',
      };
      const details = {
        checks,
        sessionKeyA, sessionKeyB, genA, genB: lookingB.generation ?? null,
        targetRect: roundRect(primaryDipRect),
        selectCandidate: { ok: selectB.ok, clickDelivered: selectB.clickDelivered, click: selectB.info ?? null },
        selectedDom: domSelected.dom?.prompt ?? null,
        reselectClick: { ok: reselectClick.ok, clickDelivered: reselectClick.clickDelivered, info: reselectClick.info ?? null },
        stoppedEvent: summarizeEvent(stoppedA.event),
        afterReselect: { testidsAfterStop, oldSessionNotRevived, rendererEventsTail: eventsAfterReselect.slice(-4) },
        newSessionDom: { present: domB?.present, layer: domB?.layer, prompt: domB?.prompt },
        oldPromiseUnitRef: 'apps/web/src/features/pet/stage/indicator/__tests__/target-indicator-hook.test.tsx「旧 generation/旧会话的待决 Promise 不驱动新 UI」同基线回归。',
        foreground: fgRecord,
        clearOut: clearB,
      };
      observations.reselectCleanup = details;
      return { status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL', details };
    });

    // ── 6) 空候选：禁用确认、可取消；CDP 取消真实停止 user-cancelled ───────
    await step('empty-candidates-confirm-disabled-cancel-cdp', async () => {
      await clearApproach('empty-preclear');
      const preFg = await activateFixture();
      const preFocus = await petWindowFocused();
      const preActive = await activeElementNow();
      const { primaryDipRect } = lastArtifacts;
      const now = Date.now();
      const target = makeTarget({
        targetId: 'v79-t63-empty-candidates', rect: primaryDipRect, display: primaryDisplay,
        observedAt: now, expiresAt: now + 60_000, verificationState: 'needs_confirmation', actionable: false,
        confidence: 0.5, providerIdentity: lastArtifacts.providerIdentity,
      });
      const res = await startApproach({ target, roamingAllowed: false });
      const looking = await waitLooking(target.targetId);
      const sessionKey = `${looking.snapshot?.sessionId ?? ''}:${looking.snapshot?.epoch ?? ''}`;
      const gen = looking.generation ?? 0;
      const domWait = await waitDom((d) => Boolean(d.prompt), 4000, 'empty-prompt');
      const dom = domWait.dom;
      const confirmBtn = dom?.prompt?.buttons?.find((b) => b.testid === 'pet-target-confirm') ?? null;
      const cancelBtn = dom?.prompt?.buttons?.find((b) => b.testid === 'pet-target-cancel') ?? null;
      const reselectBtn = dom?.prompt?.buttons?.find((b) => b.testid === 'pet-target-reselect') ?? null;
      const promptBefore = JSON.stringify(dom?.prompt ?? null);
      const disabledClick = await clickPetButton('pet-target-confirm');
      const evAfterDisabled = await mainEvent();
      const domAfterDisabled = await inspectIndicatorDom();
      const cancelClick = await clickPetButton('pet-target-cancel');
      const stopped = await waitStopped(gen, 'user-cancelled', 4000, 'empty-cancel-stop');
      const domGone = await waitDom((d) => !d.present && !d.prompt, 3000, 'empty-cancel-gone');
      const testidsAfterStop = await petTargetTestidCount();
      await sleep(320);
      const evAfterWait = await mainEvent();
      const eventsAfterCancel = await readPageEvents();
      const oldSessionNotRevived = rendererOldSessionNotRevived(eventsAfterCancel, looking.snapshot?.sessionId ?? null, 'user-cancelled');
      const afterFgRaw = win32.fg();
      const afterFocus = await petWindowFocused();
      const afterActive = await activeElementNow();
      const fgRecord = pushForegroundRecord('empty-cancel', {
        beforeKind: preFg.beforeKind, afterKind: classifyFg(afterFgRaw),
        beforeRaw: preFg.beforeRaw, afterRaw: afterFgRaw,
        petFocusedBefore: preFocus?.focused ?? null, petFocusedAfter: afterFocus?.focused ?? null,
        activeElementBefore: preActive, activeElementAfter: afterActive,
      });
      foregroundRecords.push(fgRecord);
      const checks = {
        commandOk: res.status === 200 && res.json?.ok === true,
        eventHasNoCandidates: (looking.candidates ?? []).length === 0,
        emptyStateDom: dom?.present === true && Boolean(dom.prompt) &&
          dom.prompt.title === ZH.candidatesUnavailableTitle && dom.prompt.hint === ZH.candidatesUnavailableHint &&
          dom.prompt.candidatesUnavailable === 'true' && dom.prompt.requiresSelection === 'false' &&
          dom.prompt.session === sessionKey && (dom.prompt.candidates ?? []).length === 0 &&
          dom.layer?.tone === 'uncertain' && dom.label === ZH.uncertainOverlayLabel,
        confirmDisabledAndOthersEnabled: confirmBtn?.disabled === true && reselectBtn?.disabled === false &&
          cancelBtn?.disabled === false && confirmBtn?.label === ZH.confirmLabel &&
          cancelBtn?.label === ZH.cancelLabel && reselectBtn?.label === ZH.reselectLabel,
        disabledConfirmClickNoEffect: disabledClick.ok === true && disabledClick.info?.disabled === true &&
          JSON.stringify(domAfterDisabled?.prompt ?? null) === promptBefore &&
          (evAfterDisabled?.generation ?? 0) === gen && evAfterDisabled?.snapshot?.phase === 'looking',
        cancelCdpStopsUserCancelled: cancelClick.ok === true && cancelClick.clickDelivered === true &&
          stopped.matched && stopped.stopReason === 'user-cancelled' &&
          evAfterWait?.snapshot?.sessionId === null && evAfterWait?.snapshot?.target === null &&
          evAfterWait?.snapshot?.indication === null && domGone.ok === true && testidsAfterStop === 0,
        oldGenerationNotRevivedAfterCancel: oldSessionNotRevived && evAfterWait?.snapshot?.phase === 'stopped',
      };
      const details = {
        checks, sessionKey, targetRect: roundRect(primaryDipRect),
        lookingEvent: summarizeEvent(looking),
        dom: { present: dom?.present, layer: dom?.layer, label: dom?.label, prompt: dom?.prompt },
        disabledConfirmClick: {
          ok: disabledClick.ok, info: disabledClick.info ?? null,
          clickDelivered: disabledClick.clickDelivered ?? null,
        },
        cancelClick: { ok: cancelClick.ok, clickDelivered: cancelClick.clickDelivered, info: cancelClick.info ?? null },
        stoppedEvent: summarizeEvent(stopped.event),
        afterCancel: { testidsAfterStop, oldSessionNotRevived, rendererEventsTail: eventsAfterCancel.slice(-4) },
        foreground: fgRecord,
      };
      observations.emptyCandidates = details;
      return { status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL', details };
    });

    // ── 7) TTL 过期：提示/高亮清理 + 主进程过期停止 + 旧坐标无操作 ───────────
    await step('ttl-expiry-cleanup-cdp', async () => {
      await clearApproach('ttl-preclear');
      const preFg = await activateFixture();
      const preFocus = await petWindowFocused();
      const preActive = await activeElementNow();
      const fresh = await buildArtifacts();
      const exp = fresh.makeVerified('v79-t63-ttl-expiry', TTL_MS);
      const res = await startApproach({ target: exp, roamingAllowed: false });
      const tSet = Date.now();
      const looking = await waitLooking(exp.targetId);
      const gen = looking.generation ?? 0;
      const promptShown = await waitDom((d) => Boolean(d.prompt) && d.present === true, 1800, 'ttl-prompt-shown');
      const stopped = await waitStoppedReasonAny(gen, EXPIRY_REASONS, TTL_MS + 5000, 'ttl-expiry');
      const expiredAt = Date.now();
      const probeStart = Date.now();
      const probeAtStop = await petPage.evaluate(() => ({
        now: Date.now(),
        hasPrompt: Boolean(document.querySelector('[data-testid="pet-target-confirm-prompt"]')),
        visibility: document.visibilityState,
        hidden: document.hidden,
        heartbeatTail: (window.__t63Heartbeat ?? []).slice(-12),
      })).catch((error) => ({ error: sanitizeError(error) }));
      const probeMs = Date.now() - probeStart;
      const eventsAtStop = await readPageEvents();
      const domGone = await waitDom((d) => !d.present && !d.prompt, 6000, 'ttl-dom-gone');
      const tGone = Date.now();
      const testidsAfterExpiry = await petTargetTestidCount();
      await sleep(260);
      const evAfterExpiry = await mainEvent();
      const eventsAfterExpiry = await readPageEvents();
      const oldSessionNotRevived = rendererOldSessionNotRevived(eventsAfterExpiry, looking.snapshot?.sessionId ?? null, stopped.stopReason ?? '');
      const afterFgRaw = win32.fg();
      const afterFocus = await petWindowFocused();
      const afterActive = await activeElementNow();
      const fgRecord = pushForegroundRecord('ttl-expiry', {
        beforeKind: preFg.beforeKind, afterKind: classifyFg(afterFgRaw),
        beforeRaw: preFg.beforeRaw, afterRaw: afterFgRaw,
        petFocusedBefore: preFocus?.focused ?? null, petFocusedAfter: afterFocus?.focused ?? null,
        activeElementBefore: preActive, activeElementAfter: afterActive,
      });
      foregroundRecords.push(fgRecord);
      const checks = {
        commandOk: res.status === 200 && res.json?.ok === true,
        promptAndLayerShownBeforeExpiry: promptShown.ok === true && promptShown.dom?.present === true &&
          promptShown.dom?.prompt?.title === ZH.promptTitle,
        stoppedByExpiry: stopped.matched === true && EXPIRY_REASONS.has(stopped.stopReason),
        ttlTimingReasonable: expiredAt - tSet >= TTL_MS - 700 && expiredAt - tSet <= TTL_MS + 4500,
        domCleanedAfterExpiry: domGone.ok === true && testidsAfterExpiry === 0 &&
          evAfterExpiry?.snapshot?.sessionId === null &&
          evAfterExpiry?.snapshot?.target === null && evAfterExpiry?.snapshot?.indication === null,
        oldGenerationNotRevivedAfterExpiry: oldSessionNotRevived && evAfterExpiry?.snapshot?.phase === 'stopped',
      };
      const details = {
        checks, ttlMs: TTL_MS, elapsedFromSetMs: expiredAt - tSet,
        timings: {
          tSet, expiresAt: exp.expiresAt, tMainStoppedObserved: expiredAt,
          domGoneWaitMs: tGone - expiredAt, probeAtStopMs: probeMs, probeAtStop,
          eventsAtStopTail: eventsAtStop.slice(-2),
          lookingRendererEventAt: eventsAtStop.find((e) => e.sessionId === looking.snapshot?.sessionId)?.at ?? null,
          stoppedRendererEventAt: eventsAtStop.find((e) => e.phase === 'stopped' && e.stopReason === stopped.stopReason)?.at ?? null,
        },
        lookingEvent: summarizeEvent(looking),
        expiredEvent: summarizeEvent(stopped.event),
        stopReason: stopped.stopReason,
        targetRect: roundRect(fresh.primaryDipRect),
        promptBeforeExpiry: promptShown.dom?.prompt ?? null,
        afterExpiry: {
          domGone: domGone.ok,
          lastDom: domGone.dom ? { present: domGone.dom.present, prompt: domGone.dom.prompt ?? null, layer: domGone.dom.layer ?? null } : null,
          testidsAfterExpiry, oldSessionNotRevived, rendererEventsTail: eventsAfterExpiry.slice(-4),
        },
        foreground: fgRecord,
      };
      observations.ttlExpiry = details;
      return { status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL', details };
    });

    // ── 8) indicating 真实 approach + CDP 选择候选 + confirm（主进程接受） ───
    await step('confirm-cdp-indicating-real-approach', async () => {
      if (!win32 || !fgHelper) return { status: 'UNCOVERED', details: { reason: 'koffi/Win32 不可用' } };
      const interruptions = [];
      let success = null;
      let lastFailure = null;
      const readWorkAreaDip = async (displayId) => app.evaluate(({ screen }, id) => {
        const list = screen.getAllDisplays();
        const d = list.find((item) => String(item.id) === String(id)) ?? screen.getPrimaryDisplay();
        return d.workArea;
      }, displayId);
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        await clearApproach(`indicating-preclear-${attempt}`);
        const fresh = await buildArtifacts();
        const target = fresh.makeVerified(`v79-t63-indicating-real-${attempt}`);
        const cands = fresh.candidates(`v79-t63-indicating-real-${attempt}`);
        const dipRect = fresh.primaryDipRect;
        const petBounds = await petBoundsNow();
        const petW = petBounds.width;
        const petH = petBounds.height;
        const workAreaDip = await readWorkAreaDip(primaryDisplay.displayId);
        const anchorRawX = dipRect.x + dipRect.width / 2;
        const anchorRawY = workAreaDip.y + workAreaDip.height - 32;
        const minCenterX = workAreaDip.x + 8 + petW / 2;
        const maxCenterX = workAreaDip.x + workAreaDip.width - 8 - petW / 2;
        const anchorX = Math.min(maxCenterX, Math.max(minCenterX, anchorRawX));
        const expectedAnchor = { x: anchorX, y: anchorRawY, displayId: primaryDisplay.displayId, geometryVersion: geometry.geometryVersion };
        const anchorTopLeft = { x: Math.round(anchorX - petW / 2), y: Math.round(anchorRawY - petH) };
        const startX = Math.min(workAreaDip.x + workAreaDip.width - petW - 8, Math.max(workAreaDip.x + 8, anchorTopLeft.x - 260));
        const startY = Math.min(workAreaDip.y + workAreaDip.height - petH - 8, Math.max(workAreaDip.y + 8, anchorTopLeft.y - 60));
        const startRect = { x: Math.round(startX), y: Math.round(startY), width: petW, height: petH };
        const placed = await setupPetBounds(startRect);
        await sleep(350);
        await resetStats();
        await setCapture({ captureWrites: true, captureStacks: true });
        let activation = await fgHelper.activateOwn(mainInfo.hwnd);
        await sleep(220);
        let fgBeforeCmd = win32.fg();
        if (fgBeforeCmd !== mainInfo.hwnd) {
          activation = await fgHelper.activateOwn(mainInfo.hwnd);
          await sleep(200);
          fgBeforeCmd = win32.fg();
        }
        if (fgBeforeCmd !== mainInfo.hwnd) {
          interruptions.push({ attempt, reason: 'fixture-activation-failed', activation, fgDigest: digestHandle(fgBeforeCmd) });
          continue;
        }
        const res = await startApproach({ target, candidates: cands, roamingAllowed: true });
        const tGo = Date.now();
        const trace = [];
        let lastKey = null;
        let finalEvent = null;
        let foregroundReassertions = 0;
        let productForegroundSeen = false;
        const externalForegroundDigests = new Set();
        const deadline = Date.now() + 35_000;
        while (Date.now() < deadline) {
          const loopNow = Date.now();
          const fgNow = win32.fg();
          if (fgNow !== mainInfo.hwnd) {
            const kind = fgNow === petHwndRaw ? 'pet' : 'other';
            if (kind === 'pet') productForegroundSeen = true;
            else {
              externalForegroundDigests.add(digestHandle(fgNow));
              if (foregroundReassertions < 30) {
                foregroundReassertions += 1;
                await fgHelper.activateOwn(mainInfo.hwnd);
              }
            }
          }
          const ev = await mainEvent().catch(() => null);
          const t = loopNow - tGo;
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
          if (phase === 'indicating' && ev?.snapshot?.indication) { finalEvent = ev; break; }
          if (phase === 'stopped' || phase === 'looking') { finalEvent = ev; break; }
          await sleep(70);
        }
        const finalSnap = finalEvent?.snapshot ?? null;
        const phaseIndicating = finalSnap?.phase === 'indicating' && Boolean(finalSnap?.indication);
        const foregroundSummary = {
          activation,
          fgBeforeCommandDigest: digestHandle(fgBeforeCmd),
          fixtureForegroundBefore: fgBeforeCmd === mainInfo.hwnd,
          foregroundReassertions,
          externalForegroundDigests: [...externalForegroundDigests],
          productForegroundSeen,
          fgAfterIndicationDigest: digestHandle(win32.fg()),
        };
        if (!phaseIndicating) {
          const stopReason = finalSnap?.stopReason ?? null;
          const attemptSummary = {
            attempt, targetId: target.targetId, stopReason, trace,
            foreground: foregroundSummary, finalEvent: summarizeEvent(finalEvent),
            command: { status: res.status, ok: res.json?.ok ?? false, error: res.error ?? null },
            expectedAnchor, anchorTopLeft, startRect,
          };
          if (EXTERNAL_INTERRUPT_REASONS.has(String(stopReason ?? '')) && attempt < 3) {
            interruptions.push(attemptSummary);
            continue;
          }
          lastFailure = { reason: `真实 approach 未进入 indicating（stopReason=${stopReason}，attempt=${attempt}）`, ...attemptSummary };
          break;
        }
        success = {
          attempt, target, cands, trace, finalEvent, finalSnap, foregroundSummary,
          expectedAnchor, anchorTopLeft, startRect, placed, res,
        };
        break;
      }
      if (!success) {
        return {
          status: interruptions.length ? 'UNCOVERED' : 'FAIL',
          details: {
            reason: interruptions.length
              ? '连续受外部只读信号/宿主交互中断，未完成 indicating 候选确认验证；不放宽断言'
              : '真实 approach 未进入 indicating',
            lastFailure, interruptions,
          },
        };
      }
      const { target, finalSnap, trace, foregroundSummary, expectedAnchor, anchorTopLeft, startRect, attempt, res } = success;
      const sessionKey = `${finalSnap?.sessionId ?? ''}:${finalSnap?.epoch ?? ''}`;
      const promptWait = await waitDom((d) => Boolean(d.prompt) && d.present === true &&
        (d.prompt.candidates ?? []).length === 2, 3500, 'indicating-prompt');
      const domPre = promptWait.dom;
      const preFocus = await petWindowFocused();
      const preActive = await activeElementNow();
      const fgBeforeClickRaw = win32.fg();
      const boundsBeforeClick = await petBoundsNow();
      const fixtureClicksBefore = readClickLogCount(clickLogPath);
      const mainBeforeClick = await mainEvent();
      const selectClick = await clickPetButton('pet-target-candidate-cand-b');
      const selectedWait = await waitDom((d) => {
        const cands = d.prompt?.candidates ?? [];
        const confirm = d.prompt?.buttons?.find((b) => b.testid === 'pet-target-confirm');
        return cands.some((c) => c.testid === 'pet-target-candidate-cand-b' && c.selected) &&
          cands.filter((c) => c.selected).length === 1 && confirm?.disabled === false;
      }, 2500, 'indicating-selected');
      const domSelected = selectedWait.dom;
      await resetStats();
      await setCapture({ captureWrites: true, captureStacks: true });
      const clickAt = Date.now();
      const confirmClick = await clickPetButton('pet-target-confirm');
      const promptGone = await waitDom((d) => !d.prompt, 2500, 'indicating-prompt-gone');
      await sleep(550);
      const domAfter = await inspectIndicatorDom();
      const mainAfter = await mainEvent();
      const statsAfter = await readStats();
      const boundsAfter = await petBoundsNow();
      const fixtureClicksAfter = readClickLogCount(clickLogPath);
      const fgAfterRaw = win32.fg();
      const focusAfter = await petWindowFocused();
      const activeAfter = await activeElementNow();
      const fgRecord = pushForegroundRecord('indicating-confirm', {
        beforeKind: classifyFg(fgBeforeClickRaw), afterKind: classifyFg(fgAfterRaw),
        beforeRaw: fgBeforeClickRaw, afterRaw: fgAfterRaw,
        petFocusedBefore: preFocus?.focused ?? null, petFocusedAfter: focusAfter?.focused ?? null,
        activeElementBefore: preActive, activeElementAfter: activeAfter,
      });
      foregroundRecords.push(fgRecord);
      const clearOut = await clearApproach('indicating-postconfirm-clear');
      await sleep(420);
      const domAfterClear = await inspectIndicatorDom();
      const mainAfterClear = await mainEvent();
      const statsSummary = summarizeStats(statsAfter);
      const mainUnchanged = Boolean(mainBeforeClick && mainAfter &&
        mainAfter.generation === mainBeforeClick.generation &&
        mainAfter.snapshot?.phase === 'indicating' &&
        mainAfter.snapshot?.sessionId === mainBeforeClick.snapshot?.sessionId &&
        mainAfter.snapshot?.indication &&
        mainAfter.snapshot?.target?.targetId === target.targetId);
      const zeroWritesAfterClick = Boolean(statsAfter?.stats &&
        statsAfter.stats.productCount === 0 && statsAfter.stats.setPositionCount === 0 &&
        statsAfter.stats.outsideArbiter === 0 && (statsAfter.writes?.length ?? 0) === 0);
      const checks = {
        commandOk: res.status === 200 && res.json?.ok === true,
        realApproachReachedIndicating: finalSnap?.phase === 'indicating' && Boolean(finalSnap?.indication) &&
          finalSnap?.indication?.targetId === target.targetId,
        candidatesPresentInIndicatingDom: Boolean(domPre?.prompt) &&
          domPre.prompt.session === sessionKey && domPre.prompt.requiresSelection === 'true' &&
          (domPre.prompt.candidates ?? []).length === 2 &&
          domPre.prompt.candidates.every((c) => c.selected === false) &&
          domPre.prompt.buttons.find((b) => b.testid === 'pet-target-confirm')?.disabled === true,
        selectCandidateCdp: selectClick.clickDelivered === true && selectedWait.ok === true &&
          domSelected?.prompt?.title === ZH.ambiguousPromptTitle,
        confirmCdpDelivered: confirmClick.clickDelivered === true,
        promptHiddenAfterConfirm: promptGone.ok === true && domAfter?.prompt === null,
        layerRemainsUncertain: domAfter?.present === true && domAfter.layer?.session === sessionKey &&
          domAfter.layer?.tone === 'uncertain' && domAfter.label === ZH.uncertainOverlayLabel,
        mainEventUnchanged: mainUnchanged,
        zeroWritesAfterConfirm: zeroWritesAfterClick,
        boundsFrozen: sameRect(boundsBeforeClick, boundsAfter, 0.5),
        fixtureNotClickedByCdp: fixtureClicksAfter === fixtureClicksBefore,
        foregroundUnchangedIfFixtureForeground: fgRecord.fixtureForegroundBefore
          ? fgRecord.fgUnchanged && fgRecord.petFocusedStayedFalse : true,
        activeElementNotPromptButton: fgRecord.activeElementNotPromptButton === true,
        postConfirmClearOk: clearOut.domGone === true && clearOut.stopReason === 'cleared' &&
          domAfterClear?.present === false && domAfterClear?.prompt === null &&
          mainAfterClear?.snapshot?.phase === 'stopped' && mainAfterClear?.snapshot?.sessionId === null,
        noProductForegroundSteal: foregroundSummary.productForegroundSeen === false &&
          fgRecord.afterKind !== 'pet',
      };
      const details = {
        checks, attempts: attempt, sessionKey, targetRect: roundRect(lastArtifacts.primaryDipRect),
        expectedAnchor, anchorTopLeft, startRect,
        trace,
        foreground: { ...foregroundSummary, afterClick: fgRecord },
        preClick: {
          mainEvent: summarizeEvent(mainBeforeClick),
          dom: { present: domPre?.present, layer: domPre?.layer, label: domPre?.label, prompt: domPre?.prompt },
        },
        selectCandidate: { ok: selectClick.ok, clickDelivered: selectClick.clickDelivered, info: selectClick.info ?? null },
        confirmClick: { ok: confirmClick.ok, clickDelivered: confirmClick.clickDelivered, info: confirmClick.info ?? null, atMs: clickAt },
        afterConfirm: {
          dom: { present: domAfter?.present, layer: domAfter?.layer, label: domAfter?.label, prompt: domAfter?.prompt, pointerAllNone: domAfter?.pointerAllNone },
          main: { phase: mainAfter?.snapshot?.phase ?? null, generation: mainAfter?.generation ?? null, sessionId: mainAfter?.snapshot?.sessionId ?? null },
          stats: statsSummary,
          bounds: boundsAfter,
          fixtureClicks: { before: fixtureClicksBefore, after: fixtureClicksAfter },
          foreground: fgRecord,
        },
        postConfirmClear: {
          ...clearOut,
          domAfterWait: { present: domAfterClear?.present, prompt: domAfterClear?.prompt ?? null },
          mainAfterWait: { phase: mainAfterClear?.snapshot?.phase ?? null, sessionId: mainAfterClear?.snapshot?.sessionId ?? null },
        },
        confirmedInterpretationNote: 'indicating 相位 CDP 点击确认：目标指示视图保持（高亮层仍在且为选中候选的不确定色调），本地 confirmed 隐藏提示；主进程 controlApproach confirm 对 indicating 返回 true 且不发新事件、不移动、不点击目标应用。',
      };
      observations.indicatingConfirm = details;
      return { status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL', details };
    });

    // ── 9) 工作/会议信号不误弹（工装 SSE 快照 + 真实 PetStage 门控） ─────────
    let workStreamPatched = false;
    await step('work-meeting-signals-no-false-popup', async () => {
      await clearApproach('work-preclear');
      await installWorkStreamPatch();
      workStreamPatched = true;
      workStateKey = 'idle';
      await reloadPetPage();
      const workReady = await waitWorkController(8000);
      await sleep(300);
      const idleDeliver = await pushWorkSnapshot('idle');
      await sleep(500);
      const fresh = await buildArtifacts();
      const bgIdle = await injectSyntheticLooking({ origin: 'background', target: fresh.makeVerified('v79-t63-bg-idle'), sessionId: 'v79-t63-bg-idle' });
      const bgIdleWait = await waitDom((d) => d.present === true && Boolean(d.prompt), 2500, 'bg-idle-visible');
      const bgIdleDom = bgIdleWait.dom;
      const pageEventsIdle = await readPageEvents();
      // 动态切到 meeting：同一 background 事件应被门控隐藏（不误弹）
      workStateKey = 'meeting';
      const meetingDeliver = await pushWorkSnapshot('meeting');
      await sleep(500);
      const bgHiddenDom = await inspectIndicatorDom();
      const meetingEv = await injectSyntheticLooking({ origin: 'user-request', target: fresh.makeVerified('v79-t63-ur-meeting'), sessionId: 'v79-t63-ur-meeting' });
      const urMeetingWait = await waitDom((d) => d.present === true && Boolean(d.prompt), 2500, 'ur-meeting-visible');
      const urMeetingDom = urMeetingWait.dom;
      await injectSyntheticStop('v79-t63-ur-meeting');
      await waitDom((d) => !d.present && !d.prompt, 2500, 'ur-meeting-stopped');
      // 切到 working（task running executing）：新 background 隐藏；user-request 可见
      workStateKey = 'working';
      const workingDeliver = await pushWorkSnapshot('working');
      await sleep(500);
      const bgWorking = await injectSyntheticLooking({ origin: 'background', target: fresh.makeVerified('v79-t63-bg-working'), sessionId: 'v79-t63-bg-working' });
      await sleep(600);
      const bgWorkingDom = await inspectIndicatorDom();
      const urWorking = await injectSyntheticLooking({ origin: 'user-request', target: fresh.makeVerified('v79-t63-ur-working'), sessionId: 'v79-t63-ur-working' });
      const urWorkingWait = await waitDom((d) => d.present === true && Boolean(d.prompt), 2500, 'ur-working-visible');
      const urWorkingDom = urWorkingWait.dom;
      await injectSyntheticStop('v79-t63-ur-working');
      await waitDom((d) => !d.present && !d.prompt, 2500, 'ur-working-stopped');
      // 恢复 idle：background 重新可见
      workStateKey = 'idle';
      const idleDeliver2 = await pushWorkSnapshot('idle');
      await sleep(500);
      const bgIdle2 = await injectSyntheticLooking({ origin: 'background', target: fresh.makeVerified('v79-t63-bg-idle2'), sessionId: 'v79-t63-bg-idle2' });
      const bgIdle2Wait = await waitDom((d) => d.present === true && Boolean(d.prompt), 2500, 'bg-idle2-visible');
      const bgIdle2Dom = bgIdle2Wait.dom;
      await injectSyntheticStop('v79-t63-bg-idle2');
      await waitDom((d) => !d.present && !d.prompt, 2500, 'bg-idle2-stopped');
      const mainAfterSynthetic = await mainEvent();
      const checks = {
        workSignalStreamDelivered: workReady.ok === true && idleDeliver.ok && meetingDeliver.ok &&
          workingDeliver.ok && idleDeliver2.ok && bgIdle.ok && bgWorking.ok && bgIdle2.ok && meetingEv.ok && urWorking.ok,
        idleBackgroundVisibleBaseline: bgIdleWait.ok === true && bgIdleDom?.prompt?.title === ZH.promptTitle &&
          bgIdleDom?.layer?.tone === 'confident' && bgIdleDom?.label === ZH.overlayLabel &&
          pageEventsIdle.some((e) => e.origin === 'background' && e.sessionId === 'v79-t63-bg-idle'),
        meetingGatesBackgroundDynamically: bgHiddenDom?.present === false && bgHiddenDom?.prompt === null,
        meetingDoesNotBlockUserRequest: urMeetingWait.ok === true && urMeetingDom?.present === true && Boolean(urMeetingDom?.prompt),
        workingGatesBackground: bgWorkingDom?.present === false && bgWorkingDom?.prompt === null,
        workingDoesNotBlockUserRequest: urWorkingWait.ok === true && urWorkingDom?.present === true && Boolean(urWorkingDom?.prompt),
        idleRestoresBackgroundVisible: bgIdle2Wait.ok === true && bgIdle2Dom?.present === true && Boolean(bgIdle2Dom?.prompt),
        noRealMainSessionMutatedBySynthetic: !mainAfterSynthetic ||
          ['stopped', 'idle'].includes(String(mainAfterSynthetic.snapshot?.phase ?? '')),
      };
      const details = {
        checks, workReady,
        workPushes: workPushes.map((r) => ({ at: r.at, seq: r.seq, kind: r.kind })),
        deliveries: { idle: idleDeliver, meeting: meetingDeliver, working: workingDeliver, idle2: idleDeliver2 },
        syntheticEvents: { bgIdle: bgIdle.event, meetingUserRequest: meetingEv.event, bgWorking: bgWorking.event, workingUserRequest: urWorking.event, bgIdle2: bgIdle2.event },
        domSamples: {
          bgIdle: { present: bgIdleDom?.present, layer: bgIdleDom?.layer, label: bgIdleDom?.label, title: bgIdleDom?.prompt?.title ?? null },
          afterMeetingBgHidden: { present: bgHiddenDom?.present, prompt: bgHiddenDom?.prompt ?? null },
          urMeeting: { present: urMeetingDom?.present, layer: urMeetingDom?.layer, title: urMeetingDom?.prompt?.title ?? null },
          bgWorkingHidden: { present: bgWorkingDom?.present, prompt: bgWorkingDom?.prompt ?? null },
          urWorking: { present: urWorkingDom?.present, layer: urWorkingDom?.layer, title: urWorkingDom?.prompt?.title ?? null },
          bgIdle2: { present: bgIdle2Dom?.present, layer: bgIdle2Dom?.layer, title: bgIdle2Dom?.prompt?.title ?? null },
        },
        injectionNote: '工作信号 SSE 由工装 page.addInitScript 在 fetch 边界提供持续 ReadableStream 并推送真实 SSE 帧（真实 useWorkSignals consume 解析 + PetStage meeting/busy 门控）；background/user-request approach 事件由隔离主进程向 pet 窗口注入合法只读事件（parsePetApproachEvent + PetStage 消费），生产无 meeting 工作信号写入入口，未改产品代码、未伪造外部 provider 信号。',
      };
      observations.workMeetingSignals = details;
      return { status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL', details };
    });

    // ── 10) 显式 origin 门控：meeting 下 background 隐藏 / user-request 可见（含真实会话） ──
    await step('explicit-origin-user-request-gate', async () => {
      if (!workStreamPatched) return { status: 'UNCOVERED', details: { reason: '工作信号 fetch 边界流未安装（上一步未完成）' } };
      await clearApproach('origin-preclear');
      const fresh = await buildArtifacts();
      // 确保处于 meeting 状态
      if (workStateKey !== 'meeting') {
        workStateKey = 'meeting';
        await pushWorkSnapshot('meeting');
        await sleep(500);
      }
      const bg = await injectSyntheticLooking({ origin: 'background', target: fresh.makeVerified('v79-t63-origin-bg-meeting'), sessionId: 'v79-t63-origin-bg-meeting' });
      await sleep(550);
      const bgDom = await inspectIndicatorDom();
      const ur = await injectSyntheticLooking({ origin: 'user-request', target: fresh.makeVerified('v79-t63-origin-ur-meeting'), sessionId: 'v79-t63-origin-ur-meeting' });
      const urWait = await waitDom((d) => d.present === true && Boolean(d.prompt), 2500, 'origin-ur-visible');
      const urDom = urWait.dom;
      const urTitle = urDom?.prompt?.title ?? null;
      await injectSyntheticStop('v79-t63-origin-ur-meeting');
      await waitDom((d) => !d.present && !d.prompt, 2500, 'origin-ur-stopped');
      // 真实 /pet/command 会话（origin=user-request）在 meeting 工作信号下仍可见
      const realTarget = fresh.makeVerified('v79-t63-origin-real-meeting');
      const resReal = await startApproach({ target: realTarget, roamingAllowed: false });
      const realLooking = await waitLooking(realTarget.targetId);
      const realDomWait = await waitDom((d) => d.present === true && Boolean(d.prompt), 2500, 'origin-real-visible');
      const realDom = realDomWait.dom;
      const clearReal = await clearApproach('origin-real-clear');
      const realSessionKey = `${realLooking.snapshot?.sessionId ?? ''}:${realLooking.snapshot?.epoch ?? ''}`;
      // 恢复 idle 以便后续 i18n
      workStateKey = 'idle';
      await pushWorkSnapshot('idle');
      await sleep(450);
      const checks = {
        backgroundHiddenUnderMeeting: bgDom?.present === false && bgDom?.prompt === null,
        syntheticUserRequestVisibleUnderMeeting: urWait.ok === true && urDom?.present === true &&
          Boolean(urDom?.prompt) && urTitle === ZH.promptTitle && urDom?.layer?.tone === 'confident',
        realUserRequestSessionVisibleUnderMeeting: resReal.status === 200 && resReal.json?.ok === true &&
          realLooking.origin === 'user-request' &&
          realDomWait.ok === true && realDom?.present === true && Boolean(realDom?.prompt) &&
          realDom?.prompt?.session === realSessionKey && realDom?.prompt?.title === ZH.promptTitle,
        realSessionCleared: clearReal.domGone === true && clearReal.stopReason === 'cleared',
        syntheticInjectionDelivered: bg.ok === true && ur.ok === true,
      };
      const details = {
        checks,
        backgroundEvent: bg.event,
        userRequestEvent: ur.event,
        dom: {
          backgroundHidden: { present: bgDom?.present, prompt: bgDom?.prompt ?? null },
          syntheticUserRequest: { present: urDom?.present, layer: urDom?.layer, label: urDom?.label, prompt: urDom?.prompt ?? null },
          realUserRequest: { present: realDom?.present, layer: realDom?.layer, label: realDom?.label, prompt: realDom?.prompt ?? null },
        },
        realSession: { command: { status: resReal.status, ok: resReal.json?.ok ?? false }, event: summarizeEvent(realLooking), clearOut: clearReal },
        note: '真实 /pet/command 会话由 PetManager 固定 user-request；background 门控经隔离主进程发送合法只读事件注入，生产主进程当前无 background 外部入口，此处用于验证 web 显式 origin 门控。',
      };
      observations.explicitOrigin = details;
      return { status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL', details };
    });

    // ── 11) zh/en i18n：真实设置切换 + reload + DOM 文案 ────────────────────
    await step('i18n-zh-en-indicator-copy', async () => {
      await clearApproach('i18n-preclear');
      const enPut = await putLanguage('en-US');
      if (!enPut.ok) return { status: 'FAIL', details: { reason: '隔离 /api/settings 切换 en-US 失败', enPut } };
      await reloadPetPage();
      const enLangWait = await waitHtmlLang('en-US', 5000);
      const freshEn = await buildArtifacts();
      const nowEn = Date.now();
      const emptyTargetEn = makeTarget({
        targetId: 'v79-t63-i18n-empty-en', rect: freshEn.primaryDipRect, display: primaryDisplay,
        observedAt: nowEn, expiresAt: nowEn + 60_000, verificationState: 'needs_confirmation',
        actionable: false, confidence: 0.5, providerIdentity: freshEn.providerIdentity,
      });
      const resEnEmpty = await startApproach({ target: emptyTargetEn, roamingAllowed: false });
      await waitLooking(emptyTargetEn.targetId);
      const enEmptyWait = await waitDom((d) => Boolean(d.prompt) && d.prompt.title === EN.candidatesUnavailableTitle, 3500, 'i18n-en-empty');
      const enEmptyDom = enEmptyWait.dom;
      const enEmptyClear = await clearApproach('i18n-en-empty-clear');
      const enMultiTarget = makeTarget({
        targetId: 'v79-t63-i18n-multi-en', rect: freshEn.primaryDipRect, display: primaryDisplay,
        observedAt: Date.now(), expiresAt: Date.now() + 60_000, verificationState: 'needs_confirmation',
        actionable: false, confidence: 0.5, providerIdentity: freshEn.providerIdentity,
      });
      const enMultiCands = freshEn.candidates('v79-t63-i18n-multi-en');
      const resEnMulti = await startApproach({ target: enMultiTarget, candidates: enMultiCands, roamingAllowed: false });
      await waitLooking(enMultiTarget.targetId);
      const enMultiWait = await waitDom((d) => Boolean(d.prompt) && d.prompt.title === EN.ambiguousPromptTitle &&
        (d.prompt.candidates ?? []).length === 2, 3500, 'i18n-en-multi');
      const enMultiDom = enMultiWait.dom;
      const enMultiClear = await clearApproach('i18n-en-multi-clear');
      const zhPut = await putLanguage('zh-CN');
      const zhHook = await reloadPetPage();
      const zhLangWait = await waitHtmlLang('zh-CN', 5000);
      const freshZh = await buildArtifacts();
      const nowZh = Date.now();
      const emptyTargetZh = makeTarget({
        targetId: 'v79-t63-i18n-empty-zh', rect: freshZh.primaryDipRect, display: primaryDisplay,
        observedAt: nowZh, expiresAt: nowZh + 60_000, verificationState: 'needs_confirmation',
        actionable: false, confidence: 0.5, providerIdentity: freshZh.providerIdentity,
      });
      const resZhEmpty = await startApproach({ target: emptyTargetZh, roamingAllowed: false });
      await waitLooking(emptyTargetZh.targetId);
      const zhEmptyWait = await waitDom((d) => Boolean(d.prompt) && d.prompt.title === ZH.candidatesUnavailableTitle, 3500, 'i18n-zh-empty');
      const zhEmptyDom = zhEmptyWait.dom;
      const zhEmptyClear = await clearApproach('i18n-zh-empty-clear');
      const enButtons = enEmptyDom?.prompt?.buttons ?? [];
      const enMultiButtons = enMultiDom?.prompt?.buttons ?? [];
      const zhButtons = zhEmptyDom?.prompt?.buttons ?? [];
      const buttonLabel = (list, id) => list.find((b) => b.testid === id)?.label ?? null;
      const checks = {
        enSettingsApplied: enPut.ok === true && enPut.savedLanguage === 'en-US',
        enReloadLang: enLangWait.ok === true,
        enEmptyCopy: enEmptyWait.ok === true &&
          enEmptyDom?.prompt?.title === EN.candidatesUnavailableTitle &&
          enEmptyDom?.prompt?.hint === EN.candidatesUnavailableHint &&
          enEmptyDom?.prompt?.ariaLabel === EN.promptAriaLabel &&
          enEmptyDom?.label === EN.uncertainOverlayLabel &&
          buttonLabel(enButtons, 'pet-target-confirm') === EN.confirmLabel &&
          buttonLabel(enButtons, 'pet-target-reselect') === EN.reselectLabel &&
          buttonLabel(enButtons, 'pet-target-cancel') === EN.cancelLabel,
        enMultiCopy: enMultiWait.ok === true &&
          enMultiDom?.prompt?.hint === EN.uncertainHint &&
          buttonLabel(enMultiButtons, 'pet-target-confirm') === EN.confirmLabel &&
          enMultiDom?.prompt?.title === EN.ambiguousPromptTitle,
        enSessionsCleared: enEmptyClear.domGone === true && enMultiClear.domGone === true,
        zhRestored: zhPut.ok === true && zhPut.savedLanguage === 'zh-CN' && zhLangWait.ok === true && zhHook.hasStageRoot === true,
        zhEmptyCopy: zhEmptyWait.ok === true &&
          zhEmptyDom?.prompt?.title === ZH.candidatesUnavailableTitle &&
          zhEmptyDom?.prompt?.hint === ZH.candidatesUnavailableHint &&
          zhEmptyDom?.prompt?.ariaLabel === ZH.promptAriaLabel &&
          zhEmptyDom?.label === ZH.uncertainOverlayLabel &&
          buttonLabel(zhButtons, 'pet-target-confirm') === ZH.confirmLabel &&
          buttonLabel(zhButtons, 'pet-target-reselect') === ZH.reselectLabel &&
          buttonLabel(zhButtons, 'pet-target-cancel') === ZH.cancelLabel,
        zhSessionCleared: zhEmptyClear.domGone === true,
        commandsOk: resEnEmpty.status === 200 && resEnMulti.status === 200 && resZhEmpty.status === 200,
      };
      const details = {
        checks,
        languageSwitches: settingsSwitches,
        htmlLang: { en: enLangWait.last, enWaitOk: enLangWait.ok, zh: zhLangWait.last, zhWaitOk: zhLangWait.ok },
        enEmpty: { prompt: enEmptyDom?.prompt ?? null, label: enEmptyDom?.label ?? null, layerTone: enEmptyDom?.layer?.tone ?? null },
        enMulti: { prompt: enMultiDom?.prompt ?? null, label: enMultiDom?.label ?? null },
        zhEmpty: { prompt: zhEmptyDom?.prompt ?? null, label: zhEmptyDom?.label ?? null },
        note: '语言切换通过隔离 Next /api/settings PUT（language en-US→zh-CN）并 reload pet 页真实 I18nProvider 水合；未涉及桌面控制通道写路由，测试结束恢复 zh-CN。',
      };
      observations.i18n = details;
      return { status: Object.values(checks).every(Boolean) ? 'PASS' : 'FAIL', details };
    });

    // ── 12) 前台/焦点不拦截与 CDP 输入汇总 ──────────────────────────────────
    await step('indicator-cdp-non-interception-foreground-focus', async () => {
      const qualified = foregroundRecords.filter((r) => r.fixtureForegroundBefore === true);
      if (qualified.length === 0) {
        return {
          status: 'UNCOVERED',
          details: { reason: '未能将自有 fixture 安排为前台（前台锁限制），未对用户应用发送输入解锁', records: foregroundRecords },
        };
      }
      const external = qualified.filter((r) => r.externalForegroundInterference === true);
      const productScoped = qualified.filter((r) => r.externalForegroundInterference !== true);
      if (productScoped.length === 0) {
        return {
          status: 'UNCOVERED',
          details: { reason: '全部合格场景的前台在到达后被外部窗口接管，无法评估产品自身是否保持前台', records: foregroundRecords },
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
        clickTrustedAll: clickEventsLog.length > 0 && clickEventsLog.every((c) => c.clickDelivered === true || c.info?.disabled === true),
        productForegroundSteal: qualified.some((r) => r.afterKind === 'pet'),
      };
      const pass = aggregate.fgUnchangedAll && aggregate.petFocusedStayedFalseAll &&
        aggregate.activeElementUnchangedAll && aggregate.activeElementNotPromptButtonAll &&
        aggregate.clickTrustedAll && aggregate.productForegroundSteal === false;
      observations.foregroundFocus = {
        checks: aggregate,
        records: foregroundRecords,
        cdpClicks: clickEventsLog.map((c) => ({
          testid: c.testid, method: c.method, clickDelivered: c.clickDelivered,
          disabled: c.info?.disabled ?? null, hitInsideButton: c.info?.hitInsideButton ?? null,
          trustedClickCount: (c.clickLog ?? []).filter((e) => e.type === 'click' && e.isTrusted === true).length,
        })),
      };
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          ...aggregate,
          records: foregroundRecords,
          cdpClicks: observations.foregroundFocus.cdpClicks,
          note: 'CDP 点击仅注入 pet 页自身坐标，不向目标应用发送输入；窗口内测试按钮 tabIndex=-1 且 mousedown preventDefault，activeElement 保持非提示按钮。',
        },
      };
    });

    // ── 13) 只读路由与写路由计数 ─────────────────────────────────────────────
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
          webSettingsLanguageSwitches: settingsSwitches.length,
          note: '桌面控制通道仅调用只读 /displays/list、/windows/list、/uia/list；桌宠命令仅 /pet/status 与 /pet/command 白名单；未调用 focus/mouse/keyboard/appLaunch/browser* 写路由。CDP 点击仅注入 pet 页；语言切换仅更新隔离 Next /api/settings（web 设置，不是桌面控制通道路由），结束恢复 zh-CN。',
        },
      };
    });

    finalStats = await readStats();
    observations.writeStats = summarizeStats(finalStats);
    observations.cdpInputCalls = clickEventsLog.map((c) => ({
      testid: c.testid, method: c.method, clickDelivered: c.clickDelivered,
      disabled: c.info?.disabled ?? null, hitInsideButton: c.info?.hitInsideButton ?? null,
    }));
    observations.routeCalls = routeLog;
    observations.workPushes = workPushes.map((r) => ({ at: r.at, seq: r.seq, kind: r.kind }));
    observations.languageSwitches = settingsSwitches;
    observations.rawTiming = rawTiming;

    // ── 14) 清理 ─────────────────────────────────────────────────────────────
    const fixtureCleanup = fixtureMain ? [await closeFixture(fixtureMain, mainInfo, win32)] : [];
    fixtureMain = null;
    const cleanupNow = await cleanupRuntime({
      electron: resourceState?.electron,
      next: resourceState?.next,
      fixtureServer: null,
      ports,
      electronPid: resourceState?.electron?.pid ?? null,
    });
    const fixtureProcessAlive = fixtureCleanup.some((f) => f.aliveAfter === true);
    cleanupNow.fixtureCleanup = fixtureCleanup;
    cleanupNow.fixtureProcessAlive = fixtureProcessAlive;
    cleanupNow.electronProcessAlive = Boolean(cleanupNow.electronProcessAlive || fixtureProcessAlive);
    cleanupNow.electronRootAlive = cleanupNow.steps?.electronClose === 'ok' ? false : null;
    cleanupEvidence = cleanupNow;
    resourceState = null;
    await step('cleanup-resources-released', async () => {
      const checksCleanup = {
        electronCloseOk: cleanupNow.steps?.electronClose === 'ok',
        electronProcessAliveFalse: cleanupNow.electronProcessAlive === false,
        nextStopOk: cleanupNow.steps?.nextStop === 'ok',
        allPortsFree: cleanupNow.allPortsFree === true,
        fixtureProcessAliveFalse: cleanupNow.fixtureProcessAlive === false,
        fixtureClosedByMessage: cleanupNow.fixtureCleanup?.[0]?.closedByMessage === true,
      };
      return { status: Object.values(checksCleanup).every(Boolean) ? 'PASS' : 'FAIL', details: { checks: checksCleanup, cleanup: cleanupNow } };
    });

    notes.push('隔离运行时：独立 Next dev 42358 / Electron CDP 43158 / data 与 userData 均位于 D:/caches/temp/wbfm-v79-task6-indicator；未改 hosts/依赖/ACL/系统环境；沿用复制 Electron 二进制到隔离临时目录启动。');
    notes.push('只读边界：桌面控制通道只调用 /displays/list、/windows/list、/uia/list；桌宠命令仅 /pet/status 与 /pet/command 白名单（真实 pet Bearer）；未调用任何写/激活/输入路由；CDP Input.dispatchMouseEvent 仅注入 pet 窗口自身页面坐标真点击（isTrusted），不向目标应用发送输入。');
    notes.push('候选与阶段：多义/空候选均通过真实 /pet/command approach set 携带调用方严格候选契约进入主进程；候选由真实自有 WPF fixture 的 Duplicate Action A/B 元素 rect/身份构成；非法候选（actionable=true/额外字段/超过 8 个）由真实 /pet/command 422 拒绝，重复 candidateId/窗口身份不一致整组丢弃 fail-closed 不伪造。');
    notes.push('工作/会议信号：隔离页面通过工装 addInitScript 在 fetch 边界提供持续 ReadableStream 并推送真实 SSE 帧（真实 useWorkSignals SSE 解析 + PetStage meetingWorkActive/workView busy 门控），因生产无 meeting 工作信号写入入口；background/user-request 门控由隔离主进程向 pet 窗口发送合法只读事件注入（真实 parsePetApproachEvent + PetStage 消费），并叠加真实 /pet/command user-request 会话；未改产品代码/未伪造外部 provider 信号。');
    notes.push('i18n：通过隔离 Next /api/settings PUT 切换 en-US → zh-CN 并 reload pet 页，真实 I18nProvider 水合与 indicator 文案切换；测试后恢复 zh-CN；该设置更新不是桌面控制通道写路由。');
    notes.push('旧 generation/旧 Promise：真机校验旧会话停止后 DOM/坐标点击不复活、新会话选中/确认状态不泄漏、主进程 generation 单调；旧 generation/旧会话待决 Promise 清理由 web 定向测试 target-indicator-hook.test.tsx 同基线回归。');
    notes.push('Next dev 开发指示器浮层（nextjs-portal，Next dev-only，生产构建不存在）在隔离 pet 页被工装设置为 display:none/pointer-events:none，避免其覆盖/拦截 CDP 点击；不修改产品代码与生产构建行为，portal 初始矩形记录在 observations.petWindow.page.devPortals。');
    notes.push('TTL 清理测点取 TTL=1200ms：早于外部只读信号监控首轮只读 UIA 复核（1500ms 起；PowerShell UIA 枚举整棵桌宠 Electron 窗口时会短暂停顿渲染线程），避免只读复核干扰 TTL 视觉清理计时；真实目标过期停止（target-expired/expired）与渲染层提示/高亮清理、旧 generation 不复活均已实测。');
    notes.push('证据仅保留合成 fixture 名称、矩形/代际/计数、CDP 点击摘要与句柄/PID/token 摘要；未保存原始 HWND、PID、pet token 或本地路径；脱敏扫描结果见 redaction。');

    const failures = checks.filter((c) => c.status === 'FAIL');
    const uncovered = checks.filter((c) => c.status === 'UNCOVERED');
    const blocked = checks.filter((c) => c.status === 'BLOCKED');
    const evidence = {
      schema: '7.9-task6-indicator-matrix-evidence-v1',
      task: 'v7.9 Task 6 T6-3',
      capturedAt: new Date().toISOString(),
      startedAt,
      script: 'scripts/avatar/v79-task6-indicator-matrix.mjs',
      fixtureScript: 'scripts/avatar/v79-task2-uia-fixture.ps1',
      runCommand: 'node scripts/avatar/v79-task6-indicator-matrix.mjs',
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
        dataRootLabel: 'D:/caches/temp/wbfm-v79-task6-indicator/data',
        rawDirLabel: 'D:/caches/temp/wbfm-v79-task6-indicator',
        desktopDistNote: '由本轮运行前 pnpm --filter @wbfm/shared build 与 pnpm --filter @wbfm/desktop build 更新的 ignored dist',
      },
      ports: { nextDev: DEV_PORT, electronDebug: DEBUG_PORT },
      isolation: {
        dataRootLabel: 'D:/caches/temp/wbfm-v79-task6-indicator/data',
        userDataLabel: 'D:/caches/temp/wbfm-v79-task6-indicator/user-data',
        rawDirLabel: 'D:/caches/temp/wbfm-v79-task6-indicator',
        tempElectronCopyDirLabel: 'D:/caches/temp/wbfm-v79-task6-indicator/electron-dist',
        hostResolverRulesUsed: false,
        hostsOrEnvModified: false,
        aclOrDepsModified: false,
        petEndpointTokenRedacted: true,
        launchMode: 'direct (no WBFM_SANDBOX_HOST; isolated cwd rawDir)',
      },
      observations,
      cleanup: cleanupEvidence,
      failures,
      uncovered,
      blockers: [],
      findings,
      notes,
    };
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
        found = new RegExp(`(^|[^0-9])${String(item.value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^0-9]|$)`).test(preRedactionJson);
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
    await writeFile(path.join(rawDir, 'task6-indicator-raw-details.json'), `${JSON.stringify({ checks, observations }, null, 2)}\n`, 'utf8');
    await mkdir(path.dirname(outPath), { recursive: true });
    await writeFile(outPath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify({
      outPath, passed: evidence.passed, status: evidence.status, summary: evidence.summary,
      failures: evidence.failures.map((f) => ({ id: f.id, error: f.error ?? null })),
      uncovered: evidence.uncovered.map((u) => u.id),
      redaction: { passed: redaction.passed, rawFindings: rawChecks.filter((r) => r.present) },
      cleanup: cleanupEvidence,
    }, null, 2));
    if (evidence.failures.length) process.exitCode = 1;
  } catch (error) {
    const message = sanitizeError(error);
    findings.push({ stage: 'task6-t3-run', severity: 'blocker', message });
    const cleanupNow = await (async () => {
      if (fixtureMain) {
        try { await closeFixture(fixtureMain, mainInfo, win32); } catch { /* ignore */ }
        fixtureMain = null;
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
      schema: '7.9-task6-indicator-matrix-evidence-v1',
      task: 'v7.9 Task 6 T6-3',
      capturedAt: new Date().toISOString(),
      startedAt,
      script: 'scripts/avatar/v79-task6-indicator-matrix.mjs',
      fixtureScript: 'scripts/avatar/v79-task2-uia-fixture.ps1',
      runCommand: 'node scripts/avatar/v79-task6-indicator-matrix.mjs',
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
        os: os.platform(), osRelease: os.release(), node: process.version,
        electron: null, fixtureKind: 'powershell-wpf-standard-controls',
        fixtureTitleSynthetic: MAIN_TITLE, modelId: MODEL_ID,
        dataRootLabel: 'D:/caches/temp/wbfm-v79-task6-indicator/data',
        rawDirLabel: 'D:/caches/temp/wbfm-v79-task6-indicator',
      },
      ports: { nextDev: DEV_PORT, electronDebug: DEBUG_PORT },
      observations,
      cleanup: cleanupNow,
      failures,
      uncovered,
      blockers: [{ stage: 'task6-t3-run', message }],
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
  console.error('[v79-t6-t3] fatal:', sanitizeError(error));
  process.exitCode = 1;
});
