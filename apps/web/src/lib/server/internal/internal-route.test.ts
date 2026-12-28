import { describe, expect, it } from 'vitest';
import {
  INTERNAL_CONTROL_MAX_BODY_BYTES,
  INTERNAL_CONTROL_TOKEN_HEADER,
} from '@wbfm/shared/schemas';
import { guardInternalRequest } from './internal-route';

const TOKEN = 't'.repeat(64);
const URL = 'http://127.0.0.1:42337/api/internal/v1/action-tickets/redeem';

interface RequestOptions {
  method?: string;
  contentType?: string | null;
  headers?: Record<string, string>;
  body?: string;
  url?: string;
}

function makeRequest(options: RequestOptions = {}): Request {
  const headers: Record<string, string> = {};
  if (options.contentType !== null) {
    headers['content-type'] = options.contentType ?? 'application/json';
  }
  Object.assign(headers, options.headers ?? {});
  const method = options.method ?? 'POST';
  const hasBody = method !== 'GET' && method !== 'HEAD' && options.body !== undefined;
  return new Request(options.url ?? URL, {
    method,
    headers,
    ...(hasBody ? { body: options.body } : {}),
  });
}

async function read(res: Response): Promise<{ status: number; json: unknown; cache: string | null }> {
  return { status: res.status, json: await res.json(), cache: res.headers.get('cache-control') };
}

describe('core 内部端点统一守卫（v7.10 Task 0）', () => {
  it('通过校验返回原始 body 文本', async () => {
    const result = await guardInternalRequest(
      makeRequest({ headers: { [INTERNAL_CONTROL_TOKEN_HEADER]: TOKEN }, body: '{"a":1}' }),
      TOKEN,
    );
    expect(result).toEqual({ ok: true, rawBody: '{"a":1}' });
  });

  it('非 POST 405、非 JSON 415、超过 16KiB 413，均 no-store', async () => {
    const get = await guardInternalRequest(makeRequest({ method: 'GET' }), TOKEN);
    expect(get.ok).toBe(false);
    if (!get.ok) {
      const res = await read(get.response);
      expect(res.status).toBe(405);
      expect(res.json).toEqual({ errorCode: 'method_not_allowed' });
      expect(res.cache).toBe('no-store');
    }
    const plain = await guardInternalRequest(
      makeRequest({ contentType: 'text/plain', headers: { [INTERNAL_CONTROL_TOKEN_HEADER]: TOKEN }, body: '{}' }),
      TOKEN,
    );
    expect(plain.ok).toBe(false);
    if (!plain.ok) expect((await read(plain.response)).status).toBe(415);

    const noContentType = await guardInternalRequest(makeRequest({ contentType: null }), TOKEN);
    expect(noContentType.ok).toBe(false);
    if (!noContentType.ok) expect((await read(noContentType.response)).status).toBe(415);

    const oversizedBody = JSON.stringify({ x: 'a'.repeat(INTERNAL_CONTROL_MAX_BODY_BYTES) });
    const tooLarge = await guardInternalRequest(
      makeRequest({ headers: { [INTERNAL_CONTROL_TOKEN_HEADER]: TOKEN }, body: oversizedBody }),
      TOKEN,
    );
    expect(tooLarge.ok).toBe(false);
    if (!tooLarge.ok) {
      const res = await read(tooLarge.response);
      expect(res.status).toBe(413);
      expect(res.json).toEqual({ errorCode: 'body_too_large' });
    }

    const declared = await guardInternalRequest(
      makeRequest({
        headers: {
          [INTERNAL_CONTROL_TOKEN_HEADER]: TOKEN,
          'content-length': String(INTERNAL_CONTROL_MAX_BODY_BYTES + 1),
        },
        body: '{}',
      }),
      TOKEN,
    );
    expect(declared.ok).toBe(false);
    if (!declared.ok) expect((await read(declared.response)).status).toBe(413);
  });

  it('无 content-length 的超大流式请求在超限时立即 413 并取消读取', async () => {
    let pulls = 0;
    let cancelled = false;
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(encoder.encode('a'.repeat(8)));
      },
      cancel() {
        cancelled = true;
      },
    });
    const init = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: stream,
      duplex: 'half',
    } as RequestInit & { duplex: 'half' };
    const result = await guardInternalRequest(
      new Request(URL, init),
      TOKEN,
      { maxBodyBytes: 16 },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect((await read(result.response)).status).toBe(413);
    expect(pulls).toBeLessThanOrEqual(4);
    expect(cancelled).toBe(true);
  });

  it('携带公开 token、query token 或浏览器头时即使内部凭证正确也 403', async () => {
    const cases: RequestOptions[] = [
      { headers: { [INTERNAL_CONTROL_TOKEN_HEADER]: TOKEN, 'x-wbfm-token': 'public' } },
      { url: `${URL}?token=public`, headers: { [INTERNAL_CONTROL_TOKEN_HEADER]: TOKEN } },
      { headers: { [INTERNAL_CONTROL_TOKEN_HEADER]: TOKEN, origin: 'http://127.0.0.1:42337' } },
      { headers: { [INTERNAL_CONTROL_TOKEN_HEADER]: TOKEN, referer: 'http://127.0.0.1:42337/' } },
      { headers: { [INTERNAL_CONTROL_TOKEN_HEADER]: TOKEN, 'sec-fetch-site': 'same-origin' } },
      { headers: { [INTERNAL_CONTROL_TOKEN_HEADER]: TOKEN, 'sec-fetch-mode': 'cors' } },
    ];
    for (const options of cases) {
      const result = await guardInternalRequest(makeRequest({ ...options, body: '{}' }), TOKEN);
      expect(result.ok, JSON.stringify(options)).toBe(false);
      if (!result.ok) {
        const res = await read(result.response);
        expect(res.status, JSON.stringify(options)).toBe(403);
        expect(res.json, JSON.stringify(options)).toEqual({ errorCode: 'internal_forbidden_context' });
      }
    }
  });

  it('内部凭证缺失/错误/未配置统一 401 internal_unauthorized，不区分文案', async () => {
    const missing = await guardInternalRequest(makeRequest({ body: '{}' }), TOKEN);
    const wrong = await guardInternalRequest(
      makeRequest({ headers: { [INTERNAL_CONTROL_TOKEN_HEADER]: 'wrong' }, body: '{}' }),
      TOKEN,
    );
    const unconfigured = await guardInternalRequest(
      makeRequest({ headers: { [INTERNAL_CONTROL_TOKEN_HEADER]: TOKEN }, body: '{}' }),
      null,
    );
    for (const result of [missing, wrong, unconfigured]) {
      expect(result.ok).toBe(false);
      if (!result.ok) {
        const res = await read(result.response);
        expect(res.status).toBe(401);
        expect(res.json).toEqual({ errorCode: 'internal_unauthorized' });
        expect(res.cache).toBe('no-store');
      }
    }
  });
});
