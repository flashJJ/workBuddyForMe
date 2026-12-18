import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  INTERNAL_BROWSER_SESSION_CLOSE_PATH,
  INTERNAL_CONTROL_MAX_BODY_BYTES,
  INTERNAL_CONTROL_TOKEN_HEADER,
} from '@wbfm/shared/schemas';
import {
  startComputerChannel,
  type ComputerChannel,
  type ComputerChannelHandlers,
} from '../control-channel';
import { READ_ROUTES, WRITE_ROUTES } from '../control/routes';

const INTERNAL_TOKEN = 'i'.repeat(64);
let channel: ComputerChannel | null = null;

afterEach(async () => {
  await channel?.close();
  channel = null;
});

interface CallOptions {
  method?: string;
  contentType?: string;
  body?: string;
  computerToken?: string | null;
  internalToken?: string | null;
  headers?: Record<string, string>;
}

/** 用 node:http 而非全局 fetch：避免 Node fetch 自动附加 sec-fetch-mode 被内部端点拒绝 */
async function call(path: string, options: CallOptions = {}): Promise<{
  status: number; json: unknown; cacheControl: string | null;
}> {
  const headers: Record<string, string> = {
    'content-type': options.contentType ?? 'application/json',
    ...(options.headers ?? {}),
  };
  const computerToken = 'computerToken' in options ? options.computerToken : channel!.token;
  if (computerToken !== null && computerToken !== undefined) {
    headers.authorization = `Bearer ${computerToken}`;
  }
  const internalToken = 'internalToken' in options ? options.internalToken : INTERNAL_TOKEN;
  if (internalToken !== null && internalToken !== undefined) {
    headers[INTERNAL_CONTROL_TOKEN_HEADER] = internalToken;
  }
  const method = options.method ?? 'POST';
  const hasBody = method !== 'GET' && method !== 'HEAD';
  const body = hasBody ? (options.body ?? '{"runId":"run-1"}') : undefined;
  return new Promise((resolve, reject) => {
    const req = http.request(`${channel!.url}${path}`, { method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        try {
          resolve({
            status: res.statusCode ?? 0,
            json: JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown,
            cacheControl: typeof res.headers['cache-control'] === 'string'
              ? res.headers['cache-control'] : null,
          });
        } catch (error) {
          reject(error);
        }
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}

async function setup(options: {
  internalToken?: string | null;
  omitClose?: boolean;
  closeImpl?: (runId: string) => Promise<void> | void;
} = {}) {
  const closeBrowserSession = vi.fn(options.closeImpl ?? (async () => {}));
  const inputSpies = {
    mouseMove: vi.fn(async () => ({ ok: true as const })),
    keyboardType: vi.fn(async () => ({ ok: true as const })),
    browserOpen: vi.fn(async () => ({ ok: true as const })),
    browserClick: vi.fn(async () => ({ ok: true as const })),
    browserClose: vi.fn(async () => ({ ok: true as const })),
  };
  channel = await startComputerChannel({
    handlers: inputSpies as unknown as ComputerChannelHandlers,
    ...(options.internalToken === null ? {} : { internalToken: options.internalToken ?? INTERNAL_TOKEN }),
    ...(options.omitClose ? {} : { internalCloseBrowserSession: closeBrowserSession }),
  });
  return { closeBrowserSession, inputSpies };
}

function expectNoSpies(spies: ReturnType<typeof vi.fn>[]): void {
  for (const spy of spies) expect(spy).not.toHaveBeenCalled();
}

describe('内部清理路由 /internal/browser-sessions/close（v7.10 Task 0）', () => {
  it('不在公开读写路由表中，仅 main 内部路由可见', () => {
    const paths = [...READ_ROUTES, ...WRITE_ROUTES].map((r) => r.path);
    expect(paths).not.toContain(INTERNAL_BROWSER_SESSION_CLOSE_PATH);
  });

  it('双凭证通过仅关闭指定 runId，不调用任何 input/写 handler，响应 no-store', async () => {
    const { closeBrowserSession, inputSpies } = await setup();
    const res = await call(INTERNAL_BROWSER_SESSION_CLOSE_PATH);
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true });
    expect(res.cacheControl).toBe('no-store');
    expect(closeBrowserSession).toHaveBeenCalledTimes(1);
    expect(closeBrowserSession).toHaveBeenCalledWith('run-1');
    expectNoSpies(Object.values(inputSpies));
  });

  it('缺/错 computer Bearer 或 internal token 均 401，且关闭 handler 不执行', async () => {
    const { closeBrowserSession } = await setup();
    for (const computerToken of [null, 'wrong-computer']) {
      const res = await call(INTERNAL_BROWSER_SESSION_CLOSE_PATH, { computerToken });
      expect(res.status).toBe(401);
      expect(res.json).toEqual({ errorCode: 'unauthorized' });
    }
    for (const internalToken of [null, 'wrong-internal']) {
      const res = await call(INTERNAL_BROWSER_SESSION_CLOSE_PATH, { internalToken });
      expect(res.status).toBe(401);
      expect(res.json).toEqual({ errorCode: 'internal_unauthorized' });
    }
    expect(closeBrowserSession).not.toHaveBeenCalled();
  });

  it('未配置内部凭证时 fail-closed 返回 401 internal_unauthorized', async () => {
    const { closeBrowserSession } = await setup({ internalToken: null });
    const res = await call(INTERNAL_BROWSER_SESSION_CLOSE_PATH);
    expect(res.status).toBe(401);
    expect(res.json).toEqual({ errorCode: 'internal_unauthorized' });
    expect(closeBrowserSession).not.toHaveBeenCalled();
  });

  it('公开 token、query token 或浏览器头即使双凭证正确也 403', async () => {
    const { closeBrowserSession } = await setup();
    const forbiddenHeaders: Record<string, string>[] = [
      { 'x-wbfm-token': 'public-token' },
      { origin: 'http://127.0.0.1:42337' },
      { referer: 'http://127.0.0.1:42337/' },
      { 'sec-fetch-site': 'same-origin' },
      { 'sec-fetch-mode': 'cors' },
    ];
    for (const headers of forbiddenHeaders) {
      const res = await call(INTERNAL_BROWSER_SESSION_CLOSE_PATH, { headers });
      expect(res.status, JSON.stringify(headers)).toBe(403);
      expect(res.json).toEqual({ errorCode: 'internal_forbidden_context' });
    }
    const query = await call(`${INTERNAL_BROWSER_SESSION_CLOSE_PATH}?token=public`);
    expect(query.status).toBe(403);
    expect(query.json).toEqual({ errorCode: 'internal_forbidden_context' });
    expect(closeBrowserSession).not.toHaveBeenCalled();
  });

  it('方法 405 → content-type 415 → body 上限 413，且不调用关闭 handler', async () => {
    const { closeBrowserSession } = await setup();
    const get = await call(INTERNAL_BROWSER_SESSION_CLOSE_PATH, { method: 'GET' });
    expect(get.status).toBe(405);
    expect(get.json).toEqual({ errorCode: 'method_not_allowed' });

    const plain = await call(INTERNAL_BROWSER_SESSION_CLOSE_PATH, {
      contentType: 'text/plain', body: '{"runId":"run-1"}',
    });
    expect(plain.status).toBe(415);
    expect(plain.json).toEqual({ errorCode: 'unsupported_media_type' });

    const oversized = JSON.stringify({ runId: 'a'.repeat(INTERNAL_CONTROL_MAX_BODY_BYTES) });
    const tooLarge = await call(INTERNAL_BROWSER_SESSION_CLOSE_PATH, { body: oversized });
    expect(tooLarge.status).toBe(413);
    expect(tooLarge.json).toEqual({ errorCode: 'body_too_large' });
    expect(closeBrowserSession).not.toHaveBeenCalled();
  });

  it('严格 JSON 与字段校验：非法 JSON/重复键/未知字段/无效 runId 返回 422', async () => {
    const { closeBrowserSession } = await setup();
    const cases: Array<[string, string]> = [
      ['{', 'invalid_json'],
      ['{"runId":"a","runId":"b"}', 'duplicate_json_key'],
      ['{"runId":"a","extra":1}', 'invalid_args'],
      ['{"runId":""}', 'invalid_args'],
      ['{}', 'invalid_args'],
      ['{"runId":"a\\u0000b"}', 'invalid_args'],
    ];
    for (const [body, errorCode] of cases) {
      const res = await call(INTERNAL_BROWSER_SESSION_CLOSE_PATH, { body });
      expect(res.status, body).toBe(422);
      expect(res.json, body).toEqual({ errorCode });
    }
    expect(closeBrowserSession).not.toHaveBeenCalled();
  });

  it('未注入关闭能力返回 503；关闭抛错返回 500 且不泄露内部细节', async () => {
    await setup({ omitClose: true });
    const unavailable = await call(INTERNAL_BROWSER_SESSION_CLOSE_PATH);
    expect(unavailable.status).toBe(503);
    expect(unavailable.json).toEqual({ errorCode: 'capability_unavailable' });
    await channel?.close();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { closeBrowserSession } = await setup({
        closeImpl: async () => { throw new Error('secret-detail-token'); },
      });
      const res = await call(INTERNAL_BROWSER_SESSION_CLOSE_PATH);
      expect(res.status).toBe(500);
      expect(res.json).toEqual({ errorCode: 'internal_close_failed' });
      expect(JSON.stringify(res.json)).not.toContain('secret-detail-token');
      expect(closeBrowserSession).toHaveBeenCalledTimes(1);
    } finally {
      errorSpy.mockRestore();
    }
  });
});
