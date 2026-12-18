/**
 * v7.9 Task 2/4 隔离真机工装公共运行时：
 * - 独立 data 根 + 独立 userData + 独立 Next dev/Electron 端口；
 * - 启动前端口占用检查、结束后进程/端口清理确认；
 * - 通过隔离 Electron 控制通道发现文件访问只读路由。
 * 仅测试工装使用；不修改产品源码、不写真实用户数据。
 */
import { spawn, spawnSync } from 'node:child_process';
import {
  closeSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync, appendFileSync,
} from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electronLauncher } from 'playwright';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '..', '..');
export const DESKTOP_DIR = path.join(REPO_ROOT, 'apps', 'desktop');
export const ELECTRON_EXE = path.join(REPO_ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
export const SANDBOX_HOST = path.join(REPO_ROOT, 'packages', 'sandbox', 'src', 'host-entry.mjs');
export const DEFAULT_TEMPLATE_DATA = 'D:/caches/temp/wbfm-v74-vrm1/data';
export const CHANNEL_FILE_NAME = 'computer-channel.json';

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function killTree(pid) {
  if (!pid) return;
  try {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  } catch { /* ignore */ }
}

export function pidAlive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

export function isPortListening(port, timeoutMs = 600) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

export async function requirePortsFree(ports) {
  const busy = [];
  for (const port of ports) {
    if (await isPortListening(port)) busy.push(port);
  }
  if (busy.length) throw new Error(`端口已被占用，请先清理残留进程：${busy.join(',')}`);
}

/** 准备隔离数据根：复制既有测试模板（如有）并清掉可能残留的控制通道发现文件。 */
export function prepareIsolatedData(dataRoot, template = DEFAULT_TEMPLATE_DATA) {
  if (!existsSync(dataRoot)) {
    mkdirSync(path.dirname(dataRoot), { recursive: true });
    if (existsSync(template)) cpSync(template, dataRoot, { recursive: true });
    else mkdirSync(dataRoot, { recursive: true });
  }
  const staleDiscovery = path.join(dataRoot, CHANNEL_FILE_NAME);
  if (existsSync(staleDiscovery)) rmSync(staleDiscovery, { force: true });
  mkdirSync(path.join(dataRoot, 'logs'), { recursive: true });
  return dataRoot;
}

export async function startNextDev({ port, dataRoot, rawDir, label = 'next' }) {
  if (await isPortListening(port)) throw new Error(`端口 ${port} 已被占用，先清理残留 dev 进程`);
  mkdirSync(rawDir, { recursive: true });
  const logPath = path.join(rawDir, `${label}-next-dev.log`);
  const fd = openSync(logPath, 'a');
  const child = spawn('pnpm', [
    '--filter', '@wbfm/web', 'exec', 'next', 'dev', '-H', '127.0.0.1', '-p', String(port), '--turbopack',
  ], {
    cwd: REPO_ROOT,
    shell: true,
    stdio: ['ignore', fd, fd],
    env: {
      ...process.env,
      WBFM_DATA_ROOT: dataRoot,
      WBFM_SANDBOX_HOST: SANDBOX_HOST,
      NODE_OPTIONS: process.env.NODE_OPTIONS ?? '--max-old-space-size=4096',
    },
  });
  let exited = false;
  child.on('exit', () => { exited = true; });
  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 120_000;
  for (;;) {
    if (exited) throw new Error(`Next dev 提前退出，见 ${logPath}`);
    try {
      const res = await fetch(url, { method: 'GET' });
      if (res.status > 0) break;
    } catch { /* not ready */ }
    if (Date.now() > deadline) throw new Error(`等待 Next dev 超时：${url}`);
    await sleep(500);
  }
  return {
    child,
    logPath,
    stop: async () => {
      killTree(child.pid);
      try { closeSync(fd); } catch { /* ignore */ }
      await sleep(800);
    },
  };
}

/**
 * 启动隔离 Electron：独立 userData（阻止单实例锁冲突与首启桌宠加载）、独立 debug 端口。
 * extraArgs 只影响本次测试 Electron 进程（例如 fixture 域名解析映射），不改系统环境。
 */
export async function launchIsolatedElectron({
  dataRoot, userDataDir, rawDir, devUrl, debugPort, extraArgs = [], label = 'electron', electronExe = ELECTRON_EXE,
}) {
  mkdirSync(userDataDir, { recursive: true });
  mkdirSync(rawDir, { recursive: true });
  const marker = path.join(userDataDir, 'pet-first-run.json');
  if (!existsSync(marker)) {
    writeFileSync(marker, JSON.stringify({ openedAt: new Date().toISOString(), closedByUser: true }), 'utf8');
  }
  const logPath = path.join(rawDir, `${label}.log`);
  const app = await electronLauncher.launch({
    executablePath: electronExe,
    args: ['.', '--no-proxy-server', ...extraArgs],
    cwd: DESKTOP_DIR,
    timeout: 120_000,
    env: {
      ...process.env,
      WBFM_DEV: '1',
      WBFM_DEV_SERVER_URL: devUrl,
      WBFM_DEBUG_PORT: String(debugPort),
      WBFM_DATA_ROOT: dataRoot,
      WBFM_USER_DATA_DIR: userDataDir,
      WBFM_SANDBOX_HOST: SANDBOX_HOST,
    },
  });
  const proc = app.process();
  const pipe = (chunk) => { try { appendFileSync(logPath, chunk); } catch { /* ignore */ } };
  proc.stdout?.on('data', pipe);
  proc.stderr?.on('data', pipe);
  return { app, logPath, pid: proc.pid ?? null };
}

export async function waitForDiscovery(dataRoot, timeoutMs = 90_000) {
  const file = path.join(dataRoot, CHANNEL_FILE_NAME);
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (existsSync(file)) {
      try {
        const info = JSON.parse(readFileSync(file, 'utf8'));
        if (info?.url && info?.token) return { ...info, file };
      } catch { /* 写入中，稍后重试 */ }
    }
    if (Date.now() > deadline) throw new Error(`等待控制通道发现文件超时：${file}`);
    await sleep(250);
  }
}

export async function channelPost(discovery, route, body = {}, timeoutMs = 20_000) {
  const res = await fetch(`${discovery.url}${route}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${discovery.token}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  let json = null;
  try { json = await res.json(); } catch { /* non-json */ }
  return { status: res.status, json };
}

/** 关闭 Electron/Next/HTTP fixture 并确认端口无监听、Electron 根进程已退出。 */
export async function cleanupRuntime({ electron, next, fixtureServer, ports, electronPid }) {
  const steps = { electronClose: null, electronKill: null, nextStop: null, fixtureClose: null };
  try {
    await electron?.app?.close();
    steps.electronClose = 'ok';
  } catch (error) {
    steps.electronClose = `error:${String(error?.message ?? error).slice(0, 120)}`;
  }
  const deadline = Date.now() + 6000;
  while (electronPid && pidAlive(electronPid) && Date.now() < deadline) await sleep(200);
  if (electronPid && pidAlive(electronPid)) {
    killTree(electronPid);
    steps.electronKill = 'taskkill-tree';
    await sleep(800);
  } else if (electronPid) {
    steps.electronKill = 'not-needed';
  }
  try {
    if (next) { await next.stop(); steps.nextStop = 'ok'; } else steps.nextStop = 'not-started';
  } catch (error) {
    steps.nextStop = `error:${String(error?.message ?? error).slice(0, 120)}`;
  }
  try {
    if (fixtureServer) {
      fixtureServer.closeAllConnections?.();
      await new Promise((resolve) => fixtureServer.close(() => resolve()));
      steps.fixtureClose = 'ok';
    } else steps.fixtureClose = 'not-started';
  } catch (error) {
    steps.fixtureClose = `error:${String(error?.message ?? error).slice(0, 120)}`;
  }
  const portStates = {};
  for (const port of ports) {
    let free = false;
    for (let i = 0; i < 40; i += 1) {
      if (!(await isPortListening(port))) { free = true; break; }
      await sleep(200);
    }
    portStates[String(port)] = free ? 'free' : 'LISTENING';
  }
  return {
    steps,
    portStates,
    electronProcessAlive: electronPid ? pidAlive(electronPid) : null,
    allPortsFree: Object.values(portStates).every((v) => v === 'free'),
  };
}

export function sanitizeError(value) {
  return String(value?.message ?? value ?? '')
    .replace(/([?&])[^#\s"'<>]*/g, '$1[QUERY_REDACTED]')
    .replace(/\b(?:[A-Z]:\\|\/(?:home|Users|tmp|private\/tmp)\/)[^\s"'<>]+/gi, '[LOCAL_PATH]')
    .slice(0, 240);
}

export function round(value, digits = 2) {
  return Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
}

export function parseCliArgs(argv, defaults) {
  const options = { ...defaults };
  for (let i = 0; i < argv.length; i += 1) {
    const [key, inline] = argv[i].split('=', 2);
    if (!key.startsWith('--')) throw new Error(`未知参数：${argv[i]}`);
    const name = key.slice(2).replace(/-([a-z])/g, (_m, c) => c.toUpperCase());
    if (!(name in options)) throw new Error(`未知参数：${key}`);
    const value = inline ?? argv[++i];
    options[name] = typeof options[name] === 'number' ? Number(value) : value;
  }
  return options;
}
