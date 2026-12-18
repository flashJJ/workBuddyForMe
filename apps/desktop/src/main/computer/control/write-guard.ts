/**
 * v7.10 Task 0：桌面写通道路由默认拒绝守卫。
 * - 默认/打包/非回环策略下直接拒绝，不 parse body、不调用任何 handler/input；
 * - 隔离 E2E 矩阵满足时仅做“票头 + 严格 JSON + canonical + 在线 redeem”预检，
 *   即使 core 返回 allow 仍不调用写 handler（Task 0 不开放真实桌面写，待 Task 2/3/4 与独立复核）。
 * 所有写路由错误响应固定为 { ok:false, phase:'pre_execution', errorCode, reasonCode? }。
 */
import { createHash } from 'node:crypto';
import type http from 'node:http';
import {
  TRUSTED_ARG_FIELDS,
  canonicalJson,
  findTrustedFieldPath,
  parseStrictJsonObject,
} from '@wbfm/shared/schemas';
import { isWriteRoutePath } from './routes';
import {
  redeemActionTicket,
  type RedeemActionTicketFn,
} from './redeem-client';

/** v7.10 Task 0 冻结：写请求体上限 64 KiB */
export const DESKTOP_WRITE_MAX_BODY_BYTES = 64 * 1024;
const ACTION_TICKET_HEADER = 'x-wbfm-action-ticket';
const TICKET_RE = /^[A-Za-z0-9_-]{16,128}$/;
const TRUSTED_SET: ReadonlySet<string> = new Set<string>(TRUSTED_ARG_FIELDS);
const MAX_SEEN_TICKETS = 1024;

export type WriteGuardErrorCode =
  | 'unauthorized'
  | 'method_not_allowed'
  | 'unsupported_media_type'
  | 'body_too_large'
  | 'write_channel_disabled'
  | 'write_channel_unavailable'
  | 'e2e_write_forbidden_packaged'
  | 'internal_listen_non_loopback'
  | 'ticket_required'
  | 'invalid_json'
  | 'duplicate_json_key'
  | 'invalid_args'
  | 'trusted_field_injected'
  | 'non_canonical_body'
  | 'ticket_denied'
  | 'ticket_in_use';

/** v7.10 Task 0（TR-0.7）：启动矩阵评估后的写通道策略；默认/缺省一律 disabled */
export type DesktopWriteChannelPolicy =
  | { state: 'disabled'; reasonCode?: string }
  /** 隔离 E2E 硬条件满足：仅允许在线 redeem 预检，Dispatch 仍关闭（handler 永不调用） */
  | { state: 'e2e_redeem_only'; coreUrl: string; reasonCode?: string }
  | { state: 'e2e_forbidden_packaged' }
  | { state: 'internal_listen_non_loopback' };

export interface WriteGuardErrorResponse {
  ok: false;
  phase: 'pre_execution';
  errorCode: WriteGuardErrorCode;
  reasonCode?: string;
}

export interface WriteGuardRuntime {
  /** 内部核销凭证（仅 main 内存）；缺失则在线 redeem 不可用（503 fail-closed） */
  internalToken?: string;
  /** 测试注入；缺省使用 redeemActionTicket（node:http 回环） */
  redeem?: RedeemActionTicketFn;
  /** 通道级防重集合；缺省新建，跨请求保留 */
  seenTickets?: Set<string>;
}

export type WriteGuardHandler = (
  req: http.IncomingMessage,
  res: http.ServerResponse,
  policy?: DesktopWriteChannelPolicy,
) => void;

function sendWriteJson(res: http.ServerResponse, status: number, body: WriteGuardErrorResponse): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

/** 写守卫本地预检错误：始终携带 phase='pre_execution'，避免被归类为 outcome_unknown */
export function sendWriteError(
  res: http.ServerResponse,
  status: number,
  errorCode: WriteGuardErrorCode,
  reasonCode?: string,
): void {
  sendWriteJson(res, status, {
    ok: false,
    phase: 'pre_execution',
    errorCode,
    ...(reasonCode ? { reasonCode } : {}),
  });
}

function isJsonContentType(value: string | string[] | undefined): boolean {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== 'string') return false;
  return raw.split(';')[0]?.trim().toLowerCase() === 'application/json';
}

type RawBodyResult = { ok: true; raw: Buffer } | { ok: false };

/** 读取原始 body 并执行大小上限；超限后不再缓存，返回 false（不解析 JSON） */
function readRawBodyWithinLimit(req: http.IncomingMessage, maxBytes: number): Promise<RawBodyResult> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let overflow = false;
    let settled = false;
    const settle = (result: RawBodyResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    req.on('data', (chunk: Buffer) => {
      if (overflow) return;
      total += chunk.length;
      if (total > maxBytes) {
        overflow = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => settle(overflow ? { ok: false } : { ok: true, raw: Buffer.concat(chunks) }));
    req.on('error', () => settle({ ok: false }));
  });
}

function rememberTicket(seen: Set<string>, ticketId: string): void {
  if (seen.size >= MAX_SEEN_TICKETS) {
    const oldest = seen.values().next().value;
    if (oldest !== undefined) seen.delete(oldest);
  }
  seen.add(ticketId);
}

/** E2E 在线 redeem 预检：任何失败都 fail-closed，allow 后仍因 Dispatch 关闭返回 503 */
async function handleRedeemOnly(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  policy: Extract<DesktopWriteChannelPolicy, { state: 'e2e_redeem_only' }>,
  raw: Buffer,
  runtime: WriteGuardRuntime,
  seen: Set<string>,
): Promise<void> {
  const header = req.headers[ACTION_TICKET_HEADER];
  if (typeof header !== 'string' || !TICKET_RE.test(header)) {
    sendWriteError(res, 403, 'ticket_required', 'TICKET_REQUIRED');
    return;
  }
  const ticketId = header;
  let rawText: string;
  try {
    rawText = new TextDecoder('utf-8', { fatal: true }).decode(raw);
  } catch {
    sendWriteError(res, 422, 'invalid_json', 'INVALID_JSON');
    return;
  }
  const parsed = parseStrictJsonObject(rawText);
  if (!parsed.ok) {
    sendWriteError(
      res,
      422,
      parsed.errorCode === 'duplicate_json_key' ? 'duplicate_json_key' : 'invalid_json',
      parsed.errorCode === 'duplicate_json_key' ? 'DUPLICATE_JSON_KEY' : 'INVALID_JSON',
    );
    return;
  }
  if (findTrustedFieldPath(parsed.value, TRUSTED_SET) !== null) {
    sendWriteError(res, 422, 'trusted_field_injected', 'ARG_TRUSTED_FIELD_INJECTED');
    return;
  }
  let canonical: string;
  try {
    canonical = canonicalJson(parsed.value);
  } catch {
    sendWriteError(res, 422, 'invalid_args', 'INVALID_ARGS');
    return;
  }
  if (canonical !== rawText) {
    sendWriteError(res, 422, 'non_canonical_body', 'NON_CANONICAL_BODY');
    return;
  }
  const route = (req.url ?? '').split('?')[0] ?? '';
  if (!isWriteRoutePath(route)) {
    sendWriteError(res, 403, 'write_channel_disabled', 'UNKNOWN_WRITE_ROUTE');
    return;
  }
  if (seen.has(ticketId)) {
    sendWriteError(res, 409, 'ticket_in_use', 'TICKET_IN_USE');
    return;
  }
  const internalToken = runtime.internalToken;
  if (typeof internalToken !== 'string' || internalToken.length < 32) {
    sendWriteError(res, 503, 'write_channel_unavailable', 'REDEEM_UNAVAILABLE');
    return;
  }
  rememberTicket(seen, ticketId);
  const bodyHash = createHash('sha256').update(raw).digest('hex');
  const redeem = runtime.redeem ?? redeemActionTicket;
  let result;
  try {
    result = await redeem({
      coreUrl: policy.coreUrl,
      internalToken,
      envelope: { ticketId, route, bodyHash },
    });
  } catch {
    sendWriteError(res, 503, 'write_channel_unavailable', 'REDEEM_UNAVAILABLE');
    return;
  }
  if (result.kind === 'allow') {
    // v7.10 Task 0：不开放真实桌面写；即使核销 allow 也不调用 handler/input
    sendWriteError(res, 503, 'write_channel_unavailable', 'E2E_WRITE_DISPATCH_DISABLED_TASK0');
    return;
  }
  if (result.kind === 'deny') {
    sendWriteError(res, 403, 'ticket_denied', result.reasonCode);
    return;
  }
  if (result.kind === 'in_use') {
    sendWriteError(res, 409, 'ticket_in_use', result.reasonCode);
    return;
  }
  if (result.kind === 'not_found') {
    sendWriteError(res, 403, 'ticket_denied', 'TICKET_NOT_FOUND');
    return;
  }
  sendWriteError(res, 503, 'write_channel_unavailable', 'REDEEM_UNAVAILABLE');
}

/** 创建通道级写守卫（保留 seenTickets；control-channel 每个通道实例创建一个） */
export function createWriteGuard(runtime: WriteGuardRuntime = {}): WriteGuardHandler {
  const seen = runtime.seenTickets ?? new Set<string>();
  const heldRuntime: WriteGuardRuntime = { ...runtime, seenTickets: seen };
  return (req, res, policy = { state: 'disabled' }) => {
    if (req.method !== 'POST') {
      sendWriteError(res, 405, 'method_not_allowed');
      return;
    }
    if (!isJsonContentType(req.headers['content-type'])) {
      sendWriteError(res, 415, 'unsupported_media_type');
      return;
    }
    void readRawBodyWithinLimit(req, DESKTOP_WRITE_MAX_BODY_BYTES).then((body) => {
      if (!body.ok) {
        sendWriteError(res, 413, 'body_too_large');
        return;
      }
      if (policy.state === 'e2e_forbidden_packaged') {
        sendWriteError(res, 403, 'e2e_write_forbidden_packaged', 'E2E_WRITE_FORBIDDEN_PACKAGED');
        return;
      }
      if (policy.state === 'internal_listen_non_loopback') {
        sendWriteError(res, 503, 'internal_listen_non_loopback', 'INTERNAL_LISTEN_NON_LOOPBACK');
        return;
      }
      if (policy.state === 'e2e_redeem_only') {
        void handleRedeemOnly(req, res, policy, body.raw, heldRuntime, seen);
        return;
      }
      sendWriteError(res, 403, 'write_channel_disabled', policy.reasonCode ?? 'DESKTOP_WRITE_DISABLED');
    });
  };
}
