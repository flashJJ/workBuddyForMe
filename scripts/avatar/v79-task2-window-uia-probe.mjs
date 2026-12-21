#!/usr/bin/env node
/**
 * v7.9 Task 2 只读窗口/UIA 真机探针（独立隔离流程，串行于 Task 4 之后运行）。
 * 只调用只读控制通道路由：/displays/list、/windows/list、/uia/list（精确 HWND）。
 * 不调用 focus/window_focus/click/type/open/appLaunch；不启动或激活记事本/用户应用；
 * 不移动/覆盖用户窗口；不保存其他应用的标题/进程名等隐私信息（仅聚合与哈希摘要）。
 *
 * 用法：
 *   node scripts/avatar/v79-task2-window-uia-probe.mjs
 *     [--out=docs/plan/archive/v7/v7.9/evidence/task2-window-uia-probe-20261218.json]
 *     [--raw-dir=D:/caches/temp/wbfm-v79-task2]
 */
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import {
  ELECTRON_EXE, cleanupRuntime, channelPost, launchIsolatedElectron, parseCliArgs,
  prepareIsolatedData, requirePortsFree, round, sanitizeError, sleep, startNextDev, waitForDiscovery,
} from './v79-isolated-runtime.mjs';

const DEV_PORT = 42348;
const DEBUG_PORT = 43148;
const DEFAULT_RAW_DIR = 'D:/caches/temp/wbfm-v79-task2';
const DEFAULT_OUT = 'docs/plan/archive/v7/v7.9/evidence/task2-window-uia-probe-20261218.json';

function digestHandle(handle) {
  if (!handle) return null;
  return `hwnd:${createHash('sha256').update(String(handle)).digest('hex').slice(0, 12)}`;
}

function parseArgs(argv) {
  return parseCliArgs(argv, { out: DEFAULT_OUT, rawDir: DEFAULT_RAW_DIR });
}

async function ownWindows(app) {
  return app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((win) => {
    const buf = win.getNativeWindowHandle();
    const hwnd = buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0);
    let urlPath = '';
    try { urlPath = new URL(win.webContents.getURL()).pathname; } catch { /* ignore */ }
    return {
      id: win.id,
      handle: hwnd > 0 ? String(hwnd) : '',
      visible: win.isVisible(),
      minimized: win.isMinimized(),
      focused: win.isFocused(),
      bounds: win.getBounds(),
      contentBounds: win.getContentBounds(),
      urlPath,
      urlKind: (() => {
        try {
          const u = new URL(win.webContents.getURL());
          return u.protocol === 'http:' ? `http:${u.pathname}` : u.protocol;
        } catch { return ''; }
      })(),
    };
  }));
}

async function waitForOwnTargetWindow(app, devUrl, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const list = await ownWindows(app).catch(() => []);
    const withHandle = list.filter((w) => w.handle);
    const preferred = withHandle.find((w) => w.visible && !w.minimized && w.urlKind.startsWith('http:')) ??
      withHandle.find((w) => w.visible && !w.minimized) ?? withHandle[0] ?? null;
    if (preferred) return { windows: list, target: preferred };
    if (Date.now() > deadline) throw new Error(`等待隔离应用自身窗口超时（devUrl=${devUrl}）`);
    await sleep(300);
  }
}

function ownWindowSnapshot(win) {
  if (!win) return null;
  return {
    windowId: win.id,
    handleDigest: digestHandle(win.handle),
    visible: win.visible,
    minimized: win.minimized,
    focused: win.focused,
    bounds: win.bounds,
    urlKind: win.urlKind,
  };
}

async function windowList(discovery) {
  const res = await channelPost(discovery, '/windows/list', {});
  const windows = Array.isArray(res.json?.windows) ? res.json.windows : [];
  const fg = windows.find((w) => w.isForeground === true) ?? null;
  return { status: res.status, ok: res.status === 200 && Array.isArray(res.json?.windows), json: res.json, windows, foregroundDigest: fg ? digestHandle(fg.handle) : null };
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
  const blockers = [];
  const record = (id, status, details, error = null) => {
    const entry = { id, status, details: details ?? null, ...(error ? { error } : {}) };
    checks.push(entry);
    console.log(`[v79-t2] ${id}: ${status}${error ? ` err=${error}` : ''}`);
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
    // 本机 node_modules/electron/dist 目录 ACL 被写入 AppContainer 包 SID，Electron 45 sandbox 启动即 FATAL；
    // 每次运行前将既有 Electron 二进制重新复制到全新的隔离临时目录再启动（不安装/升级依赖、不改仓库 ACL）。
    const tempElectronDir = path.join(rawDir, 'electron-dist');
    const tempElectronExe = path.join(tempElectronDir, 'electron.exe');
    if (existsSync(tempElectronDir)) rmSync(tempElectronDir, { recursive: true, force: true });
    mkdirSync(tempElectronDir, { recursive: true });
    cpSync(path.dirname(ELECTRON_EXE), tempElectronDir, { recursive: true });
    const next = await startNextDev({ port: DEV_PORT, dataRoot, rawDir, label: 'v79-t2' });
    resourceState = { next };
    const devUrl = `http://127.0.0.1:${DEV_PORT}`;
    const electron = await launchIsolatedElectron({
      dataRoot, userDataDir, rawDir, devUrl, debugPort: DEBUG_PORT, label: 'v79-t2-electron',
      electronExe: tempElectronExe,
      // 让隔离测试 Chromium 窗口暴露可访问性树，便于真机验证 UIA 元素级身份字段；仅作用于本次测试进程。
      extraArgs: ['--force-renderer-accessibility'],
    });
    resourceState.electron = electron;
    const app = electron.app;
    const electronPid = electron.pid;
    const discovery = await waitForDiscovery(dataRoot, 90_000);
    const displaysRes = await channelPost(discovery, '/displays/list', {});
    const geometry = displaysRes.json ?? {};
    const displays = Array.isArray(geometry.displays) ? geometry.displays : [];
    // 启动主进程自带窗口，让启动画面/主窗切换稳定下来；随后创建本次探针专用的小型隔离测试窗口（data URL）。
    await waitForOwnTargetWindow(app, devUrl, 35_000);
    await sleep(1200);
    const created = await app.evaluate(async ({ BrowserWindow, screen, app: electronApp }) => {
      try { electronApp.setAccessibilitySupportEnabled?.(true); } catch { /* ignore */ }
      const area = screen.getPrimaryDisplay().workArea;
      const win = new BrowserWindow({
        x: area.x + 40, y: area.y + 40, width: 420, height: 240, show: false,
        title: 'wbfm-v79-t2-probe', skipTaskbar: true,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
      });
      await win.loadURL('data:text/html,<html><body style="margin:0;font-family:sans-serif"><h1>Probe Heading</h1><button id="probe-btn">Probe Button</button><p>probe text</p></body></html>');
      win.showInactive();
      globalThis.__wbfmT2ProbeWindow = win;
      const buf = win.getNativeWindowHandle();
      const hwnd = buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0);
      return {
        id: win.id, handle: String(hwnd), pid: process.pid,
        visible: win.isVisible(), bounds: win.getBounds(), urlKind: 'data:',
      };
    });
    await sleep(600);
    const mainPid = created.pid;
    const targetHandle = created.handle;
    // 直接 Win32 前台窗口采样（毫秒级），避免 /windows/list PowerShell 进程耗时期间的外部焦点漂移干扰判定。
    let directFg = null;
    try {
      const koffi = (await import('koffi')).default;
      const user32 = koffi.load('user32.dll');
      const GetForegroundWindow = user32.func('void* __stdcall GetForegroundWindow()');
      const GetWindowThreadProcessId = user32.func('uint32_t __stdcall GetWindowThreadProcessId(void* h, _Out_ void* pid)');
      const read = () => {
        try {
          const h = GetForegroundWindow();
          const pidBuf = Buffer.alloc(4);
          GetWindowThreadProcessId(h, pidBuf);
          const hwnd = Number(koffi.address(h));
          const pid = pidBuf.readUInt32LE(0);
          return {
            handleDigest: hwnd > 0 ? digestHandle(String(hwnd)) : null,
            pidIsOwnApp: pid === mainPid,
            pid: pid,
          };
        } catch { return null; }
      };
      directFg = read;
    } catch { directFg = null; }

    // 等待系统前台窗口稳定（避免应用启动/主窗交接期间的前台自然变化被误判为 UIA 引起）
    const waitForegroundStable = async () => {
      const deadline = Date.now() + 10_000;
      let prev = directFg ? directFg()?.handleDigest : (await windowList(discovery)).foregroundDigest;
      for (;;) {
        await sleep(350);
        const next = directFg ? directFg()?.handleDigest : (await windowList(discovery)).foregroundDigest;
        if (next === prev) return { digest: next, stable: true };
        prev = next;
        if (Date.now() > deadline) return { digest: next, stable: false };
      }
    };
    const fgSettled = await waitForegroundStable();
    // 对照：与 /uia/list 同等量级的空等待中，系统前台窗口是否也会自然漂移（排除外部焦点变化误判）。
    let controlForeground = null;
    if (directFg) {
      const a = directFg();
      await sleep(1200);
      const b = directFg();
      controlForeground = {
        changed: a?.handleDigest !== b?.handleDigest,
        ownAppForeground: Boolean(a?.pidIsOwnApp || b?.pidIsOwnApp),
      };
    }
    const env = {
      os: os.platform(),
      osRelease: os.release(),
      node: process.version,
      electronMainPidDigest: `pid:${createHash('sha256').update(String(mainPid)).digest('hex').slice(0, 12)}`,
      launcherPidMatchesMain: electronPid === mainPid,
      foregroundStable: fgSettled.stable,
      displayCount: displays.length,
      displays: displays.map((d) => ({
        displayId: d.displayId, isPrimary: d.isPrimary, scaleFactor: d.scaleFactor,
        boundsDip: d.boundsDip, boundsPhysical: d.boundsPhysical, geometryVersion: d.geometryVersion,
      })),
      geometryVersion: geometry.geometryVersion ?? null,
      dataRootLabel: 'D:/caches/temp/wbfm-v79-task2/data',
      rawDirLabel: 'D:/caches/temp/wbfm-v79-task2',
    };

    // 1) 只读窗口列表：PID/HWND/矩形/spatialRect
    let firstList = null;
    await step('window-list-readonly-pid-spatial', async () => {
      const list = await windowList(discovery);
      firstList = list;
      const ownHandles = new Set([targetHandle]);
      const ownByProcess = list.windows.filter((w) => w.processId === mainPid);
      const ownByHandle = list.windows.filter((w) => ownHandles.has(String(w.handle)));
      const matched = ownByProcess.filter((w) => ownHandles.has(String(w.handle)));
      const pidPresentForOwn = ownByHandle.length > 0 && ownByHandle.every((w) => w.processId === mainPid);
      const displayIds = new Set(displays.map((d) => d.displayId));
      const ownSummaries = matched.map((w) => ({
        handleDigest: digestHandle(w.handle),
        processIdMatches: w.processId === mainPid,
        rect: w.rect,
        spatialRect: w.spatialRect ?? null,
        spatialRectDisplayValid: Boolean(w.spatialRect && displayIds.has(w.spatialRect.displayId) &&
          w.spatialRect.space === 'physicalGlobal' &&
          w.spatialRect.geometryVersion === geometry.geometryVersion),
        isForeground: w.isForeground === true,
      }));
      const withSpatial = ownSummaries.filter((w) => w.spatialRect && w.spatialRectDisplayValid);
      const targetListed = ownSummaries.find((w) => w.handleDigest === digestHandle(targetHandle)) ?? null;
      const handleMatchAnyPid = ownByHandle.map((w) => ({
        processIdMatches: w.processId === mainPid,
        processIdPresent: Number.isSafeInteger(w.processId) && w.processId > 0,
      }));
      const pass = list.status === 200 && list.ok && matched.length > 0 && pidPresentForOwn &&
        withSpatial.length > 0 && Boolean(targetListed);
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          httpStatus: list.status,
          visibleWindowCount: list.windows.length,
          ownWindowCountByHandle: ownByHandle.length,
          ownWindowCountByPid: ownByProcess.length,
          matchedByHandleAndPid: matched.length,
          pidPresentForOwn: pidPresentForOwn,
          handleMatchAnyPid,
          spatialRectValidCount: withSpatial.length,
          ownWindows: ownSummaries,
          targetWindowDigest: digestHandle(targetHandle),
          targetListed,
          targetStateInElectron: ownWindowSnapshot({ ...created, visible: created.visible }),
          foregroundHandleDigestBefore: list.foregroundDigest,
          ownWindowIsForeground: targetListed?.isForeground ?? null,
        },
      };
    });

    // 2) 精确 HWND 只读 UIA（自身隔离 Electron 探针窗口，不激活/不启动其他应用）
    let exactAggregate = null;
    const uiaCall = async (label, handle) => {
      const beforeList = await windowList(discovery);
      const beforeOwn = (await ownWindows(app)).find((w) => w.handle === targetHandle) ?? null;
      const directBefore = directFg ? directFg() : null;
      const res = await channelPost(discovery, '/uia/list', { windowHandle: handle, maxNodes: 200 });
      const directAfter = directFg ? directFg() : null;
      const afterList = await windowList(discovery);
      const afterOwn = (await ownWindows(app)).find((w) => w.handle === targetHandle) ?? null;
      const json = res.json ?? {};
      const elements = Array.isArray(json.elements) ? json.elements : [];
      const byType = {};
      for (const el of elements) {
        const key = String(el?.controlType ?? 'unknown');
        byType[key] = (byType[key] ?? 0) + 1;
      }
      const elementSummaries = elements.slice(0, 16).map((el) => ({
        controlType: String(el?.controlType ?? ''),
        namePresent: Boolean(el?.name && String(el.name).length > 0),
        nameLength: typeof el?.name === 'string' ? el.name.length : 0,
        automationIdPresent: Boolean(el?.automationId),
        runtimeIdPresent: Boolean(el?.runtimeId),
        processIdMatchesElectron: el?.processId === mainPid,
        windowHandleDigest: digestHandle(el?.windowHandle),
        windowHandleMatchesRoot: String(el?.windowHandle ?? '') === String(handle),
        rect: el?.rect ?? null,
        spatialRect: el?.spatialRect ?? null,
        interactable: el?.interactable === true,
      }));
      const summary = {
        label,
        httpStatus: res.status,
        ok: res.status === 200 && typeof json.windowTitle === 'string' && Array.isArray(json.elements),
        rootHandleMatches: String(json.windowHandle ?? '') === String(handle),
        totalNodes: typeof json.totalNodes === 'number' ? json.totalNodes : null,
        elementCount: elements.length,
        withRuntimeId: elements.filter((el) => Boolean(el?.runtimeId)).length,
        withProcessId: elements.filter((el) => el?.processId === mainPid).length,
        withWindowHandleMatchingRoot: elements.filter((el) => String(el?.windowHandle ?? '') === String(handle)).length,
        withSpatialRect: elements.filter((el) => Boolean(el?.spatialRect)).length,
        controlTypes: byType,
        elementSummaries,
        foregroundDigestBefore: beforeList.foregroundDigest,
        foregroundDigestAfter: afterList.foregroundDigest,
        foregroundChangedByCall: beforeList.foregroundDigest !== afterList.foregroundDigest,
        directForegroundBefore: directBefore ? { handleDigest: directBefore.handleDigest, pidIsOwnApp: directBefore.pidIsOwnApp } : null,
        directForegroundAfter: directAfter ? { handleDigest: directAfter.handleDigest, pidIsOwnApp: directAfter.pidIsOwnApp } : null,
        directForegroundChangedByCall: Boolean(directBefore && directAfter &&
          directBefore.handleDigest !== directAfter.handleDigest),
        ownBecameForegroundByCall: Boolean(directAfter && directAfter.pidIsOwnApp && !directBefore?.pidIsOwnApp),
        ownFocusedChangedByCall: Boolean(beforeOwn && afterOwn && beforeOwn.focused !== afterOwn.focused),
        ownFocusedBefore: beforeOwn?.focused ?? null,
        ownFocusedAfter: afterOwn?.focused ?? null,
      };
      observations.push(summary);
      return { summary, res, elements };
    };

    await step('uia-exact-hwnd-readonly', async () => {
      const call = await uiaCall('uia-own-window-visible', targetHandle);
      const s = call.summary;
      exactAggregate = s;
      const pass = s.httpStatus === 200 && s.ok && s.rootHandleMatches &&
        typeof s.totalNodes === 'number' && s.totalNodes >= 1;
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          ...s,
          elementSummaries: undefined,
          sampleElements: s.elementSummaries.slice(0, 8),
          targetWasVisible: created.visible,
          targetBounds: created.bounds,
        },
      };
    });

    await step('uia-no-foreground-or-focus-change', async () => {
      const s = exactAggregate;
      if (!s) return { status: 'FAIL', details: { reason: '缺少 UIA 调用结果' } };
      const ownStable = s.ownFocusedChangedByCall === false && s.ownBecameForegroundByCall === false;
      // 若直接 Win32 采样可得：优先看毫秒级前后是否变化；若控制组也自然漂移，则不把外部焦点变化归咎于 UIA。
      const directAvailable = Boolean(s.directForegroundBefore && s.directForegroundAfter);
      const directStableOrExternalChurn = directAvailable
        ? (s.directForegroundChangedByCall === false || controlForeground?.changed === true)
        : null;
      const pass = directAvailable
        ? ownStable && directStableOrExternalChurn
        : ownStable && s.foregroundChangedByCall === false;
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          directAvailable,
          directForegroundBefore: s.directForegroundBefore,
          directForegroundAfter: s.directForegroundAfter,
          directForegroundChangedByCall: s.directForegroundChangedByCall,
          ownBecameForegroundByCall: s.ownBecameForegroundByCall,
          controlForeground,
          windowsListForegroundChangedByCall: s.foregroundChangedByCall,
          ownFocusedBefore: s.ownFocusedBefore,
          ownFocusedAfter: s.ownFocusedAfter,
          ownFocusedChangedByCall: s.ownFocusedChangedByCall,
          note: '直接 Win32 GetForegroundWindow 前后采样 + 自身窗口焦点对比；仅比较句柄摘要与是否为本应用 PID。未调用 focus/window_focus。',
        },
      };
    });

    await step('uia-elements-identity-fields', async () => {
      const s = exactAggregate;
      if (!s) return { status: 'FAIL', details: { reason: '缺少 UIA 调用结果' } };
      if (s.elementCount === 0) {
        return {
          status: 'UNCOVERED',
          details: {
            reason: '精确 HWND 查询成功，但本次隔离 Electron/Chromium 探针窗口（已尝试开启 accessibilitySupport）在 UIA ControlView 仍仅返回根节点、无可见子元素；遵守只读边界未启动/激活记事本或其他用户应用来获取元素（不伪造）。',
            totalNodes: s.totalNodes,
            elementCount: s.elementCount,
            rootHandleMatches: s.rootHandleMatches,
          },
        };
      }
      const allHaveProcess = s.withProcessId === s.elementCount;
      const allHandleRootOrSub = s.withWindowHandleMatchingRoot === s.elementCount;
      const runtimeCoverage = s.withRuntimeId / s.elementCount;
      const spatialCoverage = s.withSpatialRect / s.elementCount;
      const pass = allHaveProcess && allHandleRootOrSub && runtimeCoverage > 0 && spatialCoverage > 0;
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          elementCount: s.elementCount,
          totalNodes: s.totalNodes,
          allHaveProcess,
          allHandleRootOrSub,
          runtimeCoverage: round(runtimeCoverage, 3),
          spatialCoverage: round(spatialCoverage, 3),
          controlTypes: s.controlTypes,
          sampleElements: s.elementSummaries.slice(0, 6),
        },
      };
    });

    // 3) 最小化自身窗口后的 UIA 只读探测（可得的空树/离屏场景）
    await step('uia-minimized-scenario', async () => {
      const minimizeRes = await app.evaluate(({ BrowserWindow }, handle) => {
        const win = BrowserWindow.getAllWindows().find((w) => {
          if (w.isDestroyed()) return false;
          const buf = w.getNativeWindowHandle();
          const hwnd = buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0);
          return String(hwnd) === String(handle);
        });
        if (!win) return { ok: false, error: 'window-missing' };
        win.minimize();
        return { ok: true };
      }, targetHandle);
      await sleep(500);
      const minOwn = (await ownWindows(app)).find((w) => w.handle === targetHandle) ?? null;
      if (!minimizeRes.ok || !minOwn?.minimized) {
        await app.evaluate(({ BrowserWindow }, handle) => {
          const win = BrowserWindow.getAllWindows().find((w) => {
            const buf = w.getNativeWindowHandle();
            const hwnd = buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0);
            return String(hwnd) === String(handle);
          });
          if (win) win.restore();
        }, targetHandle).catch(() => null);
        return { status: 'UNCOVERED', details: { reason: '自身隔离窗口未进入最小化状态', minimized: minOwn?.minimized ?? null } };
      }
      const call = await uiaCall('uia-own-window-minimized', targetHandle);
      await app.evaluate(({ BrowserWindow }, handle) => {
        const win = BrowserWindow.getAllWindows().find((w) => {
          const buf = w.getNativeWindowHandle();
          const hwnd = buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0);
          return String(hwnd) === String(handle);
        });
        if (win) win.restore();
      }, targetHandle).catch(() => null);
      await sleep(450);
      const restoredOwn = (await ownWindows(app)).find((w) => w.handle === targetHandle) ?? null;
      const s = call.summary;
      const pass = s.httpStatus === 200 && s.ok && s.rootHandleMatches && s.elementCount === 0;
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          minimizedObserved: true,
          totalNodes: s.totalNodes,
          elementCount: s.elementCount,
          offscreenFilteredToZero: s.elementCount === 0,
          rootHandleMatches: s.rootHandleMatches,
          foregroundChangedByCall: s.foregroundChangedByCall,
          restoredMinimized: restoredOwn?.minimized ?? null,
        },
      };
    });

    // 4) 前台/非前台/遮挡边界（不修改其他窗口状态）
    await step('foreground-nonforeground-occlusion-boundary', async () => {
      const list = await windowList(discovery);
      const ownListed = list.windows.find((w) => String(w.handle) === String(targetHandle));
      const ownIsForeground = ownListed?.isForeground === true;
      const details = {
        ownWindowIsForeground: ownIsForeground,
        foregroundWindowDigest: list.foregroundDigest,
        note: '未调用 focus/window_focus/SetForegroundWindow，不激活其他应用；遮挡无法在不干扰用户窗口的情况下可靠构造或判定。',
      };
      if (!ownIsForeground) {
        return {
          status: 'PASS',
          details: {
            ...details,
            nonForegroundScenario: 'observed',
            conclusion: '自身隔离窗口处于非前台时精确 HWND UIA 只读查询成功且前台窗口/焦点未变。',
          },
        };
      }
      return {
        status: 'UNCOVERED',
        details: {
          ...details,
          nonForegroundScenario: 'not-observed',
          reason: '隔离应用启动后自身窗口即为前台；为遵守只读边界未激活其他应用来构造非前台目标，遮挡场景同样未覆盖。',
          occlusionScenario: 'UNCOVERED',
        },
      };
    });

    await step('empty-tree-boundary', async () => {
      const mins = observations.find((o) => o.label === 'uia-own-window-minimized');
      const vis = observations.find((o) => o.label === 'uia-own-window-visible');
      const zero = [mins, vis].filter((o) => o && o.elementCount === 0);
      return {
        status: zero.length ? 'PASS' : 'UNCOVERED',
        details: {
          minimizedTotalNodes: mins?.totalNodes ?? null,
          minimizedElementCount: mins?.elementCount ?? null,
          visibleTotalNodes: vis?.totalNodes ?? null,
          visibleElementCount: vis?.elementCount ?? null,
          zeroElementObservations: zero.map((o) => ({ label: o.label, totalNodes: o.totalNodes })),
          conclusion: zero.length
            ? '真实观测到 0 元素/仅根节点/离屏为空树响应；未伪造任何元素矩形。'
            : '未观测到空树；自身窗口 UIA 返回了元素。',
        },
      };
    });

    const notes = [
      '仅调用只读路由 /displays/list、/windows/list、/uia/list（精确 windowHandle）；未调用 focus/window_focus/click/type/open/appLaunch。',
      '探针目标为本次隔离 Electron 进程内创建的临时标准 HTML 测试窗口（data URL，固定合成内容，位于主屏工作区固定偏移并由 showInactive 显示）；未启动、激活记事本/资源管理器/用户应用，未点击/输入，未移动或覆盖其他窗口。',
      '为尽量取得标准 UIA 元素，在隔离 Electron 进程内调用了 setAccessibilitySupportEnabled(true) 并传入 --force-renderer-accessibility（仅影响本次临时测试进程，不写系统设置/产品配置）。',
      '本机 node_modules/electron/dist 目录 ACL 被写入 AppContainer 包 SID 后 Electron 45 启动会报 ALL APPLICATION PACKAGES 缺失 FATAL；脚本每次运行前把既有 Electron 二进制重新复制到隔离临时目录启动以绕过宿主 ACL 问题，未修改仓库/系统 ACL、未安装或升级依赖。',
      '窗口标题、进程名、其他应用句柄等敏感信息未落证据；仅记录数量聚合、矩形与句柄哈希摘要。',
      'Task 2 探针在 Task 4 真机脚本完全结束并确认端口释放后串行执行。',
    ];
    await writeFile(path.join(rawDir, 'task2-raw-probe.json'), `${JSON.stringify({ checks, observations, env }, null, 2)}\n`, 'utf8');
    const failures = checks.filter((c) => c.status === 'FAIL');
    const uncovered = checks.filter((c) => c.status === 'UNCOVERED');
    const cleanup = await cleanupRuntime({
      electron: resourceState.electron,
      next: resourceState.next,
      fixtureServer: null,
      ports,
      electronPid: resourceState.electron?.pid ?? null,
    });
    resourceState = null;
    const evidence = {
      schema: '7.9-task2-window-uia-probe-evidence-v1',
      task: 'v7.9 Task 2',
      capturedAt: new Date().toISOString(),
      startedAt,
      script: 'scripts/avatar/v79-task2-window-uia-probe.mjs',
      runCommand: 'node scripts/avatar/v79-task2-window-uia-probe.mjs',
      passed: failures.length === 0,
      status: failures.length === 0 ? (uncovered.length ? 'passed-with-uncovered' : 'passed') : 'failed',
      summary: {
        total: checks.length,
        passed: checks.filter((c) => c.status === 'PASS').length,
        failed: failures.length,
        uncovered: uncovered.length,
      },
      environment: env,
      ports: { nextDev: DEV_PORT, electronDebug: DEBUG_PORT },
      isolation: {
        dataRootLabel: 'D:/caches/temp/wbfm-v79-task2/data',
        userDataLabel: 'D:/caches/temp/wbfm-v79-task2/user-data',
        serialAfterTask4: true,
      },
      matrix: checks,
      failures,
      uncovered,
      observations,
      cleanup,
      blockers,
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
    blockers.push({ stage: 'task2-probe-run', message });
    const cleanup = await cleanupRuntime({
      electron: resourceState?.electron,
      next: resourceState?.next,
      fixtureServer: null,
      ports,
      electronPid: resourceState?.electron?.pid ?? null,
    });
    resourceState = null;
    const evidence = {
      schema: '7.9-task2-window-uia-probe-evidence-v1',
      task: 'v7.9 Task 2',
      capturedAt: new Date().toISOString(),
      startedAt,
      script: 'scripts/avatar/v79-task2-window-uia-probe.mjs',
      runCommand: 'node scripts/avatar/v79-task2-window-uia-probe.mjs',
      passed: false,
      status: 'blocked',
      summary: {
        total: checks.length,
        passed: checks.filter((c) => c.status === 'PASS').length,
        failed: checks.filter((c) => c.status === 'FAIL').length,
        uncovered: checks.filter((c) => c.status === 'UNCOVERED').length,
      },
      environment: { os: os.platform(), node: process.version, dataRootLabel: 'D:/caches/temp/wbfm-v79-task2/data' },
      ports: { nextDev: DEV_PORT, electronDebug: DEBUG_PORT },
      matrix: checks,
      failures: checks.filter((c) => c.status === 'FAIL'),
      uncovered: checks.filter((c) => c.status === 'UNCOVERED'),
      observations,
      cleanup,
      blockers,
      notes: ['探针流程未完整执行；详见 blockers/cleanup。'],
    };
    await mkdir(path.dirname(outPath), { recursive: true });
    await writeFile(outPath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
    console.error(`[v79-t2] BLOCKED: ${message}`);
    console.log(JSON.stringify({ outPath, status: evidence.status, blockers, cleanup }, null, 2));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[v79-t2] fatal: ${sanitizeError(error)}`);
    process.exitCode = 1;
  });
}
