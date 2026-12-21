#!/usr/bin/env node
/**
 * v7.9 Task 4 真机验收：隔离 Electron + 隔离 Next dev + 固定本地测试网页 fixture。
 * 通过桌面控制通道真实调用 /browser/open（仅会话装载）、/browser/observe（只读观察）、
 * /browser/close，覆盖固定网页 role/name/ref/rect/spatialRect、滚动、导航/重定向、
 * DOM 大变更 pageGeneration、iframe/canvas/shadow gaps、坐标映射 screen/dom-only 降级，
 * 以及 domain guard / runId / 会话关闭等边界。
 *
 * 只读边界：观察路径只调用 /browser/observe；不调用 click/type/focus/window_focus/
 * appLaunch/browserClick/browserType；不触碰用户日常 Chrome / Cookie / 真实数据。
 * 用法：
 *   node scripts/avatar/v79-task4-browser-observe.mjs
 *     [--out=docs/plan/archive/v7/v7.9/evidence/task4-browser-observe-20261218.json]
 *     [--raw-dir=D:/caches/temp/wbfm-v79-task4]
 */
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import {
  ELECTRON_EXE, cleanupRuntime, channelPost, launchIsolatedElectron, parseCliArgs, prepareIsolatedData,
  requirePortsFree, round, sanitizeError, sleep, startNextDev, waitForDiscovery,
} from './v79-isolated-runtime.mjs';

const FIXTURE_HOST = 'wbfm-fixture.test';
const DEV_PORT = 42347;
const DEBUG_PORT = 43147;
const FIXTURE_PORT = 42357;
const DEFAULT_RAW_DIR = 'D:/caches/temp/wbfm-v79-task4';
const DEFAULT_OUT = 'docs/plan/archive/v7/v7.9/evidence/task4-browser-observe-20261218.json';
const SECRET_VALUES = ['fixture-secret-value-123', 'fixture-password-value-456'];

function fixtureScript() {
  return `<script>
(() => {
  const state = { clicks: 0, inputs: 0, focusins: 0, keydowns: 0, lastFocus: null };
  window.addEventListener('click', () => { state.clicks += 1; }, true);
  window.addEventListener('input', () => { state.inputs += 1; }, true);
  window.addEventListener('keydown', () => { state.keydowns += 1; }, true);
  window.addEventListener('focusin', (e) => {
    state.focusins += 1;
    state.lastFocus = e.target ? (e.target.id || e.target.tagName) : null;
  }, true);
  window.__fixture = {
    scrollTo(y) { window.scrollTo(0, y); return { x: window.scrollX, y: window.scrollY }; },
    mutateSmall() {
      const span = document.createElement('span');
      span.textContent = 'x';
      document.body.appendChild(span);
      return document.getElementsByTagName('*').length;
    },
    mutateLarge() {
      const box = document.createElement('div');
      for (let i = 0; i < 40; i += 1) {
        const b = document.createElement('button');
        b.textContent = 'Bulk ' + i;
        box.appendChild(b);
      }
      document.body.appendChild(box);
      return document.getElementsByTagName('*').length;
    },
    navigate(url) { setTimeout(() => { window.location.href = url; }, 20); return true; },
    snapshot() {
      const name = document.getElementById('name-input');
      const pwd = document.getElementById('password-input');
      return {
        ...state,
        activeElement: document.activeElement ? (document.activeElement.id || document.activeElement.tagName) : null,
        nameValue: name ? name.value : null,
        passwordValue: pwd ? pwd.value : null,
        pathname: location.pathname,
        scrollX: window.scrollX,
        scrollY: window.scrollY,
        inner: [window.innerWidth, window.innerHeight],
        dpr: window.devicePixelRatio,
      };
    },
  };
})();
</script>`;
}

function indexHtml() {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Fixture Index</title>
<style>body{margin:0;font-family:sans-serif}.spacer{height:260px}.tall{height:1100px}</style></head>
<body>
<h1>Fixture Overview</h1>
<button id="primary-button" aria-label="Primary Action">Primary Action</button>
<a id="details-link" href="#details">Details Link</a>
<label for="name-input">Name Field</label>
<input id="name-input" type="text" placeholder="Name Field" value="fixture-secret-value-123">
<label for="password-input">Password Field</label>
<input id="password-input" type="password" placeholder="Password Field" value="fixture-password-value-456">
<button id="hidden-button" style="display:none">Hidden Button</button>
<div class="spacer"></div>
<button id="mid-button">Mid Button</button>
<div class="tall"></div>
<button id="bottom-button">Bottom Button</button>
<div id="details">details region</div>
${fixtureScript()}
</body></html>`;
}

function nav2Html() {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Fixture Second</title>
<style>body{margin:0;font-family:sans-serif}</style></head>
<body>
<h1>Second Page</h1>
<button id="primary-button" aria-label="Primary Action">Primary Action</button>
<button id="secondary-button">Secondary Action</button>
<a id="second-link" href="#x">Second Link</a>
${fixtureScript()}
</body></html>`;
}

function gapsHtml() {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Fixture Gaps</title></head>
<body>
<h1>Gaps Page</h1>
<button id="real-button">Real Button</button>
<iframe title="Embedded Frame" src="/frame.html" width="220" height="90"></iframe>
<canvas id="canvas" width="120" height="60"></canvas>
<div id="shadow-host"></div>
<script>
(() => {
  const host = document.getElementById('shadow-host');
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = '<button id="shadow-button">Shadow Hidden Button</button>';
})();
</script>
</body></html>`;
}

function frameHtml() {
  return '<!doctype html><html><body><button id="frame-button">Frame Button</button></body></html>';
}

async function startFixtureServer(port) {
  const pages = new Map([
    ['/index.html', indexHtml()],
    ['/nav2.html', nav2Html()],
    ['/gaps.html', gapsHtml()],
    ['/frame.html', frameHtml()],
  ]);
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`);
    if (url.pathname === '/redirect') {
      res.writeHead(302, { Location: '/nav2.html' });
      res.end();
      return;
    }
    const body = pages.get(url.pathname);
    if (!body) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(body);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve());
  });
  return server;
}

async function fixtureWindowCall(app, host, op, payload = {}) {
  return app.evaluate(async ({ BrowserWindow }, input) => {
    const win = BrowserWindow.getAllWindows().find((w) =>
      !w.isDestroyed() && w.webContents.getURL().includes(input.host));
    if (!win) return { ok: false, error: 'fixture-window-missing' };
    const snapshot = () => {
      let urlPath = '';
      try { urlPath = new URL(win.webContents.getURL()).pathname; } catch { /* ignore */ }
      return {
        id: win.id,
        contentBounds: win.getContentBounds(),
        bounds: win.getBounds(),
        visible: win.isVisible(),
        minimized: win.isMinimized(),
        focused: win.isFocused(),
        zoom: win.webContents.getZoomFactor(),
        loading: win.webContents.isLoading(),
        urlPath,
      };
    };
    try {
      if (input.op === 'snapshot') return { ok: true, window: snapshot() };
      if (input.op === 'hide') { win.hide(); return { ok: true, window: snapshot() }; }
      if (input.op === 'showInactive') { win.showInactive(); return { ok: true, window: snapshot() }; }
      if (input.op === 'minimize') { win.minimize(); return { ok: true, window: snapshot() }; }
      if (input.op === 'restore') { win.restore(); return { ok: true, window: snapshot() }; }
      if (input.op === 'setBounds') { win.setBounds(input.payload.bounds); return { ok: true, window: snapshot() }; }
      if (input.op === 'setZoom') { win.webContents.setZoomFactor(input.payload.zoom); return { ok: true, window: snapshot() }; }
      return { ok: false, error: 'unknown-op' };
    } catch (error) {
      return { ok: false, error: String(error?.message ?? error) };
    }
  }, { host, op, payload });
}

async function fixtureEval(app, host, code) {
  return app.evaluate(async ({ BrowserWindow }, input) => {
    const win = BrowserWindow.getAllWindows().find((w) =>
      !w.isDestroyed() && w.webContents.getURL().includes(input.host));
    if (!win) return { ok: false, error: 'fixture-window-missing' };
    try {
      const value = await win.webContents.executeJavaScript(input.code, true);
      return { ok: true, value };
    } catch (error) {
      return { ok: false, error: String(error?.message ?? error) };
    }
  }, { host, code });
}

async function waitFixtureWindow(app, host, pathNeedle, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const snap = await fixtureWindowCall(app, host, 'snapshot').catch(() => ({ ok: false }));
    if (snap.ok && snap.window && snap.window.urlPath === pathNeedle && !snap.window.loading) return snap.window;
    if (Date.now() > deadline) {
      const last = await fixtureWindowCall(app, host, 'snapshot').catch(() => null);
      throw new Error(`等待 fixture 窗口 ${pathNeedle} 超时：${JSON.stringify(last?.window ?? last)}`);
    }
    await sleep(150);
  }
}

function summarizeObservation(json) {
  if (!json || typeof json !== 'object') return { ok: false, error: 'empty-response' };
  if (!json.ok) {
    return {
      ok: false, error: json.error ?? null, domain: json.domain ?? null, urlHash: json.urlHash ?? null,
    };
  }
  const elements = Array.isArray(json.elements) ? json.elements : [];
  return {
    ok: true,
    domain: json.domain ?? null,
    urlHash: json.urlHash ?? null,
    frameId: json.frameId ?? null,
    pageGeneration: json.pageGeneration ?? null,
    scroll: json.scroll ?? null,
    viewport: json.viewport ?? null,
    coordinateMapping: json.coordinateMapping ?? null,
    truncated: json.truncated ?? null,
    gaps: json.gaps ?? null,
    elementCount: elements.length,
    elements: elements.slice(0, 60).map((el) => ({
      role: el.role,
      name: el.name,
      elementRef: el.elementRef,
      rect: el.rect,
      visible: el.visible,
      ...(el.disabled !== undefined ? { disabled: el.disabled } : {}),
      spatialRect: el.spatialRect ?? null,
    })),
  };
}

function findEl(obs, role, name) {
  return (obs?.elements ?? []).find((el) => el.role === role && el.name === name) ?? null;
}

function rectDiff(actual, expected) {
  if (!actual || !expected) return null;
  return {
    dx: round(actual.x - expected.x, 3), dy: round(actual.y - expected.y, 3),
    dw: round(actual.width - expected.width, 3), dh: round(actual.height - expected.height, 3),
  };
}

function maxAbs(values) {
  const nums = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  return nums.length ? Math.max(...nums.map((v) => Math.abs(v))) : null;
}

function sameRect(a, b, tol = 0.05) {
  if (!a || !b) return false;
  return Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol &&
    Math.abs(a.width - b.width) <= tol && Math.abs(a.height - b.height) <= tol;
}

function roundRect(rect) {
  if (!rect) return null;
  return { x: round(rect.x, 2), y: round(rect.y, 2), width: round(rect.width, 2), height: round(rect.height, 2) };
}

function parseArgs(argv) {
  return parseCliArgs(argv, {
    out: DEFAULT_OUT,
    rawDir: DEFAULT_RAW_DIR,
  });
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const rawDir = path.resolve(options.rawDir);
  const dataRoot = path.join(rawDir, 'data');
  const userDataDir = path.join(rawDir, 'user-data');
  const outPath = path.resolve(options.out);
  mkdirSync(rawDir, { recursive: true });
  const ports = [DEV_PORT, DEBUG_PORT, FIXTURE_PORT];
  const startedAt = new Date().toISOString();
  const checks = [];
  const observations = [];
  const notes = [];
  const blockers = [];
  const record = (id, status, details, error = null) => {
    const entry = { id, status, details: details ?? null, ...(error ? { error } : {}) };
    checks.push(entry);
    console.log(`[v79-t4] ${id}: ${status}${error ? ` err=${error}` : ''}`);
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
    const fixtureServer = await startFixtureServer(FIXTURE_PORT);
    resourceState = { fixtureServer };
    const next = await startNextDev({ port: DEV_PORT, dataRoot, rawDir, label: 'v79-t4' });
    resourceState.next = next;
    const devUrl = `http://127.0.0.1:${DEV_PORT}`;
    // 本机 node_modules/electron/dist 目录 ACL 被写入 AppContainer 包 SID 后 Electron 45 sandbox 会启动 FATAL；
    // 为不改仓库/系统 ACL，每次运行前把既有 Electron 二进制重新复制到隔离临时目录再启动（不安装/升级依赖）。
    const tempElectronDir = path.join(rawDir, 'electron-dist');
    const tempElectronExe = path.join(tempElectronDir, 'electron.exe');
    if (existsSync(tempElectronDir)) rmSync(tempElectronDir, { recursive: true, force: true });
    mkdirSync(tempElectronDir, { recursive: true });
    cpSync(path.dirname(ELECTRON_EXE), tempElectronDir, { recursive: true });
    const electron = await launchIsolatedElectron({
      dataRoot, userDataDir, rawDir, devUrl, debugPort: DEBUG_PORT,
      extraArgs: [`--host-resolver-rules=MAP ${FIXTURE_HOST} 127.0.0.1`], label: 'v79-t4-electron',
      electronExe: tempElectronExe,
    });
    resourceState.electron = electron;
    const app = electron.app;
    const discovery = await waitForDiscovery(dataRoot, 90_000);
    const runId = `v79-task4-${Date.now()}`;
    const baseUrl = `http://${FIXTURE_HOST}:${FIXTURE_PORT}`;
    const openSession = async (url, runIdToUse = runId) => channelPost(discovery, '/browser/open', {
      runId: runIdToUse, url, allowDomains: [FIXTURE_HOST], denyDomains: [],
    });
    const observe = async (label, maxElements = 80, runIdToUse = runId) => {
      const res = await channelPost(discovery, '/browser/observe', { runId: runIdToUse, maxElements });
      const rawText = JSON.stringify(res.json ?? null);
      const summary = { label, httpStatus: res.status, response: summarizeObservation(res.json) };
      summary.response.httpStatus = undefined;
      delete summary.response.httpStatus;
      observations.push(summary);
      return { ...res, rawText, summary: summary.response, raw: res.json };
    };

    const displaysRes = await channelPost(discovery, '/displays/list', {});
    const geometry = displaysRes.json;
    const displays = Array.isArray(geometry?.displays) ? geometry.displays : [];
    const primary = displays.find((d) => d.isPrimary) ?? displays[0] ?? null;
    let electronEnv = null;
    try {
      electronEnv = await app.evaluate(({ app: electronApp }) => ({
        version: electronApp.getVersion(),
        isPackaged: electronApp.isPackaged,
        locale: electronApp.getLocale(),
      }));
    } catch { /* ignore */ }
    const env = {
      os: os.platform(),
      osRelease: os.release(),
      node: process.version,
      electron: electronEnv?.version ?? null,
      isPackaged: electronEnv?.isPackaged ?? null,
      repoHeadNote: 'fixture observation uses prebuilt apps/desktop/dist at HEAD 7656bd356',
      fixtureHost: FIXTURE_HOST,
      fixtureOriginLabel: `http://${FIXTURE_HOST}:${FIXTURE_PORT}`,
      displayCount: displays.length,
      displays: displays.map((d) => ({
        displayId: d.displayId, isPrimary: d.isPrimary, scaleFactor: d.scaleFactor,
        boundsDip: d.boundsDip, boundsPhysical: d.boundsPhysical, geometryVersion: d.geometryVersion,
      })),
      geometryVersion: geometry?.geometryVersion ?? null,
      dataRootLabel: 'D:/caches/temp/wbfm-v79-task4/data',
      rawDirLabel: 'D:/caches/temp/wbfm-v79-task4',
    };

    // 1) 只读边界：domain guard / 私网拒绝（不创建窗口）
    let guardDetails = null;
    await step('guard-private-and-domain-rules', async () => {
      const privateHost = await channelPost(discovery, '/browser/open', {
        runId: `${runId}-guard`, url: `http://127.0.0.1:${FIXTURE_PORT}/index.html`, allowDomains: [], denyDomains: [],
      });
      const notAllowed = await channelPost(discovery, '/browser/open', {
        runId: `${runId}-guard`, url: 'http://evil.example/index.html', allowDomains: [FIXTURE_HOST], denyDomains: [],
      });
      const denied = await channelPost(discovery, '/browser/open', {
        runId: `${runId}-guard`, url: `${baseUrl}/index.html`, allowDomains: [], denyDomains: [FIXTURE_HOST],
      });
      guardDetails = {
        privateHost: { status: privateHost.status, body: privateHost.json },
        notAllowed: { status: notAllowed.status, body: notAllowed.json },
        denied: { status: denied.status, body: denied.json },
      };
      const ok = privateHost.json?.ok === false && privateHost.json?.error === 'NAVIGATION_BLOCKED' &&
        notAllowed.json?.ok === false && notAllowed.json?.error === 'NAVIGATION_BLOCKED' &&
        denied.json?.ok === false && denied.json?.error === 'NAVIGATION_BLOCKED';
      return { status: ok ? 'PASS' : 'FAIL', details: guardDetails };
    });

    // 2) 打开固定 fixture 首页
    let indexOpened = false;
    await step('fixture-session-open', async () => {
      const res = await openSession(`${baseUrl}/index.html`);
      indexOpened = res.status === 200 && res.json?.ok === true && res.json?.domain === FIXTURE_HOST;
      if (!indexOpened) {
        return { status: 'FAIL', details: { status: res.status, body: res.json } };
      }
      return { status: 'PASS', details: { status: res.status, ok: res.json.ok, domain: res.json.domain, urlHashPresent: typeof res.json.urlHash === 'string' } };
    });
    if (!indexOpened) throw new Error('fixture 会话未能打开（见 fixture-session-open 失败详情）');

    await waitFixtureWindow(app, FIXTURE_HOST, '/index.html');
    await sleep(250);

    // 把观察窗口放到主屏可见区内，避免默认居中恰好越界
    let baselineWindow = null;
    if (primary) {
      const width = Math.max(640, Math.min(1000, primary.boundsDip.width - 240));
      const height = Math.max(420, Math.min(720, primary.boundsDip.height - 200));
      const bounds = {
        x: primary.boundsDip.x + Math.round((primary.boundsDip.width - width) / 2),
        y: primary.boundsDip.y + 60,
        width,
        height,
      };
      await fixtureWindowCall(app, FIXTURE_HOST, 'setBounds', { bounds });
      await sleep(300);
      baselineWindow = (await fixtureWindowCall(app, FIXTURE_HOST, 'snapshot')).window;
    }

    let initialObs = null;
    let firstRefs = new Map();
    await step('fixture-role-name-ref-rect-screen', async () => {
      const snapBefore = await fixtureEval(app, FIXTURE_HOST, 'window.__fixture.snapshot()');
      const obsRes = await observe('initial-index');
      const obs = obsRes.summary;
      if (!obsRes.raw?.ok) {
        return { status: 'FAIL', details: { observe: obs } };
      }
      initialObs = obs;
      const heading = findEl(obs, 'heading', 'Fixture Overview');
      const button = findEl(obs, 'button', 'Primary Action');
      const link = findEl(obs, 'link', 'Details Link');
      const mid = findEl(obs, 'button', 'Mid Button');
      const hidden = findEl(obs, 'button', 'Hidden Button');
      const winNow = (await fixtureWindowCall(app, FIXTURE_HOST, 'snapshot')).window;
      for (const el of [heading, button, link, mid, hidden]) {
        if (el) firstRefs.set(`${el.role}|${el.name}`, el);
      }
      const refOk = [heading, button, link, mid].every((el) =>
        el && /^g\d+:[a-f0-9]{16}$/.test(el.elementRef));
      const rectOk = [heading, button, link, mid].every((el) =>
        el && el.rect && el.rect.width > 0 && el.rect.height > 0 && el.visible === true);
      const hiddenOk = Boolean(hidden && hidden.visible === false && hidden.spatialRect === null);
      const expectedDisplay = primary;
      const zoom = winNow.zoom;
      const cb = winNow.contentBounds;
      const expectedSpatial = button ? {
        x: round(cb.x + button.rect.x * zoom, 2),
        y: round(cb.y + button.rect.y * zoom, 2),
        width: round(button.rect.width * zoom, 2),
        height: round(button.rect.height * zoom, 2),
      } : null;
      const diff = button?.spatialRect ? rectDiff(button.spatialRect, expectedSpatial) : null;
      const maxDiff = diff ? maxAbs([diff.dx, diff.dy, diff.dw, diff.dh]) : null;
      const spatialOk = Boolean(
        button && button.spatialRect &&
        button.spatialRect.space === 'dipGlobal' &&
        button.spatialRect.displayId === expectedDisplay?.displayId &&
        button.spatialRect.geometryVersion === geometry.geometryVersion &&
        button.spatialRect.scaleFactor === expectedDisplay?.scaleFactor &&
        maxDiff !== null && maxDiff <= 0.05);
      const details = {
        coordinateMapping: obs.coordinateMapping,
        pageGeneration: obs.pageGeneration,
        frameId: obs.frameId,
        domain: obs.domain,
        scroll: obs.scroll,
        viewport: obs.viewport,
        geometryVersion: geometry.geometryVersion,
        expectedDisplayId: expectedDisplay?.displayId ?? null,
        windowContentBoundsDip: cb,
        zoomFactor: zoom,
        elements: {
          heading, button, link, mid, hidden,
        },
        expectedSpatialForPrimaryButton: expectedSpatial,
        spatialDiff: diff,
        checks: { refOk, rectOk, hiddenOk, spatialOk },
      };
      const pass = obs.coordinateMapping === 'screen' && refOk && rectOk && hiddenOk && spatialOk &&
        obs.frameId === 'main' && typeof obs.pageGeneration === 'number' && obs.gaps &&
        obs.gaps.iframes === 0 && obs.gaps.canvases === 0 && obs.gaps.shadowRoots === 0;
      return { status: pass ? 'PASS' : 'FAIL', details };
    });

    await step('fixture-readonly-no-side-effects', async () => {
      const snapBefore = await fixtureEval(app, FIXTURE_HOST, 'window.__fixture.snapshot()');
      const obsRes = await observe('initial-index-readonly-recheck');
      const snapAfter = await fixtureEval(app, FIXTURE_HOST, 'window.__fixture.snapshot()');
      const before = snapBefore.value ?? {};
      const after = snapAfter.value ?? {};
      const deltas = {
        clicks: (after.clicks ?? 0) - (before.clicks ?? 0),
        inputs: (after.inputs ?? 0) - (before.inputs ?? 0),
        focusins: (after.focusins ?? 0) - (before.focusins ?? 0),
        keydowns: (after.keydowns ?? 0) - (before.keydowns ?? 0),
      };
      const valuesUnchanged = before.nameValue === SECRET_VALUES[0] &&
        after.nameValue === before.nameValue &&
        before.passwordValue === SECRET_VALUES[1] &&
        after.passwordValue === before.passwordValue;
      const activeUnchanged = before.activeElement === after.activeElement;
      const pathUnchanged = before.pathname === after.pathname && after.pathname === '/index.html';
      const secretsAbsent = SECRET_VALUES.every((secret) => !String(obsRes.rawText).includes(secret));
      const noValueInText = (obsRes.summary.elements ?? []).every((el) =>
        !String(el.name ?? '').includes('fixture-secret') && !String(el.name ?? '').includes('fixture-password'));
      const pass = Object.values(deltas).every((v) => v === 0) && valuesUnchanged &&
        activeUnchanged && pathUnchanged && secretsAbsent && noValueInText;
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          deltas, valuesUnchanged, activeUnchanged, pathUnchanged, secretsAbsent, noValueInText,
          activeBefore: before.activeElement, activeAfter: after.activeElement,
          pathnameAfter: after.pathname,
          observeOk: obsRes.raw?.ok === true,
        },
      };
    });

    // 3) 滚动：rect/spatialRect 更新、elementRef 不变、pageGeneration 不变
    await step('scroll-rect-update-ref-stable', async () => {
      const before = await observe('pre-scroll');
      const beforeMid = findEl(before.summary, 'button', 'Mid Button');
      const beforeLink = findEl(before.summary, 'link', 'Details Link');
      const scrolled = await fixtureEval(app, FIXTURE_HOST, 'window.__fixture.scrollTo(150)');
      await sleep(200);
      const after = await observe('post-scroll-150');
      const afterMid = findEl(after.summary, 'button', 'Mid Button');
      const afterLink = findEl(after.summary, 'link', 'Details Link');
      const winNow = (await fixtureWindowCall(app, FIXTURE_HOST, 'snapshot')).window;
      const zoom = winNow.zoom;
      const cb = winNow.contentBounds;
      const expectedMidSpatial = afterMid ? {
        x: round(cb.x + afterMid.rect.x * zoom, 2),
        y: round(cb.y + afterMid.rect.y * zoom, 2),
      } : null;
      const expectedLinkSpatial = afterLink ? {
        x: round(cb.x + afterLink.rect.x * zoom, 2),
        y: round(cb.y + afterLink.rect.y * zoom, 2),
      } : null;
      const midRefStable = Boolean(beforeMid && afterMid && beforeMid.elementRef === afterMid.elementRef);
      const linkRefStable = Boolean(beforeLink && afterLink && beforeLink.elementRef === afterLink.elementRef);
      const rectMoved = Boolean(beforeMid && afterMid &&
        Math.abs((beforeMid.rect.y - afterMid.rect.y) - 150) <= 1);
      const spatialMoved = Boolean(beforeMid?.spatialRect && afterMid?.spatialRect &&
        Math.abs((beforeMid.spatialRect.y - afterMid.spatialRect.y) - 150 * zoom) <= 0.5);
      const spatialFollowsRect = Boolean(afterMid?.spatialRect && expectedMidSpatial &&
        Math.abs(afterMid.spatialRect.x - expectedMidSpatial.x) <= 0.05 &&
        Math.abs(afterMid.spatialRect.y - expectedMidSpatial.y) <= 0.05);
      const genStable = before.summary.pageGeneration === after.summary.pageGeneration;
      const pass = after.raw?.ok === true && scrolled.value?.y === 150 &&
        after.summary.scroll?.y === 150 && midRefStable && linkRefStable && rectMoved &&
        spatialMoved && spatialFollowsRect && genStable &&
        after.summary.coordinateMapping === 'screen';
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          fixtureScroll: scrolled.value,
          responseScrollBefore: before.summary.scroll,
          responseScrollAfter: after.summary.scroll,
          pageGenerationBefore: before.summary.pageGeneration,
          pageGenerationAfter: after.summary.pageGeneration,
          midBefore: beforeMid, midAfter: afterMid,
          linkBefore: beforeLink,
          linkAfterVisible: afterLink ? {
            elementRef: afterLink.elementRef, rect: afterLink.rect, spatialRect: afterLink.spatialRect,
          } : null,
          expectedMidSpatial, expectedLinkSpatial,
          checks: { midRefStable, linkRefStable, rectMoved, spatialMoved, spatialFollowsRect, genStable },
        },
      };
    });

    // 4) 导航：旧 ref 失效，pageGeneration 递增
    let navGenBefore = null;
    let navOldRefs = [];
    await step('navigation-invalidates-old-ref', async () => {
      const before = await observe('pre-navigation');
      navGenBefore = before.summary.pageGeneration;
      navOldRefs = (before.summary.elements ?? []).map((el) => el.elementRef);
      const navTrigger = await fixtureEval(app, FIXTURE_HOST, 'window.__fixture.navigate("/nav2.html")');
      await waitFixtureWindow(app, FIXTURE_HOST, '/nav2.html');
      await sleep(250);
      const after = await observe('post-navigation-nav2');
      const gen = after.summary.pageGeneration;
      const heading = findEl(after.summary, 'heading', 'Second Page');
      const button = findEl(after.summary, 'button', 'Primary Action');
      const afterRefs = (after.summary.elements ?? []).map((el) => el.elementRef);
      const genIncreased = typeof gen === 'number' && gen > navGenBefore;
      const oldRefsInvalid = navOldRefs.length > 0 && navOldRefs.every((ref) => !afterRefs.includes(ref));
      const refPrefixNew = button && navGenBefore !== null && button.elementRef.startsWith(`g${gen}:`);
      const pageChanged = Boolean(heading && button && after.summary.domain === FIXTURE_HOST);
      const pass = navTrigger.ok && after.raw?.ok === true && genIncreased && oldRefsInvalid &&
        refPrefixNew && pageChanged;
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          navigateReturn: navTrigger,
          pageGenerationBefore: navGenBefore,
          pageGenerationAfter: gen,
          oldRefsCount: navOldRefs.length,
          newHeading: heading,
          newButton: button,
          urlHashChanged: before.summary.urlHash !== after.summary.urlHash,
          checks: { genIncreased, oldRefsInvalid, refPrefixNew, pageChanged },
        },
      };
    });

    // 5) 重定向：同 runId 重新加载 /redirect → /nav2.html，代际继续递增
    await step('redirect-invalidates-old-ref', async () => {
      const before = await observe('pre-redirect');
      const genBefore = before.summary.pageGeneration;
      const oldRefs = (before.summary.elements ?? []).map((el) => el.elementRef);
      const opened = await openSession(`${baseUrl}/redirect`);
      await waitFixtureWindow(app, FIXTURE_HOST, '/nav2.html');
      await sleep(250);
      const after = await observe('post-redirect');
      const genAfter = after.summary.pageGeneration;
      const heading = findEl(after.summary, 'heading', 'Second Page');
      const afterRefs = (after.summary.elements ?? []).map((el) => el.elementRef);
      const pass = opened.json?.ok === true && after.raw?.ok === true &&
        typeof genAfter === 'number' && genAfter > genBefore &&
        oldRefs.every((ref) => !afterRefs.includes(ref)) && Boolean(heading);
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          openStatus: opened.status, openOk: opened.json?.ok ?? false,
          finalDomain: opened.json?.domain ?? null,
          pageGenerationBefore: genBefore, pageGenerationAfter: genAfter,
          headingPresent: Boolean(heading),
          oldRefsInvalid: oldRefs.every((ref) => !afterRefs.includes(ref)),
        },
      };
    });

    // 6) DOM 大小变更：轻微变化不升代际，大变更升代际且 ref 前缀更新
    await step('dom-large-change-bumps-generation', async () => {
      const base = await observe('dom-baseline');
      const gen0 = base.summary.pageGeneration;
      const ref0 = findEl(base.summary, 'button', 'Primary Action')?.elementRef ?? null;
      await fixtureEval(app, FIXTURE_HOST, 'window.__fixture.mutateSmall()');
      await sleep(150);
      const small = await observe('dom-small-change');
      const genSmall = small.summary.pageGeneration;
      const refSmall = findEl(small.summary, 'button', 'Primary Action')?.elementRef ?? null;
      const mutate = await fixtureEval(app, FIXTURE_HOST, 'window.__fixture.mutateLarge()');
      await sleep(200);
      const large = await observe('dom-large-change');
      const genLarge = large.summary.pageGeneration;
      const largeButton = findEl(large.summary, 'button', 'Primary Action');
      const refLarge = largeButton?.elementRef ?? null;
      const bulkCount = (large.summary.elements ?? []).filter((el) => el.role === 'button' && el.name.startsWith('Bulk ')).length;
      const pass = base.raw?.ok === true && small.raw?.ok === true && large.raw?.ok === true &&
        genSmall === gen0 && genLarge === gen0 + 1 &&
        refSmall === ref0 && refLarge !== null && refLarge !== ref0 &&
        refLarge.startsWith(`g${genLarge}:`) && bulkCount >= 30;
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          elementCountBase: base.summary.elementCount,
          elementCountSmall: small.summary.elementCount,
          elementCountLarge: large.summary.elementCount,
          pageGenerationBase: gen0, pageGenerationSmall: genSmall, pageGenerationLarge: genLarge,
          refBase: ref0, refSmall, refLarge,
          bulkButtonCount: bulkCount,
          truncatedLarge: large.summary.truncated,
          checks: {
            smallNoBump: genSmall === gen0, smallRefStable: refSmall === ref0,
            largeBumpedOnce: genLarge === gen0 + 1, largeRefChanged: refLarge !== ref0,
            largeRefPrefixMatches: Boolean(refLarge && refLarge.startsWith(`g${genLarge}:`)),
            bulkButtonsObserved: bulkCount >= 30,
          },
        },
      };
    });

    // 7) gaps：iframe/canvas/shadow 只计数，不伪造覆盖
    await step('gaps-iframe-canvas-shadow-not-faked', async () => {
      const opened = await openSession(`${baseUrl}/gaps.html`);
      await waitFixtureWindow(app, FIXTURE_HOST, '/gaps.html');
      await sleep(250);
      const obsRes = await observe('gaps-page');
      const obs = obsRes.summary;
      const real = findEl(obs, 'button', 'Real Button');
      const names = (obs.elements ?? []).map((el) => el.name);
      const shadowAbsent = !names.some((name) => String(name).includes('Shadow Hidden Button'));
      const frameAbsent = !names.some((name) => String(name).includes('Frame Button'));
      const gaps = obs.gaps ?? null;
      const gapsOk = Boolean(gaps && gaps.iframes === 1 && gaps.canvases === 1 && gaps.shadowRoots === 1);
      const pass = opened.json?.ok === true && obsRes.raw?.ok === true && Boolean(real) &&
        gapsOk && shadowAbsent && frameAbsent && obs.frameId === 'main';
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          openOk: opened.json?.ok ?? false,
          gaps,
          realButtonPresent: Boolean(real),
          heading: findEl(obs, 'heading', 'Gaps Page'),
          shadowButtonAbsent: shadowAbsent,
          frameButtonAbsent: frameAbsent,
          elementNames: names.slice(0, 12),
        },
      };
    });

    // 回到 index 做坐标映射矩阵
    const reopenIndex = await openSession(`${baseUrl}/index.html`);
    if (!(reopenIndex.json?.ok === true)) throw new Error('重新打开 index 失败');
    await waitFixtureWindow(app, FIXTURE_HOST, '/index.html');
    await sleep(250);

    if (primary) {
      const width = Math.max(640, Math.min(1000, primary.boundsDip.width - 240));
      const height = Math.max(420, Math.min(720, primary.boundsDip.height - 200));
      const safeBounds = {
        x: primary.boundsDip.x + Math.round((primary.boundsDip.width - width) / 2),
        y: primary.boundsDip.y + 60,
        width,
        height,
      };
      await fixtureWindowCall(app, FIXTURE_HOST, 'setBounds', { bounds: safeBounds });
      await sleep(300);
    }
    const safeWin = (await fixtureWindowCall(app, FIXTURE_HOST, 'snapshot')).window;

    // 8) 窗口移动：rect/ref 不变，spatialRect 随 contentBounds 平移
    await step('coordinate-mapping-window-move', async () => {
      const before = await observe('move-before');
      const beforeButton = findEl(before.summary, 'button', 'Primary Action');
      const winBefore = (await fixtureWindowCall(app, FIXTURE_HOST, 'snapshot')).window;
      const targetBounds = {
        x: winBefore.bounds.x + 60,
        y: winBefore.bounds.y + 40,
        width: winBefore.bounds.width,
        height: winBefore.bounds.height,
      };
      await fixtureWindowCall(app, FIXTURE_HOST, 'setBounds', { bounds: targetBounds });
      await sleep(350);
      const winAfter = (await fixtureWindowCall(app, FIXTURE_HOST, 'snapshot')).window;
      const after = await observe('move-after');
      const afterButton = findEl(after.summary, 'button', 'Primary Action');
      const boundsDelta = {
        x: round(winAfter.contentBounds.x - winBefore.contentBounds.x, 2),
        y: round(winAfter.contentBounds.y - winBefore.contentBounds.y, 2),
      };
      const spatialDelta = beforeButton?.spatialRect && afterButton?.spatialRect ? {
        x: round(afterButton.spatialRect.x - beforeButton.spatialRect.x, 2),
        y: round(afterButton.spatialRect.y - beforeButton.spatialRect.y, 2),
      } : null;
      const zoom = winAfter.zoom;
      const expectedSpatial = afterButton ? {
        x: round(winAfter.contentBounds.x + afterButton.rect.x * zoom, 2),
        y: round(winAfter.contentBounds.y + afterButton.rect.y * zoom, 2),
        width: round(afterButton.rect.width * zoom, 2),
        height: round(afterButton.rect.height * zoom, 2),
      } : null;
      const diff = afterButton?.spatialRect ? rectDiff(afterButton.spatialRect, expectedSpatial) : null;
      const maxDiff = diff ? maxAbs([diff.dx, diff.dy, diff.dw, diff.dh]) : null;
      const movedByRequested = Math.abs(boundsDelta.x - 60) <= 2 && Math.abs(boundsDelta.y - 40) <= 2;
      const spatialTracksBounds = spatialDelta &&
        Math.abs(spatialDelta.x - boundsDelta.x) <= 0.05 &&
        Math.abs(spatialDelta.y - boundsDelta.y) <= 0.05;
      const stableRef = beforeButton && afterButton &&
        beforeButton.elementRef === afterButton.elementRef &&
        before.summary.pageGeneration === after.summary.pageGeneration;
      const rectStable = beforeButton && afterButton && sameRect(beforeButton.rect, afterButton.rect, 0.01);
      const pass = before.raw?.ok === true && after.raw?.ok === true &&
        before.summary.coordinateMapping === 'screen' && after.summary.coordinateMapping === 'screen' &&
        movedByRequested && spatialTracksBounds && stableRef && rectStable &&
        maxDiff !== null && maxDiff <= 0.05;
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          windowBoundsBefore: winBefore.bounds,
          windowContentBoundsBefore: winBefore.contentBounds,
          windowBoundsAfter: winAfter.bounds,
          windowContentBoundsAfter: winAfter.contentBounds,
          boundsDelta, spatialDelta,
          beforeButtonSpatial: beforeButton?.spatialRect ?? null,
          afterButtonSpatial: afterButton?.spatialRect ?? null,
          expectedSpatialAfter: expectedSpatial,
          spatialDiff: diff,
          checks: { movedByRequested, spatialTracksBounds, stableRef, rectStable, maxDiff },
        },
      };
    });

    // 9) 缩放：zoom 1.25 后 viewport.dpr/rect/spatialRect 同步变化
    await step('coordinate-mapping-zoom', async () => {
      const before = await observe('zoom-before');
      const beforeButton = findEl(before.summary, 'button', 'Primary Action');
      await fixtureWindowCall(app, FIXTURE_HOST, 'setZoom', { zoom: 1.25 });
      await sleep(500);
      const winNow = (await fixtureWindowCall(app, FIXTURE_HOST, 'snapshot')).window;
      const after = await observe('zoom-1.25');
      const afterButton = findEl(after.summary, 'button', 'Primary Action');
      const expectedDpr = primary ? round(primary.scaleFactor * winNow.zoom, 4) : null;
      const observedDpr = after.summary.viewport?.dpr ?? null;
      const dprMatch = expectedDpr !== null && observedDpr !== null &&
        Math.abs(observedDpr - expectedDpr) <= Math.max(0.1, expectedDpr * 0.05);
      const expectedSpatial = afterButton ? {
        x: round(winNow.contentBounds.x + afterButton.rect.x * winNow.zoom, 2),
        y: round(winNow.contentBounds.y + afterButton.rect.y * winNow.zoom, 2),
        width: round(afterButton.rect.width * winNow.zoom, 2),
        height: round(afterButton.rect.height * winNow.zoom, 2),
      } : null;
      const diff = afterButton?.spatialRect ? rectDiff(afterButton.spatialRect, expectedSpatial) : null;
      const maxDiff = diff ? maxAbs([diff.dx, diff.dy, diff.dw, diff.dh]) : null;
      const refStable = Boolean(beforeButton && afterButton && beforeButton.elementRef === afterButton.elementRef);
      const genStable = before.summary.pageGeneration === after.summary.pageGeneration;
      let pass = false;
      let mode = 'unexpected';
      if (dprMatch) {
        mode = 'screen-expected';
        // 缩放后 CSS 布局宽度基本不变，spatialRect 宽度应约为缩放前的 1.25 倍（允许字体/取整抖动 2 DIP）
        const scaledSpatialOk = Boolean(beforeButton?.spatialRect && afterButton?.spatialRect &&
          afterButton.spatialRect.width > beforeButton.spatialRect.width &&
          Math.abs(afterButton.spatialRect.width - beforeButton.spatialRect.width * 1.25) <= 2 &&
          Math.abs(afterButton.spatialRect.height - beforeButton.spatialRect.height * 1.25) <= 2);
        pass = after.raw?.ok === true && after.summary.coordinateMapping === 'screen' &&
          refStable && genStable && maxDiff !== null && maxDiff <= 0.05 && scaledSpatialOk;
      } else {
        mode = 'dpr-mismatch-degrade';
        const allNull = (after.summary.elements ?? []).every((el) => el.spatialRect === null);
        pass = after.raw?.ok === true && after.summary.coordinateMapping === 'dom-only' && allNull &&
          refStable && genStable;
      }
      await fixtureWindowCall(app, FIXTURE_HOST, 'setZoom', { zoom: 1 });
      await sleep(400);
      const restored = await observe('zoom-restored');
      const restoredButton = findEl(restored.summary, 'button', 'Primary Action');
      const restoreRef = restoredButton?.elementRef === beforeButton?.elementRef;
      return {
        status: pass && restored.raw?.ok === true && restored.summary.coordinateMapping === 'screen' && restoreRef
          ? 'PASS' : 'FAIL',
        details: {
          mode,
          zoomFactor: winNow.zoom,
          expectedDpr, observedDpr, dprMatch,
          mappingBefore: before.summary.coordinateMapping,
          mappingAfter: after.summary.coordinateMapping,
          beforeButton: beforeButton ? { rect: beforeButton.rect, spatialRect: beforeButton.spatialRect, elementRef: beforeButton.elementRef } : null,
          afterButton: afterButton ? { rect: afterButton.rect, spatialRect: afterButton.spatialRect, elementRef: afterButton.elementRef } : null,
          expectedSpatialAfter: expectedSpatial,
          spatialDiff: diff,
          viewportAfter: after.summary.viewport,
          restoredMapping: restored.summary.coordinateMapping,
          restoredRefSame: restoreRef,
        },
      };
    });

    // 10) DPR 不一致（CDP 覆盖 deviceScaleFactor）应整体降级 dom-only，不伪造坐标
    await step('coordinate-mapping-dpr-mismatch-degrade', async () => {
      let fixturePage = null;
      for (const page of app.windows()) {
        if (page.isClosed()) continue;
        try {
          const pathname = await page.evaluate(() => location.pathname);
          if (pathname === '/index.html') { fixturePage = page; break; }
        } catch { /* ignore */ }
      }
      if (!fixturePage) {
        return { status: 'UNCOVERED', details: { reason: '未拿到 fixture 的 Playwright Page，无法通过 CDP 覆盖 deviceScaleFactor' } };
      }
      let cdp = null;
      try {
        cdp = await fixturePage.context().newCDPSession(fixturePage);
        const dims = await fixturePage.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio }));
        const mismatchScale = primary && Math.abs(primary.scaleFactor - 1) < 0.01 ? 2 : 1;
        await cdp.send('Emulation.setDeviceMetricsOverride', {
          width: dims.width, height: dims.height, deviceScaleFactor: mismatchScale, mobile: false,
        });
        await sleep(250);
        const forced = await fixturePage.evaluate(() => window.devicePixelRatio);
        const obsRes = await observe('dpr-mismatch');
        const allNull = (obsRes.summary.elements ?? []).every((el) => el.spatialRect === null);
        await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
        await cdp.detach().catch(() => {});
        await sleep(300);
        const restored = await observe('dpr-mismatch-restored');
        const pass = obsRes.raw?.ok === true && obsRes.summary.coordinateMapping === 'dom-only' && allNull &&
          restored.raw?.ok === true && restored.summary.coordinateMapping === 'screen';
        return {
          status: pass ? 'PASS' : 'FAIL',
          details: {
            forcedDpr: forced, displayScaleFactor: primary?.scaleFactor ?? null,
            mapping: obsRes.summary.coordinateMapping, allSpatialNull: allNull,
            restoredMapping: restored.summary.coordinateMapping,
          },
        };
      } catch (error) {
        try { await cdp?.detach?.(); } catch { /* ignore */ }
        return { status: 'UNCOVERED', details: { reason: `CDP deviceScaleFactor 覆盖不可用：${sanitizeError(error)}` } };
      }
    });

    // 11) 窗口隐藏：整体 dom-only，spatialRect 全 null；showInactive 恢复
    await step('coordinate-mapping-hidden-dom-only', async () => {
      const hidden = await fixtureWindowCall(app, FIXTURE_HOST, 'hide');
      await sleep(300);
      const hiddenSnap = (await fixtureWindowCall(app, FIXTURE_HOST, 'snapshot')).window;
      const obsHidden = await observe('window-hidden');
      const allNullHidden = (obsHidden.summary.elements ?? []).every((el) => el.spatialRect === null);
      const shown = await fixtureWindowCall(app, FIXTURE_HOST, 'showInactive');
      await sleep(350);
      const obsShown = await observe('window-shown-inactive');
      const pass = hidden.ok && hiddenSnap.visible === false &&
        obsHidden.raw?.ok === true && obsHidden.summary.coordinateMapping === 'dom-only' && allNullHidden &&
        shown.ok && obsShown.raw?.ok === true && obsShown.summary.coordinateMapping === 'screen';
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          hiddenVisible: hiddenSnap.visible,
          hiddenMapping: obsHidden.summary.coordinateMapping,
          hiddenAllSpatialNull: allNullHidden,
          shownVisible: (await fixtureWindowCall(app, FIXTURE_HOST, 'snapshot')).window.visible,
          shownMapping: obsShown.summary.coordinateMapping,
          hiddenPrimaryButton: findEl(obsHidden.summary, 'button', 'Primary Action'),
        },
      };
    });

    // 12) 窗口最小化：dom-only；restore 后恢复 screen
    await step('coordinate-mapping-minimized-dom-only', async () => {
      await fixtureWindowCall(app, FIXTURE_HOST, 'minimize');
      await sleep(450);
      const minSnap = (await fixtureWindowCall(app, FIXTURE_HOST, 'snapshot')).window;
      if (!minSnap.minimized) {
        await fixtureWindowCall(app, FIXTURE_HOST, 'restore').catch(() => null);
        await sleep(300);
        return { status: 'UNCOVERED', details: { reason: '窗口未进入最小化状态（isMinimized=false）', window: minSnap } };
      }
      const obsMin = await observe('window-minimized');
      const allNullMin = (obsMin.summary.elements ?? []).every((el) => el.spatialRect === null);
      await fixtureWindowCall(app, FIXTURE_HOST, 'restore');
      await sleep(500);
      const restoredSnap = (await fixtureWindowCall(app, FIXTURE_HOST, 'snapshot')).window;
      const obsRestored = await observe('window-restored');
      const pass = minSnap.minimized === true &&
        obsMin.raw?.ok === true && obsMin.summary.coordinateMapping === 'dom-only' && allNullMin &&
        restoredSnap.minimized === false && obsRestored.raw?.ok === true &&
        obsRestored.summary.coordinateMapping === 'screen';
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          minimized: minSnap.minimized,
          minimizedMapping: obsMin.summary.coordinateMapping,
          minimizedAllSpatialNull: allNullMin,
          restoredMinimized: restoredSnap.minimized,
          restoredMapping: obsRestored.summary.coordinateMapping,
        },
      };
    });

    // 13) 部分离屏/跨屏边缘：窗口越出显示器边界应 dom-only；恢复后 screen
    await step('coordinate-mapping-partial-offscreen-dom-only', async () => {
      if (!primary) return { status: 'UNCOVERED', details: { reason: '无显示器几何数据' } };
      const cur = (await fixtureWindowCall(app, FIXTURE_HOST, 'snapshot')).window;
      const offBounds = {
        x: primary.boundsDip.x + primary.boundsDip.width - Math.round(cur.bounds.width / 2),
        y: cur.bounds.y,
        width: cur.bounds.width,
        height: cur.bounds.height,
      };
      await fixtureWindowCall(app, FIXTURE_HOST, 'setBounds', { bounds: offBounds });
      await sleep(400);
      const offWin = (await fixtureWindowCall(app, FIXTURE_HOST, 'snapshot')).window;
      const cb = offWin.contentBounds;
      const extendsBeyond = cb.x + cb.width > primary.boundsDip.x + primary.boundsDip.width + 0.5;
      if (!extendsBeyond) {
        await fixtureWindowCall(app, FIXTURE_HOST, 'setBounds', { bounds: safeWin.bounds });
        await sleep(300);
        return {
          status: 'UNCOVERED',
          details: { reason: 'OS 将窗口约束回显示器内，未形成部分离屏场景', requested: offBounds, actualContentBounds: cb },
        };
      }
      const obsOff = await observe('window-partial-offscreen');
      const allNullOff = (obsOff.summary.elements ?? []).every((el) => el.spatialRect === null);
      await fixtureWindowCall(app, FIXTURE_HOST, 'setBounds', { bounds: safeWin.bounds });
      await sleep(400);
      const obsBack = await observe('window-offscreen-restored');
      const pass = obsOff.raw?.ok === true && obsOff.summary.coordinateMapping === 'dom-only' && allNullOff &&
        obsBack.raw?.ok === true && obsBack.summary.coordinateMapping === 'screen';
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          requestedBounds: offBounds,
          actualContentBounds: cb,
          displayBoundsDip: primary.boundsDip,
          mapping: obsOff.summary.coordinateMapping,
          allSpatialNull: allNullOff,
          restoredMapping: obsBack.summary.coordinateMapping,
        },
      };
    });

    // 14) 多显示器/不同 DPR：逐个真实副屏移动窗口验证（含跨 DPI 屏幕），无副屏则 UNCOVERED
    await step('coordinate-mapping-multi-display', async () => {
      const secondaryDisplays = displays.filter((d) => d.displayId !== primary?.displayId);
      if (!secondaryDisplays.length) {
        return {
          status: 'UNCOVERED',
          details: {
            reason: '当前环境仅 1 块物理显示器，无法真机验证跨显示器/不同 DPR 映射（不伪造）',
            displayCount: displays.length,
            scales: displays.map((d) => d.scaleFactor),
          },
        };
      }
      const results = [];
      for (const secondary of secondaryDisplays) {
        const width = Math.max(640, Math.min(1000, secondary.boundsDip.width - 120));
        const height = Math.max(420, Math.min(720, secondary.boundsDip.height - 160));
        const bounds = {
          x: secondary.boundsDip.x + Math.round((secondary.boundsDip.width - width) / 2),
          y: secondary.boundsDip.y + 60,
          width,
          height,
        };
        await fixtureWindowCall(app, FIXTURE_HOST, 'setBounds', { bounds });
        await sleep(500);
        const winNow = (await fixtureWindowCall(app, FIXTURE_HOST, 'snapshot')).window;
        const obs = await observe(`multi-display-${secondary.displayId}`);
        const button = findEl(obs.summary, 'button', 'Primary Action');
        const dprExpected = round(secondary.scaleFactor * winNow.zoom, 4);
        const dprObserved = obs.summary.viewport?.dpr ?? null;
        const dprMatch = dprObserved !== null && Math.abs(dprObserved - dprExpected) <= Math.max(0.1, dprExpected * 0.05);
        const mappedToSecondary = button?.spatialRect?.displayId === secondary.displayId;
        const expectedSpatial = button ? {
          x: round(winNow.contentBounds.x + button.rect.x * winNow.zoom, 2),
          y: round(winNow.contentBounds.y + button.rect.y * winNow.zoom, 2),
          width: round(button.rect.width * winNow.zoom, 2),
          height: round(button.rect.height * winNow.zoom, 2),
        } : null;
        const diff = button?.spatialRect ? rectDiff(button.spatialRect, expectedSpatial) : null;
        const maxDiff = diff ? maxAbs([diff.dx, diff.dy, diff.dw, diff.dh]) : null;
        const displayPass = obs.raw?.ok === true &&
          (dprMatch
            ? (obs.summary.coordinateMapping === 'screen' && mappedToSecondary && maxDiff !== null && maxDiff <= 0.05 &&
              button?.spatialRect?.scaleFactor === secondary.scaleFactor)
            : (obs.summary.coordinateMapping === 'dom-only' &&
              (obs.summary.elements ?? []).every((el) => el.spatialRect === null)));
        results.push({
          displayId: secondary.displayId,
          scaleFactor: secondary.scaleFactor,
          boundsDip: secondary.boundsDip,
          windowContentBounds: winNow.contentBounds,
          coordinateMapping: obs.summary.coordinateMapping,
          dprExpected, dprObserved, dprMatch,
          mappedToSecondary,
          buttonSpatial: button?.spatialRect ?? null,
          expectedSpatial, spatialDiff: diff,
          pass: displayPass,
        });
      }
      await fixtureWindowCall(app, FIXTURE_HOST, 'setBounds', { bounds: safeWin.bounds });
      await sleep(400);
      const restoredObs = await observe('multi-display-restored-primary');
      const pass = results.every((r) => r.pass) &&
        restoredObs.raw?.ok === true && restoredObs.summary.coordinateMapping === 'screen';
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          displayCount: displays.length,
          scales: displays.map((d) => d.scaleFactor),
          secondaryDisplays: results,
          restoredMapping: restoredObs.summary.coordinateMapping,
        },
      };
    });

    // 15) runId 不匹配 / 会话关闭后失效
    await step('session-runid-mismatch-and-close', async () => {
      const mismatch = await channelPost(discovery, '/browser/observe', { runId: `${runId}-missing`, maxElements: 10 });
      const closed = await channelPost(discovery, '/browser/close', { runId });
      const afterClose = await channelPost(discovery, '/browser/observe', { runId, maxElements: 10 });
      const closedAgain = await channelPost(discovery, '/browser/close', { runId });
      const pass = mismatch.json?.ok === false && mismatch.json?.error === 'NO_SESSION' &&
        closed.json?.ok === true && afterClose.json?.ok === false && afterClose.json?.error === 'NO_SESSION' &&
        closedAgain.json?.ok === false && closedAgain.json?.error === 'NO_SESSION';
      return {
        status: pass ? 'PASS' : 'FAIL',
        details: {
          runIdMismatch: mismatch.json,
          close: closed.json,
          observeAfterClose: afterClose.json,
          closeAgain: closedAgain.json,
        },
      };
    });

    notes.push('仅通过隔离 Electron 控制通道调用 /browser/open（fixture 会话装载）、/browser/observe（只读）、/browser/close；未调用 click/type/focus/window_focus/appLaunch/browserClick/browserType。');
    notes.push('fixture 页面由本地 127.0.0.1 HTTP 服务提供，通过本次测试 Electron 进程命令行 --host-resolver-rules 将 wbfm-fixture.test 映射到 127.0.0.1（不改 hosts/系统环境，浏览器域名 guard 仍按非私网域名规则执行并传入 allowDomains）。');
    notes.push('窗口移动/隐藏/最小化/缩放与页面滚动/DOM 变更均由隔离测试 harness 或 fixture 页内脚本触发，观察调用本身只读。');
    notes.push('证据仅保留合成 fixture 元素摘要、矩形与代际；未保存页面输入值、密码值或完整敏感 URL（只保留域名与哈希）。');
    notes.push('本机 node_modules/electron/dist 目录 ACL 被写入 AppContainer 包 SID 后 Electron 45 启动会报 ALL APPLICATION PACKAGES 缺失 FATAL；脚本每次运行前把既有 Electron 二进制复制到隔离临时目录启动以绕过该宿主 ACL 问题，未修改仓库/系统 ACL、未安装或升级依赖。');

    await writeFile(path.join(rawDir, 'task4-raw-observations.json'), `${JSON.stringify({ checks, observations, env }, null, 2)}\n`, 'utf8');
    const failures = checks.filter((c) => c.status === 'FAIL');
    const uncovered = checks.filter((c) => c.status === 'UNCOVERED');
    const cleanup = await cleanupRuntime({
      electron: resourceState.electron,
      next: resourceState.next,
      fixtureServer: resourceState.fixtureServer,
      ports,
      electronPid: resourceState.electron?.pid ?? null,
    });
    resourceState = null;
    const evidence = {
      schema: '7.9-task4-browser-observe-evidence-v1',
      task: 'v7.9 Task 4',
      capturedAt: new Date().toISOString(),
      startedAt,
      script: 'scripts/avatar/v79-task4-browser-observe.mjs',
      runCommand: 'node scripts/avatar/v79-task4-browser-observe.mjs',
      passed: failures.length === 0,
      status: failures.length === 0 ? (uncovered.length ? 'passed-with-uncovered' : 'passed') : 'failed',
      summary: {
        total: checks.length,
        passed: checks.filter((c) => c.status === 'PASS').length,
        failed: failures.length,
        uncovered: uncovered.length,
      },
      environment: env,
      ports: {
        nextDev: DEV_PORT,
        electronDebug: DEBUG_PORT,
        fixtureHttp: FIXTURE_PORT,
        fixtureHostLabel: FIXTURE_HOST,
      },
      isolation: {
        dataRootLabel: 'D:/caches/temp/wbfm-v79-task4/data',
        userDataLabel: 'D:/caches/temp/wbfm-v79-task4/user-data',
        hostResolverRuleOnlyInElectronArgs: true,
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
    blockers.push({ stage: 'task4-run', message });
    const cleanup = await cleanupRuntime({
      electron: resourceState?.electron,
      next: resourceState?.next,
      fixtureServer: resourceState?.fixtureServer,
      ports,
      electronPid: resourceState?.electron?.pid ?? null,
    });
    resourceState = null;
    // 启动失败也落一份阻塞证据，避免谎称真机通过
    const evidence = {
      schema: '7.9-task4-browser-observe-evidence-v1',
      task: 'v7.9 Task 4',
      capturedAt: new Date().toISOString(),
      startedAt,
      script: 'scripts/avatar/v79-task4-browser-observe.mjs',
      runCommand: 'node scripts/avatar/v79-task4-browser-observe.mjs',
      passed: false,
      status: blockers.some((b) => /端口已被占用/.test(b.message)) ? 'blocked-port-busy' : 'blocked',
      summary: { total: checks.length, passed: checks.filter((c) => c.status === 'PASS').length, failed: checks.filter((c) => c.status === 'FAIL').length, uncovered: checks.filter((c) => c.status === 'UNCOVERED').length },
      environment: {
        os: os.platform(), node: process.version, fixtureHost: FIXTURE_HOST,
        dataRootLabel: 'D:/caches/temp/wbfm-v79-task4/data',
      },
      ports: { nextDev: DEV_PORT, electronDebug: DEBUG_PORT, fixtureHttp: FIXTURE_PORT },
      matrix: checks,
      failures: checks.filter((c) => c.status === 'FAIL'),
      uncovered: checks.filter((c) => c.status === 'UNCOVERED'),
      observations,
      cleanup,
      blockers,
      notes: ['真机流程未完整执行；详见 blockers/cleanup。'],
    };
    await mkdir(path.dirname(outPath), { recursive: true });
    await writeFile(outPath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
    console.error(`[v79-t4] BLOCKED: ${message}`);
    console.log(JSON.stringify({ outPath, status: evidence.status, blockers, cleanup }, null, 2));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[v79-t4] fatal: ${sanitizeError(error)}`);
    process.exitCode = 1;
  });
}
