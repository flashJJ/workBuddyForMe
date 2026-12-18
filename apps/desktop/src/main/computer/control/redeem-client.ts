/**
 * v7.10 Task 0（TR-0.3/0.8）：desktop main → core 内部在线核销客户端（仅回环、无重试、无日志）。
 * - 仅使用 node:http（避免 fetch 自动附带 sec-fetch-mode 被内部端点拒绝）；
 * - 严格解析 core 响应，任何协议异常/超时/不可达均 fail-closed 为 unavailable；
 * - 只有严格 200 {decision:'allow',leaseUntil} 才返回 allow；本模块不调用任何写 handler。
 */
import http from 'node:http';
import {
  INTERNAL_ACTION_TICKET_REDEEM_PATH,
  INTERNAL_CONTROL_TOKEN_HEADER,
  parseStrictJsonObject,
} from '@wbfm/shared/schemas';

export interface RedeemActionTicketEnvelope {
  ticketId: string;
  route: string;
  bodyHash: string;
}

export type RedeemClientResult =
  | { kind: 'allow'; leaseUntil: number }
  | { kind: 'deny'; reasonCode: string }
  | { kind: 'in_use'; reasonCode: string }
  | { kind: 'not_found' }
  | { kind: 'unavailable'; reasonCode: 'REDEEM_UNAVAILABLE' };

export interface RedeemActionTicketOptions {
  coreUrl: string;
  internalToken: string;
  envelope: RedeemActionTicketEnvelope;
  timeoutMs?: number;
}

export type RedeemActionTicketFn = (
  options: RedeemActionTicketOptions,
) => Promise<RedeemClientResult>;

const DEFAULT_TIMEOUT_MS = 2000;
const MAX_RESPONSE_BYTES = 8 * 1024;
const SAFE_CODE_RE = /^[A-Za-z0-9_.-]{1,80}$/;
const TICKET_RE = /^[A-Za-z0-9_-]{16,128}$/;
const ROUTE_RE = /^\/[A-Za-z0-9/_-]{1,120}$/;
const BODY_HASH_RE = /^[0-9a-f]{64}$/;

function unavailable(): RedeemClientResult {
  return { kind: 'unavailable', reasonCode: 'REDEEM_UNAVAILABLE' };
}

function safeCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return SAFE_CODE_RE.test(trimmed) ? trimmed : null;
}

function parseLoopbackCoreUrl(raw: string): { hostname: string; port: number } | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:') return null;
    if (parsed.hostname !== '127.0.0.1') return null;
    if (!parsed.port) return null;
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
    if (parsed.pathname !== '/' && parsed.pathname !== '') return null;
    const port = Number(parsed.port);
    if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
    return { hostname: parsed.hostname, port };
  } catch {
    return null;
  }
}

/** 严格解析核销响应体；任何非法/重复键/尾随内容 → unavailable */
export function parseRedeemResponse(status: number, bodyText: string): RedeemClientResult {
  const parsed = parseStrictJsonObject(bodyText);
  if (!parsed.ok) return unavailable();
  const value = parsed.value;
  const keys = Object.keys(value);
  if (status === 200) {
    if (
      keys.length !== 2 ||
      value.decision !== 'allow' ||
      typeof value.leaseUntil !== 'number' ||
      !Number.isSafeInteger(value.leaseUntil) ||
      value.leaseUntil <= 0
    ) {
      return unavailable();
    }
    return { kind: 'allow', leaseUntil: value.leaseUntil };
  }
  if (status === 403) {
    const reasonCode = safeCode(value.reasonCode);
    if (
      keys.length === 3 &&
      value.decision === 'deny' &&
      value.errorCode === 'ticket_denied' &&
      reasonCode
    ) {
      return { kind: 'deny', reasonCode };
    }
    return unavailable();
  }
  if (status === 409) {
    const reasonCode = safeCode(value.reasonCode);
    if (keys.length === 2 && value.errorCode === 'ticket_in_use' && reasonCode) {
      return { kind: 'in_use', reasonCode };
    }
    return unavailable();
  }
  if (status === 404) {
    if (keys.length === 1 && value.errorCode === 'ticket_not_found') {
      return { kind: 'not_found' };
    }
    return unavailable();
  }
  return unavailable();
}

/** 在线核销一次 RouteTicket；不重试、不记录 ticket/token/响应原文 */
export async function redeemActionTicket(
  options: RedeemActionTicketOptions,
): Promise<RedeemClientResult> {
  const target = parseLoopbackCoreUrl(options.coreUrl);
  const token = options.internalToken;
  const envelope = options.envelope;
  if (
    !target ||
    typeof token !== 'string' ||
    token.length < 32 ||
    !TICKET_RE.test(envelope.ticketId) ||
    !ROUTE_RE.test(envelope.route) ||
    !BODY_HASH_RE.test(envelope.bodyHash)
  ) {
    return unavailable();
  }
  const timeoutMs =
    typeof options.timeoutMs === 'number' && options.timeoutMs > 0
      ? options.timeoutMs
      : DEFAULT_TIMEOUT_MS;
  const payload = JSON.stringify({
    ticketId: envelope.ticketId,
    route: envelope.route,
    bodyHash: envelope.bodyHash,
  });

  return new Promise<RedeemClientResult>((resolve) => {
    let settled = false;
    let timer: NodeJS.Timeout | null = null;
    const finish = (result: RedeemClientResult): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };

    const req = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: INTERNAL_ACTION_TICKET_REDEEM_PATH,
        method: 'POST',
        agent: false,
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(payload),
          [INTERNAL_CONTROL_TOKEN_HEADER]: token,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        res.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total > MAX_RESPONSE_BYTES) {
            finish(unavailable());
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          if (settled) return;
          const status = res.statusCode ?? 0;
          finish(parseRedeemResponse(status, Buffer.concat(chunks).toString('utf8')));
        });
        res.on('aborted', () => finish(unavailable()));
        res.on('error', () => finish(unavailable()));
      },
    );
    timer = setTimeout(() => {
      finish(unavailable());
      req.destroy();
    }, timeoutMs);
    req.on('error', () => finish(unavailable()));
    req.end(payload);
  });
}
