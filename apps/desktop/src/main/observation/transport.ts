/**
 * v7.67 M2：desktop main → core 内部观察分析通道（仅回环 http + 内部凭证；不写日志/磁盘）。
 * 与 redeem-client 同源纪律：node:http 直连（不附带浏览器指纹头）、严格 127.0.0.1、有界超时与响应大小。
 */
import http from 'node:http';
import {
  INTERNAL_CONTROL_TOKEN_HEADER,
  INTERNAL_CONTROL_TOKEN_MIN_LENGTH,
  INTERNAL_OBSERVATION_ANALYZE_PATH,
  INTERNAL_OBSERVATION_CLEAR_PATH,
  observationAnalyzeResponseSchema,
  type ObservationAnalyzeRequest,
  type ObservationAnalyzeResponse,
} from '@wbfm/shared/schemas';

export type ObservationAnalyzeTransportResult =
  | { ok: true; response: ObservationAnalyzeResponse }
  | { ok: false; reason: 'channel-unavailable' | 'analysis-timeout' | 'invalid-output' };

export interface ObservationHttpPostInput {
  url: URL;
  headers: Record<string, string>;
  body: string;
  timeoutMs: number;
}

export type ObservationHttpPostResult =
  | { status: number; body: string }
  | { timeout: true }
  | { failed: true };

export type ObservationHttpPost = (input: ObservationHttpPostInput) => Promise<ObservationHttpPostResult>;

export interface ObservationAnalyzeTransportOptions {
  /** 托管服务或 dev 地址（仅接受 http://127.0.0.1:<port>） */
  coreUrl: string;
  internalToken: string;
  timeoutMs?: number;
  /** 测试注入：替换真实 HTTP 传输 */
  postJson?: ObservationHttpPost;
}

/** 传输超时应大于 core 视觉分析默认 30s，让 core 有机会返回降级结果 */
const DEFAULT_TRANSPORT_TIMEOUT_MS = 35_000;
const MAX_RESPONSE_BYTES = 64 * 1024;

function parseLoopbackCoreUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:') return null;
    if (parsed.hostname !== '127.0.0.1') return null;
    if (!parsed.port) return null;
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
    if (parsed.pathname !== '/' && parsed.pathname !== '') return null;
    const port = Number(parsed.port);
    if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** 默认传输：node:http（不走 fetch，避免自动附加浏览器上下文头） */
export function postJsonViaLoopbackHttp(
  input: ObservationHttpPostInput,
): Promise<ObservationHttpPostResult> {
  return new Promise((resolve) => {
    let settled = false;
    let timer: NodeJS.Timeout | null = null;
    const finish = (result: ObservationHttpPostResult): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };
    const req = http.request({
      hostname: input.url.hostname,
      port: Number(input.url.port),
      path: `${input.url.pathname}${input.url.search}`,
      method: 'POST',
      agent: false,
      headers: input.headers,
    }, (res) => {
      const chunks: Buffer[] = [];
      let total = 0;
      res.on('data', (chunk: Buffer) => {
        total += chunk.length;
        if (total > MAX_RESPONSE_BYTES) {
          finish({ failed: true });
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        finish({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') });
      });
      res.on('aborted', () => finish({ failed: true }));
      res.on('error', () => finish({ failed: true }));
    });
    timer = setTimeout(() => {
      finish({ timeout: true });
      req.destroy();
    }, input.timeoutMs);
    req.on('error', () => finish({ failed: true }));
    req.end(input.body);
  });
}

export async function sendObservationAnalyze(
  options: ObservationAnalyzeTransportOptions,
  payload: ObservationAnalyzeRequest,
): Promise<ObservationAnalyzeTransportResult> {
  const base = parseLoopbackCoreUrl(options.coreUrl);
  if (!base || typeof options.internalToken !== 'string' ||
      options.internalToken.length < INTERNAL_CONTROL_TOKEN_MIN_LENGTH) {
    return { ok: false, reason: 'channel-unavailable' };
  }
  const url = new URL(INTERNAL_OBSERVATION_ANALYZE_PATH, base);
  const body = JSON.stringify(payload);
  const post = options.postJson ?? postJsonViaLoopbackHttp;
  let result: ObservationHttpPostResult;
  try {
    result = await post({
      url,
      headers: {
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(body)),
        [INTERNAL_CONTROL_TOKEN_HEADER]: options.internalToken,
      },
      body,
      timeoutMs: options.timeoutMs ?? DEFAULT_TRANSPORT_TIMEOUT_MS,
    });
  } catch {
    return { ok: false, reason: 'channel-unavailable' };
  }
  if ('timeout' in result) return { ok: false, reason: 'analysis-timeout' };
  if ('failed' in result) return { ok: false, reason: 'channel-unavailable' };
  if (result.status !== 200) return { ok: false, reason: 'channel-unavailable' };
  let json: unknown;
  try {
    json = JSON.parse(result.body);
  } catch {
    return { ok: false, reason: 'invalid-output' };
  }
  const parsed = observationAnalyzeResponseSchema.safeParse(json);
  if (!parsed.success) return { ok: false, reason: 'invalid-output' };
  return { ok: true, response: parsed.data };
}

/** v7.67 M3：通知 core 清空短 TTL 场景 store（暂停/清除/关闭/停止；失败静默由 TTL 兜底） */
export async function sendObservationClear(
  options: ObservationAnalyzeTransportOptions,
): Promise<boolean> {
  const base = parseLoopbackCoreUrl(options.coreUrl);
  if (!base || typeof options.internalToken !== 'string' ||
      options.internalToken.length < INTERNAL_CONTROL_TOKEN_MIN_LENGTH) {
    return false;
  }
  const url = new URL(INTERNAL_OBSERVATION_CLEAR_PATH, base);
  const body = '{}';
  const post = options.postJson ?? postJsonViaLoopbackHttp;
  try {
    const result = await post({
      url,
      headers: {
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(body)),
        [INTERNAL_CONTROL_TOKEN_HEADER]: options.internalToken,
      },
      body,
      timeoutMs: options.timeoutMs ?? 5_000,
    });
    return 'status' in result && result.status === 200;
  } catch {
    // 清理失败不影响本地清理：服务端 store 超过 120 秒自动失效
    return false;
  }
}
