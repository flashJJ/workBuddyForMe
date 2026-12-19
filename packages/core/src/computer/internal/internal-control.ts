import http from 'node:http';
import {
  INTERNAL_BROWSER_SESSION_CLOSE_PATH,
  INTERNAL_CONTROL_TOKEN_ENV,
  INTERNAL_CONTROL_TOKEN_HEADER,
} from '@wbfm/shared/schemas';
import { ChannelUnavailableError, createComputerChannelClient } from '../channel-client';

/** v7.10 Task 0：core 内部受信任通道客户端（R1-2/R1-4）；默认清理超时有界 */
const DEFAULT_INTERNAL_CLEANUP_TIMEOUT_MS = 5_000;

/** 进程级持有（Next standalone 各 route chunk 会打包多份模块副本，必须经 globalThis 共享） */
const INTERNAL_TOKEN_GLOBAL_KEY = '__WBFM_INTERNAL_CONTROL_TOKEN__' as const;
type InternalTokenHolder = { [INTERNAL_TOKEN_GLOBAL_KEY]?: string | null };
function tokenHolder(): InternalTokenHolder {
  return globalThis as InternalTokenHolder;
}

/**
 * 启动阶段读入内部核销凭证并立即从 env 删除；空值视为未配置（fail-closed）。
 * 仅 desktop main fork 的 env 或隔离 E2E 启动器注入，不落盘/不进日志/renderer。
 */
export function captureInternalControlTokenFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const value = env[INTERNAL_CONTROL_TOKEN_ENV];
  delete env[INTERNAL_CONTROL_TOKEN_ENV];
  const token = typeof value === 'string' && value.length > 0 ? value : null;
  tokenHolder()[INTERNAL_TOKEN_GLOBAL_KEY] = token;
  return token;
}

/** 获取进程级内部凭证（未初始化时惰性捕获一次；缺失返回 null） */
export function getInternalControlToken(): string | null {
  const holder = tokenHolder();
  if (!Object.prototype.hasOwnProperty.call(holder, INTERNAL_TOKEN_GLOBAL_KEY)) {
    return captureInternalControlTokenFromEnv();
  }
  return holder[INTERNAL_TOKEN_GLOBAL_KEY] ?? null;
}

/** 仅测试：清除全局记忆，便于验证惰性捕获与缺失 fail-closed */
export function resetInternalControlTokenForTest(): void {
  delete tokenHolder()[INTERNAL_TOKEN_GLOBAL_KEY];
}

export interface CloseRunBrowserSessionOptions {
  /** 测试注入；未传时读取模块闭包凭证 */
  internalToken?: string | null;
  infoPath?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

interface InternalPostResult {
  status: number;
  body: string;
}

/**
 * 内部通道使用 node:http（不走 fetch，避免 Node fetch 自动附加 sec-fetch-mode 等浏览器指纹头）。
 * 超时或 AbortSignal 触发时销毁请求并失败关闭。
 */
function postInternalJson(
  url: URL,
  headers: Record<string, string>,
  body: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<InternalPostResult> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error: Error | null, result?: InternalPostResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else resolve(result as InternalPostResult);
    };
    const req = http.request(url, { method: 'POST', headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => finish(null, {
        status: res.statusCode ?? 0,
        body: Buffer.concat(chunks).toString('utf8'),
      }));
      res.on('error', (error) => finish(error));
    });
    const onAbort = () => {
      req.destroy();
      finish(new Error('aborted'));
    };
    const timer = setTimeout(() => {
      req.destroy();
      finish(new Error('timeout'));
    }, timeoutMs);
    function cleanup(): void {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
    req.on('error', (error) => finish(error));
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    req.end(body);
  });
}

/**
 * v7.10 R1-4：core 运行终态关闭隔离浏览器会话的内部清理客户端。
 * 固定调用 desktop 内部路由 /internal/browser-sessions/close（双凭证），不再走 Bearer-only /browser/close。
 */
export async function closeRunBrowserSession(
  runId: string,
  options: CloseRunBrowserSessionOptions = {},
): Promise<void> {
  if (typeof runId !== 'string' || runId.length === 0) {
    throw new ChannelUnavailableError('runId 不能为空');
  }
  const internalToken = options.internalToken === undefined
    ? getInternalControlToken()
    : options.internalToken;
  if (!internalToken) {
    throw new ChannelUnavailableError('未配置内部核销凭证');
  }
  const client = createComputerChannelClient(
    options.infoPath ? { infoPath: options.infoPath } : {},
  );
  const info = client.getInfo();
  if (!info) {
    throw new ChannelUnavailableError('未检测到桌面端控制通道（发现文件缺失或无效）');
  }
  let url: URL;
  try {
    url = new URL(`${info.url}${INTERNAL_BROWSER_SESSION_CLOSE_PATH}`);
  } catch {
    throw new ChannelUnavailableError('控制通道地址无效');
  }
  if (url.protocol !== 'http:') {
    throw new ChannelUnavailableError('控制通道协议不支持');
  }
  const body = JSON.stringify({ runId });
  let result: InternalPostResult;
  try {
    result = await postInternalJson(url, {
      'content-type': 'application/json',
      'content-length': String(Buffer.byteLength(body)),
      authorization: `Bearer ${info.token}`,
      [INTERNAL_CONTROL_TOKEN_HEADER]: internalToken,
    }, body, options.timeoutMs ?? DEFAULT_INTERNAL_CLEANUP_TIMEOUT_MS, options.signal);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ChannelUnavailableError(`内部会话清理请求失败：${detail}`);
  }
  if (result.status < 200 || result.status >= 300) {
    let code: string | undefined;
    try {
      const parsed = JSON.parse(result.body) as { errorCode?: unknown; error?: unknown };
      const candidate = typeof parsed?.errorCode === 'string' ? parsed.errorCode : parsed?.error;
      if (typeof candidate === 'string' && candidate.length <= 80) code = candidate;
    } catch {
      code = undefined;
    }
    throw new ChannelUnavailableError(
      `内部会话清理返回 HTTP ${result.status}：${result.body.slice(0, 200)}`,
      result.status,
      code,
    );
  }
}
