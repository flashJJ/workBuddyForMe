import { execFile } from 'node:child_process';
import path from 'node:path';
import type { SearxngDeployResult } from '@wbfm/shared/search';
import {
  defaultProbeEngine,
  ensureConfigDir,
  tuneEngines,
  waitReady,
  SEARXNG_CONTAINER,
  type CommandResult,
  type RunCommand,
} from './searxng-tuning';
import { defaultPickPort, portAvailable } from './searxng-port';

export { SEARXNG_CONTAINER };
export type { CommandResult, RunCommand };

/**
 * 桌面端一键部署 SearXNG（v2.17 联网搜索的本地出口）。
 *
 * 设计取舍：
 * - 只用 Docker：SearXNG 需要上游引擎与反爬维护，自己实现等于重造搜索引擎；
 * - 容器名固定、幂等：已存在则复跑 `docker start`，地址取 `docker port` 实际映射；
 * - 端口可指定（1024..65535），不指定时从候选里挑空闲端口；映射只绑 127.0.0.1；
 * - 配置文件写在 userData 下，`formats` 必须显式含 json，否则应用拿不到结果。
 */

const IMAGE = 'searxng/searxng:latest';
const CONTAINER_PORT = 8080;
const MIN_PORT = 1024;
const MAX_PORT = 65535;
const READY_TIMEOUT_MS = 120_000;
/** 首次 docker run 可能包含镜像拉取，给足预算 */
const RUN_TIMEOUT_MS = 600_000;

export interface SearxngDeployDeps {
  /** 配置目录（<userData>/searxng），映射到容器 /etc/searxng */
  dataDir: string;
  /** 指定宿主端口（1024..65535）；缺省从候选里挑空闲端口 */
  requestedPort?: number;
  run?: RunCommand;
  /** 探活：GET /search?q=ping&format=json 是否返回 results 数组 */
  probe?: (endpoint: string) => Promise<boolean>;
  /** 单引擎探测：该引擎能否返回结果（被墙/超时/验证码一律视为不可用） */
  probeEngine?: (endpoint: string, engine: string) => Promise<boolean>;
  pickPort?: () => Promise<number>;
  /** 自定义端口的占用检查；测试可注入 */
  isPortAvailable?: (port: number) => Promise<boolean>;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
}

const defaultRun: RunCommand = (file, args, timeoutMs) =>
  new Promise((resolve) => {
    const child = execFile(
      file,
      args,
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 8 * 1024 * 1024, killSignal: 'SIGTERM' },
      (error, stdout, stderr) => {
        const err = error as (NodeJS.ErrnoException & { code?: number | string }) | null;
        // ENOENT 表示 docker 不在 PATH：交由调用方按「未安装」提示
        if (err && err.code === 'ENOENT') { resolve({ code: -1, stdout: '', stderr: 'ENOENT' }); return; }
        resolve({
          code: typeof err?.code === 'number' ? err.code : err ? 1 : 0,
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? ''),
        });
      },
    );
    // 超时由 execFile 的 killSignal 结束子进程；spawn 级错误时再兜底 kill 一次，避免 docker CLI 悬空
    child.once('error', () => { child.kill(); });
  });

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** 只认带 results 数组的 JSON：403/HTML 落地页都算未就绪 */
async function defaultProbe(endpoint: string): Promise<boolean> {
  try {
    // 先看 /healthz（毫秒级），避免搜索引擎超时把就绪判断拖到 20s+
    const health = await fetch(`${endpoint}/healthz`, {
      signal: AbortSignal.timeout(3_000),
    });
    if (!health.ok) return false;
    // 再用单个快引擎确认 json 格式已开启；baidu 在本机通常百毫秒级返回
    const response = await fetch(`${endpoint}/search?q=ping&format=json&engines=baidu`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return false;
    const payload = (await response.json()) as { results?: unknown };
    return Array.isArray(payload.results);
  } catch {
    return false;
  }
}

export function manualDeployCommand(dataDir: string, port = CONTAINER_PORT): string {
  return [
    'docker run -d --name wbfm-searxng --restart unless-stopped',
    `-p 127.0.0.1:${port}:${CONTAINER_PORT}`,
    `-v "${dataDir}:/etc/searxng"`,
    `-e BASE_URL=http://127.0.0.1:${port}/`,
    IMAGE,
  ].join(' ');
}

function fail(
  reason: Extract<SearxngDeployResult, { ok: false }>['reason'],
  message: string,
  dataDir: string,
  port = CONTAINER_PORT,
): SearxngDeployResult {
  return { ok: false, reason, message, manualCommand: manualDeployCommand(dataDir, port) };
}

/** 已存在容器时取实际映射端口；解析失败返回 null（不能用容器端口兜底，可能被别的进程占用） */
function parsePublishedPort(stdout: string): number | null {
  const match = /:(\d+)\s*$/.exec(stdout.trim());
  return match ? Number(match[1]) : null;
}

export async function deploySearxng(deps: SearxngDeployDeps): Promise<SearxngDeployResult> {
  const run = deps.run ?? defaultRun;
  const probe = deps.probe ?? defaultProbe;
  const pickPort = deps.pickPort ?? defaultPickPort;
  const sleep = deps.sleep ?? defaultSleep;
  const timeoutMs = deps.timeoutMs ?? READY_TIMEOUT_MS;
  const { dataDir, requestedPort } = deps;

  if (
    requestedPort !== undefined &&
    (!Number.isInteger(requestedPort) || requestedPort < MIN_PORT || requestedPort > MAX_PORT)
  ) {
    return fail('start_failed', `端口需为 ${MIN_PORT}..${MAX_PORT} 的整数`, dataDir);
  }
  const isPortAvailable = deps.isPortAvailable ?? portAvailable;

  if (process.platform !== 'win32' && process.platform !== 'darwin' && process.platform !== 'linux') {
    return fail('unsupported', `当前平台不支持自动部署：${process.platform}`, dataDir);
  }

  let managed = false;
  try {
    ({ managed } = ensureConfigDir(dataDir));
  } catch (error) {
    return fail('start_failed', `无法写入配置目录：${(error as Error).message}`, dataDir);
  }

  // 1) Docker 是否可用：ENOENT=未安装；非零=守护进程未启动
  const version = await run('docker', ['version', '--format', '{{.Server.Version}}'], 20_000);
  if (version.code === -1) {
    return fail(
      'docker_missing',
      '未检测到 Docker。安装并启动 Docker Desktop 后可一键部署，也可按下方命令手工启动。',
      dataDir,
    );
  }
  if (version.code !== 0) {
    const detail = (version.stderr || version.stdout).trim().slice(0, 200);
    return fail('docker_daemon', `Docker 守护进程不可用：${detail || '请先启动 Docker Desktop'}`, dataDir);
  }

  // 2) 复用已有容器，或新建
  let port: number | null = null;
  /** 需要重建时优先复用的端口（挂载目录不匹配时保持原端口） */
  let recreatePort: number | null = null;
  const inspect = await run(
    'docker',
    [
      'inspect',
      '-f',
      '{{.State.Running}}|{{range .Mounts}}{{if eq .Destination "/etc/searxng"}}{{.Source}}{{end}}{{end}}',
      SEARXNG_CONTAINER,
    ],
    20_000,
  );
  if (inspect.code === 0) {
    const [runningRaw = '', mountRaw = ''] = inspect.stdout.trim().split('|');
    let running = runningRaw === 'true';
    if (!running) {
      const started = await run('docker', ['start', SEARXNG_CONTAINER], 60_000);
      running = started.code === 0;
      // 残留容器（Created/Exited）且原端口已被别的进程占用：清掉后用新端口重建
      if (!running) await run('docker', ['rm', '-f', SEARXNG_CONTAINER], 30_000);
    }
    if (running) {
      const mapped = await run('docker', ['port', SEARXNG_CONTAINER, `${CONTAINER_PORT}/tcp`], 20_000);
      const published = mapped.code === 0 ? parsePublishedPort(mapped.stdout) : null;
      if (published === null) {
        return fail(
          'start_failed',
          '已有容器没有可用的端口映射，请执行 docker rm -f wbfm-searxng 后重试',
          dataDir,
          requestedPort,
        );
      }
      // 容器可能来自别的 userData（开发态切换/旧版本）：挂载目录不匹配时必须重建，
      // 否则新配置写不进容器，表现为「一键启动」一直等到超时。
      const expectedMount = path.resolve(dataDir).toLowerCase();
      const mountSource = mountRaw.trim();
      const mountMatches =
        mountSource.length === 0 || path.resolve(mountSource).toLowerCase() === expectedMount;
      const portMismatch = requestedPort !== undefined && published !== requestedPort;

      if (!mountMatches || portMismatch) {
        const removed = await run('docker', ['rm', '-f', SEARXNG_CONTAINER], 60_000);
        if (removed.code !== 0) {
          return fail(
            'start_failed',
            `无法重建容器以切换配置/端口：${(removed.stderr || removed.stdout).trim().slice(0, 200)}`,
            dataDir,
            requestedPort,
          );
        }
        recreatePort = requestedPort ?? published;
      } else {
        port = published;
      }
    }
  }

  if (port === null) {
    const chosen = recreatePort ?? requestedPort ?? (await pickPort());
    if (
      (recreatePort !== null || requestedPort !== undefined) &&
      !(await isPortAvailable(chosen))
    ) {
      return fail(
        'start_failed',
        `端口 ${chosen} 已被占用，请换一个 1024..65535 的空闲端口`,
        dataDir,
        chosen,
      );
    }
    const created = await run(
      'docker',
      [
        'run',
        '-d',
        '--name',
        SEARXNG_CONTAINER,
        '--restart',
        'unless-stopped',
        '-p',
        `127.0.0.1:${chosen}:${CONTAINER_PORT}`,
        '-v',
        `${dataDir}:/etc/searxng`,
        '-e',
        `BASE_URL=http://127.0.0.1:${chosen}/`,
        IMAGE,
      ],
      RUN_TIMEOUT_MS,
    );
    if (created.code !== 0) {
      // 失败时 docker 可能留下 Created 空壳，清掉避免下次误复用
      await run('docker', ['rm', '-f', SEARXNG_CONTAINER], 30_000);
      return fail(
        'start_failed',
        `docker run 失败：${(created.stderr || created.stdout).trim().slice(0, 300) || `退出码 ${created.code}`}`,
        dataDir,
        requestedPort,
      );
    }
    port = chosen;
  }

  // 3) 等 JSON 接口可用（首次启动要等上游引擎初始化）
  const endpoint = `http://127.0.0.1:${port}`;
  if (!(await waitReady(endpoint, timeoutMs, probe, sleep))) {
    return fail(
      'timeout',
      `容器已启动但 ${endpoint} 在 ${Math.round(timeoutMs / 1000)}s 内未返回 JSON。请稍后点「测试连接」重试，或执行 docker logs ${SEARXNG_CONTAINER} 查看原因。`,
      dataDir,
      requestedPort,
    );
  }

  // 4) 动态引擎调优：按当前网络实测结果禁用拿不到结果的引擎（被墙/超时/验证码）
  let engines: string[] | undefined;
  if (managed) {
    try {
      engines = await tuneEngines({
        dataDir,
        endpoint,
        run,
        probe,
        probeEngine: deps.probeEngine ?? defaultProbeEngine,
        sleep,
      });
    } catch {
      engines = [];
    }
  }

  return {
    ok: true,
    endpoint,
    container: SEARXNG_CONTAINER,
    ...(engines ? { engines } : {}),
  };
}
