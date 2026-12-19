/**
 * v7.10 Task 0/4：桌面写通道守卫。
 * - 默认/打包伪造/非回环策略直接拒绝，不 parse body、不调用任何 handler/input；
 * - 隔离 E2E / 打包托管可信链路（dispatch_enabled）：票头 + 严格 JSON + canonical + 在线 redeem；
 *   redeem allow 且 lease 未过期才调用 onAuthorizedWrite 执行真实写 handler；
 * - e2e_redeem_only 保留 Task 0 预检语义（allow 也不调用 handler）。
 * 所有预检错误固定 { ok:false, phase:'pre_execution', errorCode, reasonCode? }。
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
import {
  isJsonContentType,
  readRawBodyWithinLimit,
  rememberTicket,
  sendWriteError,
  sendWritePostDispatchError,
} from './guard/write-guard-http';

export {
  sendWriteError,
  sendWritePostDispatchError,
  type WriteGuardErrorCode,
  type WriteGuardErrorResponse,
} from './guard/write-guard-http';

/** v7.10 Task 0 冻结：写请求体上限 64 KiB */
export const DESKTOP_WRITE_MAX_BODY_BYTES = 64 * 1024;
const ACTION_TICKET_HEADER = 'x-wbfm-action-ticket';
const TICKET_RE = /^[A-Za-z0-9_-]{16,128}$/;
const TRUSTED_SET: ReadonlySet<string> = new Set<string>(TRUSTED_ARG_FIELDS);

/**
 * v7.10 Task 7：浏览器写路由的 canonical 体按 normalizeDesktopAction 单源合法携带受信任字段
 * （browser_open：runId/allowDomains/denyDomains；其余 browser 写：runId）；
 * 仅允许这些顶层字段，嵌套或其他受信任字段一律拒绝。
 */
const ROUTE_ALLOWED_TRUSTED_TOP_LEVEL: Readonly<Record<string, readonly string[]>> = {
  '/browser/open': ['runId', 'allowDomains', 'denyDomains'],
  '/browser/click': ['runId'],
  '/browser/type': ['runId'],
  '/browser/close': ['runId'],
};

function hasDisallowedTrustedField(
  value: Record<string, unknown>,
  route: string,
): boolean {
  const allowed = ROUTE_ALLOWED_TRUSTED_TOP_LEVEL[route];
  if (!allowed || allowed.length === 0) return findTrustedFieldPath(value, TRUSTED_SET) !== null;
  const allowedSet = new Set(allowed);
  const rest: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (!allowedSet.has(key)) rest[key] = item;
  }
  return findTrustedFieldPath(rest, TRUSTED_SET) !== null;
}

/** v7.10 Task 0（TR-0.7）：启动矩阵评估后的写通道策略；默认/缺省一律 disabled */
export type DesktopWriteChannelPolicy =
  | { state: 'disabled'; reasonCode?: string }
  /** Task 0 预检保留态：只在线 redeem，allow 也不调用 handler */
  | { state: 'e2e_redeem_only'; coreUrl: string; reasonCode?: string }
  /** v7.10 Task 4：在线 redeem allow 且 lease 未过期后允许执行真实写 handler */
  | { state: 'dispatch_enabled'; coreUrl: string; reasonCode?: string }
  | { state: 'e2e_forbidden_packaged' }
  | { state: 'internal_listen_non_loopback' };

export interface AuthorizedWriteInput {
  route: string;
  args: Record<string, unknown>;
  leaseUntil: number;
  res: http.ServerResponse;
}

export interface WriteGuardRuntime {
  /** 内部核销凭证（仅 main 内存）；缺失则在线 redeem 不可用（503 fail-closed） */
  internalToken?: string;
  /** 测试注入；缺省使用 redeemActionTicket（node:http 回环） */
  redeem?: RedeemActionTicketFn;
  /** 通道级防重集合；缺省新建，跨请求保留 */
  seenTickets?: Set<string>;
  /** v7.10 Task 5：桌面本地急停 stop epoch（redeem 期间变化→拒绝执行 handler，pre_execution） */
  localStopEpoch?: () => number;
  /** 可注入时钟（毫秒）；缺省 Date.now */
  now?: () => number;
  /** v7.10 Task 4：dispatch_enabled 下 redeem allow 后的真实写执行回调（control-channel 注入） */
  onAuthorizedWrite?: (input: AuthorizedWriteInput) => Promise<void> | void;
}

export type WriteGuardHandler = (
  req: http.IncomingMessage,
  res: http.ServerResponse,
  policy?: DesktopWriteChannelPolicy,
) => void;

async function handleRedeem(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  policy: Extract<DesktopWriteChannelPolicy, { state: 'e2e_redeem_only' | 'dispatch_enabled' }>,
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
  const route = (req.url ?? '').split('?')[0] ?? '';
  if (hasDisallowedTrustedField(parsed.value, route)) {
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
  const now = runtime.now ?? Date.now;
  const stopEpochAtStart = runtime.localStopEpoch?.() ?? 0;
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
    if (policy.state === 'e2e_redeem_only') {
      sendWriteError(res, 503, 'write_channel_unavailable', 'E2E_WRITE_DISPATCH_DISABLED_TASK0');
      return;
    }
    // v7.10 Task 5：本地急停（Ctrl+Alt+Esc）同步递增 stop epoch；redeem 窗口内变化则拒绝执行 handler
    if ((runtime.localStopEpoch?.() ?? 0) !== stopEpochAtStart) {
      sendWriteError(res, 403, 'ticket_denied', 'STOP_EPOCH_CHANGED');
      return;
    }
    if (now() > result.leaseUntil) {
      sendWriteError(res, 503, 'write_channel_unavailable', 'LEASE_EXPIRED');
      return;
    }
    if (!runtime.onAuthorizedWrite) {
      sendWriteError(res, 503, 'write_channel_unavailable', 'DISPATCH_UNAVAILABLE');
      return;
    }
    try {
      await runtime.onAuthorizedWrite({
        route,
        args: parsed.value,
        leaseUntil: result.leaseUntil,
        res,
      });
    } catch {
      if (!res.writableEnded) {
        // 已进入写分发阶段：保守 post_dispatch，由 core 归 outcome_unknown
        sendWritePostDispatchError(res);
      }
    }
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
      if (policy.state === 'e2e_redeem_only' || policy.state === 'dispatch_enabled') {
        void handleRedeem(req, res, policy, body.raw, heldRuntime, seen);
        return;
      }
      sendWriteError(res, 403, 'write_channel_disabled', policy.reasonCode ?? 'DESKTOP_WRITE_DISABLED');
    });
  };
}
