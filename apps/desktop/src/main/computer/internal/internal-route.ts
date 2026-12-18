/**
 * v7.10 Task 0：受信任内部清理路由 POST /internal/browser-sessions/close（R1-4）。
 * 不在公开 ROUTES；仅 core 服务端 run 终态调用，双凭证（computer Bearer + 内部核销凭证）。
 * 仅关闭指定 runId 隔离会话，不签票、不触发 input/open/click/type；响应统一 no-store。
 */
import { timingSafeEqual } from 'node:crypto';
import type http from 'node:http';
import {
  INTERNAL_CONTROL_MAX_BODY_BYTES,
  INTERNAL_CONTROL_TOKEN_HEADER,
  parseStrictJsonObject,
} from '@wbfm/shared/schemas';

export interface InternalCloseRouteOptions {
  computerToken: string;
  internalToken?: string;
  closeBrowserSession?: (runId: string) => Promise<void> | void;
}

function sendInternalJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  });
  res.end(payload);
}

function isJsonContentType(value: string | string[] | undefined): boolean {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== 'string') return false;
  return raw.split(';')[0]?.trim().toLowerCase() === 'application/json';
}

function headerValue(req: http.IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  return typeof value === 'string' ? value : undefined;
}

function safeEqual(actual: string | undefined, expected: string | undefined): boolean {
  if (typeof actual !== 'string' || typeof expected !== 'string' || expected.length === 0) return false;
  const a = Buffer.from(actual, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** 内部端点禁止携带公开 token、query token 或任何浏览器上下文头 */
function hasForbiddenContext(req: http.IncomingMessage): boolean {
  if (req.headers['x-wbfm-token'] !== undefined) return true;
  const browserHeaders = ['origin', 'referer', 'sec-fetch-site', 'sec-fetch-mode'];
  if (browserHeaders.some((name) => req.headers[name] !== undefined)) return true;
  try {
    const url = new URL(req.url ?? '', 'http://127.0.0.1');
    return url.searchParams.has('token');
  } catch {
    return true;
  }
}

function readRawBodyWithinLimit(req: http.IncomingMessage, maxBytes: number): Promise<string | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;
    const settle = (result: string | null) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        settle(null);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => settle(Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => settle(''));
  });
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function isValidRunId(value: unknown): value is string {
  return typeof value === 'string'
    && value.length >= 1
    && value.length <= 256
    && !hasControlChar(value);
}

/** 处理内部清理请求（调用方需先确认 pathname 命中内部路由） */
export function handleInternalCloseRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  options: InternalCloseRouteOptions,
): void {
  if (req.method !== 'POST') {
    sendInternalJson(res, 405, { errorCode: 'method_not_allowed' });
    return;
  }
  if (!isJsonContentType(req.headers['content-type'])) {
    sendInternalJson(res, 415, { errorCode: 'unsupported_media_type' });
    return;
  }
  void readRawBodyWithinLimit(req, INTERNAL_CONTROL_MAX_BODY_BYTES).then(async (rawBody) => {
    if (rawBody === null) {
      sendInternalJson(res, 413, { errorCode: 'body_too_large' });
      return;
    }
    // §2.2 校验顺序：先拒绝公开 token/浏览器头，即使凭证正确也返回 403
    if (hasForbiddenContext(req)) {
      sendInternalJson(res, 403, { errorCode: 'internal_forbidden_context' });
      return;
    }
    if (!safeEqual(headerValue(req, 'authorization'), `Bearer ${options.computerToken}`)) {
      sendInternalJson(res, 401, { errorCode: 'unauthorized' });
      return;
    }
    if (!safeEqual(headerValue(req, INTERNAL_CONTROL_TOKEN_HEADER), options.internalToken)) {
      sendInternalJson(res, 401, { errorCode: 'internal_unauthorized' });
      return;
    }
    const parsed = parseStrictJsonObject(rawBody);
    if (!parsed.ok) {
      sendInternalJson(res, 422, { errorCode: parsed.errorCode });
      return;
    }
    const keys = Object.keys(parsed.value);
    const runId = parsed.value.runId;
    if (keys.length !== 1 || keys[0] !== 'runId' || !isValidRunId(runId)) {
      sendInternalJson(res, 422, { errorCode: 'invalid_args' });
      return;
    }
    if (!options.closeBrowserSession) {
      sendInternalJson(res, 503, { errorCode: 'capability_unavailable' });
      return;
    }
    try {
      await options.closeBrowserSession(runId);
      sendInternalJson(res, 200, { ok: true });
    } catch (error) {
      // 不输出凭证/页面内容；仅保留脱敏错误消息
      const message = error instanceof Error ? error.message : String(error);
      console.error('[wbfm] 内部浏览器会话清理失败:', message.slice(0, 200));
      sendInternalJson(res, 500, { errorCode: 'internal_close_failed' });
    }
  });
}
