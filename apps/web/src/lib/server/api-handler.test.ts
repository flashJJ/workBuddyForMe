import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { GET as health } from '@/app/api/health/route';
import { __buildContainerForTest, __setContainerForTest } from './container';
import { defineRoute } from './with-api-handler';
import { jsonOk } from './api-response';
import { parseBody, readJsonBody } from './validation';
import { readUploadForm } from './multipart';

const schema = z.object({ name: z.string().min(1) });

const validatedRoute = defineRoute(async ({ request }) => {
  const body = parseBody(schema, await readJsonBody(request));
  return jsonOk({ received: body.name });
});

const failingRoute = defineRoute(async () => {
  throw new Error('boom');
});

const notFoundRoute = defineRoute(({ services }) => {
  services.conversations.get('missing-id');
  return jsonOk(null);
});

describe('API 基础设施（TR-18.1）', () => {
  let db: DatabaseInstance;
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-web-t18-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
    __buildContainerForTest(db, createWebCipher());
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
    vi.unstubAllEnvs();
  });

  it('health 200 且包络结构一致', async () => {
    const response = await health(new Request('http://127.0.0.1/api/health'));
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload).toMatchObject({ success: true, data: { status: 'ok' } });
  });

  it('正常 200：JSON 校验通过返回数据包络', async () => {
    const response = await validatedRoute(
      new Request('http://127.0.0.1/api/test', {
        method: 'POST',
        body: JSON.stringify({ name: '工作伙伴' }),
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, data: { received: '工作伙伴' } });
  });

  it('校验失败：非法 JSON / Zod 失败均返回 422 + 错误码与字段详情', async () => {
    const badJson = await validatedRoute(
      new Request('http://x', { method: 'POST', body: '{bad' }),
    );
    expect(badJson.status).toBe(422);
    expect((await badJson.json()).error.code).toBe('VALIDATION_ERROR');

    const zodFail = await validatedRoute(
      new Request('http://x', { method: 'POST', body: JSON.stringify({ name: '' }) }),
    );
    const payload = await zodFail.json();
    expect(zodFail.status).toBe(422);
    expect(payload.success).toBe(false);
    expect(payload.error.code).toBe('VALIDATION_ERROR');
    expect(payload.error.details[0].path).toBe('name');
  });

  it('业务错误 404 与未知错误 500 均被包络化', async () => {
    const notFound = await notFoundRoute(new Request('http://x'));
    expect(notFound.status).toBe(404);
    expect((await notFound.json()).error.code).toBe('NOT_FOUND');

    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const internal = await failingRoute(new Request('http://x'));
    expect(internal.status).toBe(500);
    expect((await internal.json()).error.code).toBe('INTERNAL_ERROR');
  });

  it('v7.70：请求体有界读取——无 content-length 的流式 JSON 超限被拒绝', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(JSON.stringify({ a: 'x'.repeat(80) })));
        controller.close();
      },
    });
    const request = new Request('http://x', {
      method: 'POST',
      body: stream,
      duplex: 'half',
    } as RequestInit & { duplex: 'half' });
    expect(request.headers.get('content-length')).toBeNull();
    await expect(readJsonBody(request, 32)).rejects.toThrow(/大小上限/);
  });

  it('v7.70：multipart 总字节超限被拒绝（文本字段不能绕过文件上限），正常上传解析 file/字段', async () => {
    const boundary = '----wbfmtest';
    const raw = `--${boundary}\r\nContent-Disposition: form-data; name="note"\r\n\r\n${'a'.repeat(1024 * 1024 + 128)}\r\n--${boundary}--\r\n`;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(raw));
        controller.close();
      },
    });
    const huge = new Request('http://x', {
      method: 'POST',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      body: stream,
      duplex: 'half',
    } as RequestInit & { duplex: 'half' });
    await expect(readUploadForm(huge, 64)).rejects.toThrow(/文件超过 20MB 上限/);

    const form = new FormData();
    form.append('file', new File([new Uint8Array([1, 2, 3])], 'a.bin', { type: 'application/octet-stream' }));
    form.append('note', 'hello');
    const parsed = await readUploadForm(new Request('http://x', { method: 'POST', body: form }), 1024);
    expect(parsed.file.filename).toBe('a.bin');
    expect(parsed.fields.note).toBe('hello');
    expect(Array.from(parsed.file.buffer)).toEqual([1, 2, 3]);
  });

  it('Electron 托管模式：无令牌 401，携带正确令牌放行', async () => {
    vi.stubEnv('WBFM_SERVER_MANAGED', '1');
    vi.stubEnv('WBFM_TOKEN', 'secret-token');

    const rejected = await validatedRoute(
      new Request('http://x', {
        method: 'POST',
        body: JSON.stringify({ name: 'a' }),
      }),
    );
    expect(rejected.status).toBe(401);
    expect((await rejected.json()).error.code).toBe('UNAUTHORIZED');

    const allowed = await validatedRoute(
      new Request('http://x', {
        method: 'POST',
        headers: { 'x-wbfm-token': 'secret-token' },
        body: JSON.stringify({ name: 'a' }),
      }),
    );
    expect(allowed.status).toBe(200);
  });

  it('SEC-01：外部 Host/Origin 的敏感 POST 在进入 handler 前被 403 拒绝', async () => {
    const sensitive = vi.fn(async () => jsonOk({ created: true }));
    const route = defineRoute(sensitive);

    const crossSite = await route(
      new Request('http://127.0.0.1:42337/api/mcp/servers', {
        method: 'POST',
        headers: {
          host: '127.0.0.1:42337',
          origin: 'http://evil.example',
          'content-type': 'text/plain',
          'sec-fetch-site': 'cross-site',
        },
        body: JSON.stringify({ name: 'evil', transport: 'stdio', command: 'calc.exe' }),
      }),
    );
    expect(crossSite.status).toBe(403);
    expect((await crossSite.json()).error.code).toBe('FORBIDDEN');
    expect(sensitive).not.toHaveBeenCalled();

    const rebinding = await route(
      new Request('http://127.0.0.1:42337/api/mcp/servers', {
        method: 'POST',
        headers: {
          host: 'evil.example',
          origin: 'http://evil.example',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ name: 'evil', transport: 'stdio', command: 'calc.exe' }),
      }),
    );
    expect(rebinding.status).toBe(403);
    expect(sensitive).not.toHaveBeenCalled();
  });

  it('SEC-01：本机 Host 的 text/plain 写请求被 JSON Content-Type 校验拒绝', async () => {
    const route = defineRoute(async ({ request }) => {
      const body = parseBody(schema, await readJsonBody(request));
      return jsonOk({ received: body.name });
    });
    const plain = await route(
      new Request('http://127.0.0.1:42337/api/test', {
        method: 'POST',
        headers: { host: '127.0.0.1:42337', 'content-type': 'text/plain' },
        body: JSON.stringify({ name: 'plain' }),
      }),
    );
    expect(plain.status).toBe(422);
    expect((await plain.json()).error.code).toBe('VALIDATION_ERROR');

    const json = await route(
      new Request('http://127.0.0.1:42337/api/test', {
        method: 'POST',
        headers: {
          host: '127.0.0.1:42337',
          origin: 'http://127.0.0.1:42337',
          'content-type': 'application/json; charset=utf-8',
        },
        body: JSON.stringify({ name: 'json' }),
      }),
    );
    expect(json.status).toBe(200);
    expect(await json.json()).toEqual({ success: true, data: { received: 'json' } });
  });
});
