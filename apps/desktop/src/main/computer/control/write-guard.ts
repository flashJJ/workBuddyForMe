/**
 * v7.10 Task 0：桌面写通道路由默认拒绝守卫骨架。
 * 当前不解析 body、不调用任何 handler/input；后续任务再替换为 RouteTicket + core 在线 redeem。
 * 所有写路由错误响应固定为 { ok:false, phase:'pre_execution', errorCode, reasonCode? }。
 */
import type http from 'node:http';

/** v7.10 Task 0 冻结：写请求体上限 64 KiB */
export const DESKTOP_WRITE_MAX_BODY_BYTES = 64 * 1024;

export type WriteGuardErrorCode =
  | 'unauthorized'
  | 'method_not_allowed'
  | 'unsupported_media_type'
  | 'body_too_large'
  | 'write_channel_disabled';

export interface WriteGuardErrorResponse {
  ok: false;
  phase: 'pre_execution';
  errorCode: WriteGuardErrorCode;
  reasonCode?: string;
}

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

/** 读取原始 body 并执行大小上限；返回 false 表示超限（不解析 JSON） */
function readRawBodyWithinLimit(req: http.IncomingMessage, maxBytes: number): Promise<boolean> {
  return new Promise((resolve) => {
    let total = 0;
    let settled = false;
    const settle = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) settle(false);
    });
    req.on('end', () => settle(true));
    req.on('error', () => settle(false));
  });
}

/**
 * v7.10 Task 0 写守卫入口：computer Bearer 已由 control-channel 校验。
 * 顺序：方法 405 → content-type 415 → body 上限 413 → 默认关闭 403。
 * 即使 body 非法/缺字段也不 parse、不调用 handler（Task 0 默认拒绝）。
 */
export function handleWriteRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
  if (req.method !== 'POST') {
    sendWriteError(res, 405, 'method_not_allowed');
    return;
  }
  if (!isJsonContentType(req.headers['content-type'])) {
    sendWriteError(res, 415, 'unsupported_media_type');
    return;
  }
  void readRawBodyWithinLimit(req, DESKTOP_WRITE_MAX_BODY_BYTES).then((withinLimit) => {
    if (!withinLimit) {
      sendWriteError(res, 413, 'body_too_large');
      return;
    }
    sendWriteError(res, 403, 'write_channel_disabled', 'DESKTOP_WRITE_DISABLED');
  });
}
