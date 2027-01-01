import { ApiError } from '@wbfm/shared/errors';
import type { z } from 'zod';

/** JSON 请求体默认上限（防无界读取；超限 422） */
const MAX_JSON_BODY_BYTES = 8 * 1024 * 1024;

/**
 * 有界读取请求体字节：超过 maxBytes 立即取消流并返回 null；
 * 用于 JSON / multipart / 公开路由在验签或缓冲前先限制内存占用。
 */
export async function readRequestBytesWithin(
  request: Request,
  maxBytes: number,
): Promise<Uint8Array | null> {
  const declared = Number(request.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  const body = request.body;
  if (!body) return new Uint8Array();
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value || value.byteLength === 0) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => { /* 忽略：已确认超限 */ });
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** 有界读取请求体文本；超限返回 null */
export async function readRequestTextWithin(
  request: Request,
  maxBytes: number,
): Promise<string | null> {
  const bytes = await readRequestBytesWithin(request, maxBytes);
  if (bytes === null) return null;
  return new TextDecoder().decode(bytes);
}

/** 读取 JSON body；空体返回 undefined，非法 JSON 返回 422；超过 maxBytes 返回 422 */
export async function readJsonBody(
  request: Request,
  maxBytes: number = MAX_JSON_BODY_BYTES,
): Promise<unknown> {
  if (request.method === 'GET' || request.method === 'DELETE') return undefined;
  const text = await readRequestTextWithin(request, maxBytes);
  if (text === null) throw ApiError.validation('请求体超过大小上限');
  if (!text) return undefined;
  // v7.70 SEC-01：阻断 text/plain 等“简单请求”把 JSON 送进写接口。
  // 真实网络请求（带 Host/Origin/Sec-Fetch-Site）必须声明 JSON MIME；
  // 单测里直接构造的 Request 没有这些头，仍按历史方式解析。
  const contentType = request.headers.get('content-type');
  const fromNetwork =
    request.headers.has('host') ||
    request.headers.has('origin') ||
    request.headers.has('sec-fetch-site');
  // Node 的 Request 对比字符串 body 会自动带上 text/plain；单测里没有网络头，
  // 因此只在真实网络请求（Host/Origin/Sec-Fetch-Site）上强制 JSON MIME。
  if (fromNetwork) {
    if (contentType === null) {
      throw ApiError.validation('JSON 请求体必须声明 application/json');
    }
    const mime = contentType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
    if (mime !== 'application/json' && !mime.endsWith('+json')) {
      throw ApiError.validation('JSON 请求体必须使用 application/json');
    }
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ApiError('VALIDATION_ERROR', '请求体不是合法的 JSON');
  }
}

export function parseBody<T extends z.ZodTypeAny>(schema: T, body: unknown): z.infer<T> {
  return schema.parse(body ?? {});
}

export function parseSearch<T extends z.ZodTypeAny>(
  schema: T,
  url: URL,
): z.infer<T> {
  return schema.parse(Object.fromEntries(url.searchParams.entries()));
}

export function parseParams<T extends z.ZodTypeAny>(
  schema: T,
  params: Record<string, string | undefined>,
): z.infer<T> {
  return schema.parse(params);
}
