import { timingSafeEqual } from 'node:crypto';
import {
  INTERNAL_CONTROL_MAX_BODY_BYTES,
  INTERNAL_CONTROL_TOKEN_HEADER,
} from '@wbfm/shared/schemas';

/** 内部端点统一 JSON 响应（no-store；错误体只含 errorCode，不泄露内部细节或凭证） */
export function internalJson(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

export type InternalGuardResult =
  | { ok: true; rawBody: string }
  | { ok: false; response: Response };

function isJsonContentType(request: Request): boolean {
  const raw = request.headers.get('content-type');
  if (typeof raw !== 'string') return false;
  return raw.split(';')[0]?.trim().toLowerCase() === 'application/json';
}

/** §2.2：出现公开 token / query token / 浏览器上下文头即 403（即使内部凭证正确） */
function hasForbiddenContext(request: Request): boolean {
  if (request.headers.has('x-wbfm-token')) return true;
  const browserHeaders = ['origin', 'referer', 'sec-fetch-site', 'sec-fetch-mode'];
  if (browserHeaders.some((name) => request.headers.has(name))) return true;
  try {
    return new URL(request.url).searchParams.has('token');
  } catch {
    return true;
  }
}

function safeTokenEqual(provided: string | null, expected: string | null): boolean {
  if (typeof provided !== 'string' || typeof expected !== 'string' || expected.length === 0) {
    return false;
  }
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * v7.10 Task 0：core 内部端点统一守卫（不走 assertToken，独立于 WBFM_TOKEN 与 computer Bearer）。
 * 校验顺序（§2.2/§8.1）：方法 405 → content-type 415 → body 上限 413 → 禁止上下文 403 → 内部凭证 401。
 */
export async function guardInternalRequest(
  request: Request,
  expectedToken: string | null,
  options?: { maxBodyBytes?: number },
): Promise<InternalGuardResult> {
  const maxBodyBytes = options?.maxBodyBytes ?? INTERNAL_CONTROL_MAX_BODY_BYTES;
  if (request.method !== 'POST') {
    return { ok: false, response: internalJson(405, { errorCode: 'method_not_allowed' }) };
  }
  if (!isJsonContentType(request)) {
    return { ok: false, response: internalJson(415, { errorCode: 'unsupported_media_type' }) };
  }
  const contentLength = request.headers.get('content-length');
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBodyBytes) {
      return { ok: false, response: internalJson(413, { errorCode: 'body_too_large' }) };
    }
  }
  let rawBody = '';
  if (request.body) {
    const reader = request.body.getReader();
    const decoder = new TextDecoder();
    let totalBytes = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        totalBytes += value.byteLength;
        if (totalBytes > maxBodyBytes) {
          await reader.cancel().catch(() => { /* 忽略取消失败 */ });
          return { ok: false, response: internalJson(413, { errorCode: 'body_too_large' }) };
        }
        rawBody += decoder.decode(value, { stream: true });
      }
      rawBody += decoder.decode();
    } catch {
      return { ok: false, response: internalJson(422, { errorCode: 'invalid_json' }) };
    }
  }
  if (hasForbiddenContext(request)) {
    return { ok: false, response: internalJson(403, { errorCode: 'internal_forbidden_context' }) };
  }
  const provided = request.headers.get(INTERNAL_CONTROL_TOKEN_HEADER);
  if (!safeTokenEqual(provided, expectedToken)) {
    return { ok: false, response: internalJson(401, { errorCode: 'internal_unauthorized' }) };
  }
  return { ok: true, rawBody };
}
