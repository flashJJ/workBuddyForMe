import { randomBytes } from 'node:crypto';
import { fork, spawn, type ChildProcess, type ForkOptions } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  INTERNAL_CONTROL_TOKEN_HEADER,
  INTERNAL_CONTROL_TOKEN_ENV,
  INTERNAL_CONTROL_TOKEN_MIN_LENGTH,
} from '@wbfm/shared/schemas';
import { HEALTH_TIMEOUT_MS, HEALTH_INTERVAL_MS, STOP_TIMEOUT_MS, resolveDataRoot, resolveNodeRuntimePath } from './config';
import { getDesktopInternalControlToken } from './computer/internal';
import { renderCipherBootstrap } from './cipher-bootstrap';
import { getFreePort, waitForServer } from './wait-for-server';

/** 测试可注入的 fork 函数签名 */
type ForkFn = (modulePath: string, args: string[], options: ForkOptions) => ChildProcess;

interface CipherRef {
  url: string;
  token: string;
}

/** 托管 fork 监听契约（v7.10 R1-2）：强制绑定回环，非回环写能力 fail-closed */
const MANAGED_LOOPBACK_HOST = '127.0.0.1';

interface StartServerOptions {
  userDataDir: string;
  serverPath: string;
  cipher: CipherRef;
  /** v7.10：desktop main 持有的内部核销凭证（仅注入 core 闭包；不落盘/不进发现文件） */
  internalToken?: string;
  /** 应用版本（主进程 app.getVersion()）；注入给托管服务供 health/system API 读取 */
  appVersion?: string;
  /** v4.5：启动画面阶段打点 */
  onForked?: () => void;
  onHealthy?: () => void;
  /** 测试注入 */
  forkImpl?: ForkFn;
  waitImpl?: typeof waitForServer;
  /** 测试注入：健康检查失败时的子进程回收 */
  stopImpl?: typeof stopChild;
  portPicker?: () => Promise<number>;
  /** v7.70 REL-03：复用端口/令牌（应用内重启时保持既有窗口 token 仍有效） */
  port?: number;
  token?: string;
  /** v7.70 REL-03：非主动停止时的运行期退出通知（用于监督重启） */
  onExit?: (info: { code: number | null; signal: NodeJS.Signals | null }) => void;
  /** 测试注入：优雅关闭握手与等待 */
  shutdownFetchImpl?: typeof fetch;
  gracefulStopTimeoutMs?: number;
}

export interface ManagedServer {
  url: string;
  token: string;
  port: number;
  stop(): Promise<void>;
}

/**
 * fork Next standalone server.js：
 * - 随机端口 + 随机 bearer token，仅绑定 127.0.0.1
 * - WBFM_SERVER_MANAGED=1 启用 token 守卫
 * - --require 注入 safeStorage 回环桥引导
 */
export async function startManagedServer(options: StartServerOptions): Promise<ManagedServer> {
  const { userDataDir, serverPath, cipher } = options;
  const doFork = (options.forkImpl ?? fork) as ForkFn;
  const doWait = options.waitImpl ?? waitForServer;
  const doStop = options.stopImpl ?? stopChild;
  const pickPort = options.portPicker ?? (() => getFreePort());
  const doShutdownFetch = options.shutdownFetchImpl ?? fetch;

  const port = options.port ?? await pickPort();
  const token = options.token ?? randomBytes(24).toString('hex');
  const internalToken = options.internalToken && options.internalToken.length >= INTERNAL_CONTROL_TOKEN_MIN_LENGTH
    ? options.internalToken
    : getDesktopInternalControlToken();
  const url = `http://${MANAGED_LOOPBACK_HOST}:${port}`;

  const bootstrapPath = path.join(userDataDir, 'cipher-bootstrap.cjs');
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.writeFileSync(bootstrapPath, renderCipherBootstrap(cipher), { mode: 0o600 });

  // v0.9：MCP stdio bin 与内置 Node 路径（注入给 web 进程，供系统信息/UI 生成 spawn 命令行）
  const nodeRuntime = resolveNodeRuntimePath(serverPath);
  const mcpBinPath = path.join(path.dirname(serverPath), '..', '..', 'mcp-server', 'mcp-server.cjs');
  // v5.2 M3：沙箱宿主脚本（prepare-server 归集到 resources/sandbox/host.mjs）
  const sandboxHostPath = path.join(path.dirname(serverPath), '..', '..', 'sandbox', 'host.mjs');

  const child = doFork(serverPath, [], {
    // 优先用打包内置的真实 Node（与归集 node_modules 的原生模块同 ABI）；
    // Electron 默认以内置 Node 运行 fork 子进程，会导致 better-sqlite3 dlopen 失败
    execPath: nodeRuntime ?? undefined,
    execArgv: ['--require', bootstrapPath],
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      // v7.10 R1-2 监听契约：覆盖 process.env.HOSTNAME，固定回环绑定
      HOSTNAME: MANAGED_LOOPBACK_HOST,
      WBFM_SERVER_MANAGED: '1',
      WBFM_TOKEN: token,
      [INTERNAL_CONTROL_TOKEN_ENV]: internalToken,
      WBFM_DATA_ROOT: resolveDataRoot(userDataDir),
      // 内置 node 直接 spawn 时没有 npm_package_version，显式注入防安装版 health 报 0.1.0
      APP_VERSION: options.appVersion ?? process.env.npm_package_version ?? '0.0.0-dev',
      ...(nodeRuntime ? { WBFM_MCP_NODE: nodeRuntime } : {}),
      ...(fs.existsSync(mcpBinPath) ? { WBFM_MCP_BIN: mcpBinPath } : {}),
      ...(fs.existsSync(sandboxHostPath) ? { WBFM_SANDBOX_HOST: sandboxHostPath } : {}),
    },
    // Electron 环境下 fork 强制要求 stdio 含 'ipc'（ERR_CHILD_PROCESS_IPC_REQUIRED）
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  child.stdout?.on('data', (chunk: Buffer) => process.stdout.write(`[server] ${chunk}`));
  child.stderr?.on('data', (chunk: Buffer) => process.stderr.write(`[server] ${chunk}`));
  // fork 异常必须可见：否则 waitForServer 只会空转至超时，无从定位
  child.on('error', (error) => {
    console.error(`[server] fork error:`, error);
  });
  let ready = false;
  let stopping = false;
  child.once('exit', (code, signal) => {
    console.error(`[server] 子进程退出 code=${code} signal=${signal}`);
    if (ready && !stopping) options.onExit?.({ code: code ?? null, signal: signal ?? null });
  });

  options.onForked?.();
  try {
    await doWait(url, token, { timeoutMs: HEALTH_TIMEOUT_MS, intervalMs: HEALTH_INTERVAL_MS });
  } catch (error) {
    // 健康检查失败（超时/端口竞态/子进程异常）必须回收已 fork 的服务进程：
    // 否则应用退出后它仍占着端口与数据目录，下次启动更容易继续失败。
    stopping = true;
    await doStop(child);
    throw error;
  }
  options.onHealthy?.();
  ready = true;

  return {
    url,
    token,
    port,
    stop: async () => {
      if (stopping) return;
      stopping = true;
      if (child.killed || child.exitCode !== null || !child.pid) return;
      // v7.70 REL-03：先走内部关闭握手，让服务停定时器 / 断 MCP / 检查点并退出；
      // 握手失败或超时再走原有强杀兜底，避免正常退出也直接 taskkill /F。
      const accepted = await requestGracefulShutdown(
        doShutdownFetch,
        url,
        internalToken,
        Math.min(1500, options.gracefulStopTimeoutMs ?? STOP_TIMEOUT_MS),
      );
      if (accepted && await waitForChildExit(child, options.gracefulStopTimeoutMs ?? STOP_TIMEOUT_MS)) return;
      await doStop(child);
    },
  };
}

async function requestGracefulShutdown(
  fetchImpl: typeof fetch,
  url: string,
  internalToken: string,
  timeoutMs: number,
): Promise<boolean> {
  try {
    const res = await fetchImpl(`${url}/api/internal/v1/shutdown`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [INTERNAL_CONTROL_TOKEN_HEADER]: internalToken,
      },
      body: '{}',
      signal: AbortSignal.timeout(timeoutMs),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** 等待子进程自行退出；超时返回 false，由调用方决定是否强杀。 */
function waitForChildExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (child.exitCode !== null || child.killed) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (exited: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(exited);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    child.once('exit', () => finish(true));
  });
}

/** stopChild 选项（timeout 默认 STOP_TIMEOUT_MS；platform/spawnImpl 供测试注入） */
type SpawnLike = (command: string, args: string[], options: { stdio: 'ignore' }) => ChildProcess;
interface StopChildOptions {
  timeoutMs?: number;
  platform?: NodeJS.Platform;
  spawnImpl?: SpawnLike;
}

/**
 * 优雅退出：SIGTERM → 等待 → SIGKILL 兜底，确保端口回收。
 * Windows 上 kill()=TerminateProcess，不给服务进程跑清理钩子的机会，
 * fork 出的 MCP 子进程会变孤儿——改用 taskkill /T /F 杀整棵进程树。
 */
export function stopChild(child: ChildProcess, options: StopChildOptions = {}): Promise<void> {
  const timeoutMs = options.timeoutMs ?? STOP_TIMEOUT_MS;
  if (child.killed || child.exitCode !== null || !child.pid) return Promise.resolve();
  if ((options.platform ?? process.platform) === 'win32') {
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        resolve();
      }, timeoutMs);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      if (child.pid) {
        const doSpawn = options.spawnImpl ?? spawn;
        const killer = doSpawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
        killer.on('error', () => child.kill('SIGKILL'));
      } else {
        child.kill('SIGKILL');
      }
    });
  }
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve();
    }, timeoutMs);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill('SIGTERM');
  });
}
