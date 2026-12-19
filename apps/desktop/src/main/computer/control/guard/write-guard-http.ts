import type http from 'node:http';

/** v7.10 Task 4：写守卫 HTTP 低层响应/读体/防重集合（从 write-guard 拆出守行数门禁） */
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
  | 'ticket_in_use'
  | 'write_post_dispatch_failed';

export interface WriteGuardErrorResponse {
  ok: false;
  phase: 'pre_execution' | 'post_dispatch';
  errorCode: WriteGuardErrorCode;
  reasonCode?: string;
}

const MAX_SEEN_TICKETS = 1024;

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

/** 已进入 handler/可能已产生副作用后的失败：必须为 phase='post_dispatch'（core 保守归 outcome_unknown） */
export function sendWritePostDispatchError(
  res: http.ServerResponse,
  errorCode: WriteGuardErrorCode = 'write_post_dispatch_failed',
  reasonCode: string = 'WRITE_POST_DISPATCH_FAILED',
): void {
  sendWriteJson(res, 500, {
    ok: false,
    phase: 'post_dispatch',
    errorCode,
    reasonCode,
  });
}

export function isJsonContentType(value: string | string[] | undefined): boolean {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== 'string') return false;
  return raw.split(';')[0]?.trim().toLowerCase() === 'application/json';
}

export type RawBodyResult = { ok: true; raw: Buffer } | { ok: false };

/** 读取原始 body 并执行大小上限；超限后不再缓存，返回 false（不解析 JSON） */
export function readRawBodyWithinLimit(
  req: http.IncomingMessage,
  maxBytes: number,
): Promise<RawBodyResult> {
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

export function rememberTicket(seen: Set<string>, ticketId: string): void {
  if (seen.size >= MAX_SEEN_TICKETS) {
    const oldest = seen.values().next().value;
    if (oldest !== undefined) seen.delete(oldest);
  }
  seen.add(ticketId);
}
