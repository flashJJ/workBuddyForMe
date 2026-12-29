import { randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  INTERNAL_BROWSER_SESSION_CLOSE_PATH,
  INTERNAL_CONTROL_TOKEN_HEADER,
  type ComputerChannelInfo,
} from '@wbfm/shared/schemas';
import { ROUTES, type Route } from './control';
import { handleInternalCloseRequest } from './internal';
import { isWriteRoutePath } from './control/routes';
import {
  createWriteGuard,
  sendWriteError,
  sendWritePostDispatchError,
  type DesktopWriteChannelPolicy,
} from './control/write-guard';
import type { ComputerChannelHandlers, PetChannelAuth } from './control/types';

export type { ComputerChannelHandlers, PetChannelAuth } from './control/types';

export interface ComputerChannel {
  /** 形如 http://127.0.0.1:53122，仅本机回环可达 */
  url: string;
  token: string;
  close(): Promise<void>;
}

/**
 * v0.7 桌面能力控制通道：web server（fork 子进程 / dev server）经此通道调用主进程桌面能力。
 * 仅监听 127.0.0.1 + 随机 bearer token；发现文件落在数据根目录（权限 0600）。
 * v5.7：/pet/* 使用独立 Bearer，默认关闭时 404。
 */
export function startComputerChannel(options: {
  token?: string;
  handlers: ComputerChannelHandlers;
  pet?: PetChannelAuth;
  /** v7.10 R1-2：内部清理路由验证方的内部核销凭证（仅 main 持有；缺省清理路由 fail-closed） */
  internalToken?: string;
  /** v7.10 R1-4：仅关闭指定 runId 隔离会话（不触发 input/写 handler） */
  internalCloseBrowserSession?: (runId: string) => Promise<void> | void;
  /** v7.10 Task 0（TR-0.7）：启动矩阵评估结果；缺省 disabled 403 */
  writeChannelPolicy?: DesktopWriteChannelPolicy;
  /** v7.10 Task 5：桌面本地急停 stop epoch（redeem 窗口内变化→pre_execution 拒绝） */
  localStopEpoch?: () => number;
  /** v7.10 Task 5：dispatch_enabled 授权写开始前通知 leaseUntil（input 队列 deadline 与之一致） */
  onWriteLease?: (leaseUntil: number) => void;
  /** 可注入时钟（毫秒）；缺省 Date.now */
  now?: () => number;
}): Promise<ComputerChannel> {
  const token = options.token ?? randomBytes(24).toString('hex');
  const handleWrite = createWriteGuard({
    internalToken: options.internalToken,
    ...(options.localStopEpoch ? { localStopEpoch: options.localStopEpoch } : {}),
    ...(options.now ? { now: options.now } : {}),
    onAuthorizedWrite: async ({ route, args, res, leaseUntil }) => {
      options.onWriteLease?.(leaseUntil);
      await executeAuthorizedWrite(route, args, options.handlers, res);
    },
  });
  const server = http.createServer((req, res) => {
    const requestUrl = req.url ?? '';
    const pathname = requestUrl.split('?')[0] ?? '';
    // v7.10：内部清理路由不进入公开 ROUTES，带 query 也先命中（供 forbidden context 拦截）
    if (pathname === INTERNAL_BROWSER_SESSION_CLOSE_PATH) {
      handleInternalCloseRequest(req, res, {
        computerToken: token,
        internalToken: options.internalToken,
        closeBrowserSession: options.internalCloseBrowserSession,
      });
      return;
    }
    const route = ROUTES.find((r) => r.path === requestUrl);
    const isPetRoute = requestUrl.startsWith('/pet/') === true;
    if (isPetRoute) {
      // v7.70：内部调用方（web 服务端对话工具/导演台）用 computer Bearer + 内部凭证双凭证放行，
      // 不依赖外部 Pet MCP 开关；外部客户端仍只认 mcp.enabled 的独立 Bearer。
      if (!internalPetAuthorized(req, token, options.internalToken)) {
        if (!options.pet?.enabled()) return sendJson(res, 404, { error: 'not_found' });
        if (!options.pet.authenticate(req)) return sendJson(res, 401, { error: 'unauthorized' });
      }
    } else {
      const isWrite = route?.access === 'write' || isWriteRoutePath(requestUrl);
      if (!authorized(req, token)) {
        // v7.10 Task 0：写路由未授权也使用写协议错误信封（带 phase=pre_execution）
        if (isWrite) return sendWriteError(res, 401, 'unauthorized');
        return sendJson(res, 401, { error: 'unauthorized' });
      }
      if (isWrite) {
        // v7.10 Task 0：写路由默认拒绝；E2E 仅在线 redeem 预检，任何策略均不调用 handler/input
        handleWrite(req, res, options.writeChannelPolicy);
        return;
      }
    }
    if (req.method !== 'POST') return sendJson(res, 404, { error: 'not_found' });
    if (!route) return sendJson(res, 404, { error: 'not_found' });

    readJson(req)
      .then((body) => dispatch(route, options.handlers, body, res))
      .catch(() => sendJson(res, 422, { error: 'invalid_body' }));
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('控制通道绑定失败'));
        return;
      }
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        token,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done());
          }),
      });
    });
  });
}

/**
 * v7.10 Task 4：dispatch_enabled 下在线 redeem allow 后执行真实写路由。
 * 仅写路由 + 严格 schema 校验 + handler 调用；handler 抛错返回 500 post_dispatch（core 归 outcome_unknown）。
 */
async function executeAuthorizedWrite(
  routePath: string,
  args: Record<string, unknown>,
  handlers: ComputerChannelHandlers,
  res: http.ServerResponse,
): Promise<void> {
  const route = ROUTES.find((r) => r.path === routePath);
  if (!route || route.access !== 'write') {
    sendWriteError(res, 404, 'write_channel_disabled', 'UNKNOWN_WRITE_ROUTE');
    return;
  }
  let parsedArgs: unknown = args;
  if (route.schema) {
    const parsed = route.schema.safeParse(args);
    if (!parsed.success) {
      sendWriteError(res, 422, 'invalid_args', 'INVALID_ARGS');
      return;
    }
    parsedArgs = parsed.data;
  }
  try {
    const result = await route.invoke(handlers, parsedArgs);
    if (result === undefined) {
      sendWriteError(res, 503, 'write_channel_unavailable', 'CAPABILITY_UNAVAILABLE');
      return;
    }
    sendJson(res, 200, result);
  } catch (error) {
    // v7.10 Task 5：队列在真正调用 nut-js 前拒绝（停止/超租约）→ 明确 pre_execution，不谎称结果未知
    const code = (error as { code?: unknown }).code;
    const status = (error as { status?: unknown }).status;
    if (
      typeof code === 'string' &&
      typeof status === 'number' &&
      (code === 'input_aborted' || code === 'input_lease_expired' || code === 'input_stop_epoch_changed')
    ) {
      sendWriteError(res, status, 'write_channel_unavailable', code.toUpperCase());
      return;
    }
    console.error(`[wbfm] 控制通道写路由 ${route.path} 执行失败:`, error);
    sendWritePostDispatchError(res);
  }
}

async function dispatch(
  route: Route,
  handlers: ComputerChannelHandlers,
  body: unknown,
  res: http.ServerResponse,
): Promise<void> {
  const invoke = route.invoke;
  // 能力缺失（handler 未注入）同样按 404 处理，但先校验参数便于客户端排错
  let args: unknown = body ?? {};
  if (route.schema) {
    const parsed = route.schema.safeParse(args);
    if (!parsed.success) {
      return sendJson(res, 422, { error: 'invalid_args', detail: parsed.error.issues[0]?.message });
    }
    args = parsed.data;
  }
  try {
    const result = await invoke(handlers, args);
    if (result === undefined) return sendJson(res, 404, { error: 'capability_unavailable' });
    sendJson(res, 200, result);
  } catch (error) {
    // 业务错误可携带 HTTP 状态（如 pet_closed → 409）
    const status = (error as { status?: unknown }).status;
    const code = (error as { code?: unknown }).code;
    if (typeof status === 'number' && status >= 400 && status < 600) {
      return sendJson(res, status, { error: typeof code === 'string' ? code : 'action_failed' });
    }
    console.error(`[wbfm] 控制通道 ${route.path} 执行失败:`, error);
    sendJson(res, 500, { error: 'action_failed' });
  }
}

/** 写通道发现文件（0600），供 web server 侧定位通道 */
export function writeChannelDiscovery(filePath: string, info: ComputerChannelInfo): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(info, null, 2), { mode: 0o600 });
}

/** 退出时移除发现文件（不存在则忽略），避免残留过期 token 被误用 */
export function removeChannelDiscovery(filePath: string): void {
  try {
    fs.rmSync(filePath);
  } catch {
    // 文件不存在：正常退出路径无需处理
  }
}

function authorized(req: http.IncomingMessage, token: string): boolean {
  const header = req.headers.authorization;
  return typeof header === 'string' && header === `Bearer ${token}`;
}

function timingSafeEqualString(actual: unknown, expected: unknown): boolean {
  if (typeof actual !== 'string' || typeof expected !== 'string' || expected.length === 0) return false;
  const a = Buffer.from(actual, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** 内部桌宠通道（web 服务端 → desktop）：computer Bearer + 内部凭证双因子，缺一不认 */
function internalPetAuthorized(
  req: http.IncomingMessage,
  computerToken: string,
  internalToken: string | undefined,
): boolean {
  if (!internalToken) return false;
  if (!authorized(req, computerToken)) return false;
  const provided = req.headers[INTERNAL_CONTROL_TOKEN_HEADER];
  return timingSafeEqualString(Array.isArray(provided) ? provided[0] : provided, internalToken);
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function readJson(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (error) {
        reject(error);
      }
    });
    req.on('error', reject);
  });
}
