import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { SsrfBlockedError } from '../tools/ssrf-guard';
import { createPinnedFetch, type PinnedFetchOptions } from './pinned-fetch';
import { followRedirects } from './safe-web-fetch';

interface RecordedRequest {
  url?: string;
  host?: string;
}

let server: http.Server;
let port: number;
let requests: RecordedRequest[] = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    requests.push({ url: req.url, host: req.headers.host });
    if (req.url === '/pinned') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, host: req.headers.host }));
      return;
    }
    if (req.url === '/redirect') {
      res.writeHead(302, { location: '/target' });
      res.end('redirect');
      return;
    }
    if (req.url === '/target') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('target');
      return;
    }
    if (req.url === '/start') {
      res.writeHead(302, { location: '/final' });
      res.end('start');
      return;
    }
    if (req.url === '/final') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<p>final</p>');
      return;
    }
    if (req.url === '/gzip') {
      res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' });
      res.end(gzipSync(Buffer.from(JSON.stringify({ ok: true }))));
      return;
    }
    res.writeHead(404);
    res.end('nope');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterEach(() => {
  requests = [];
});

afterAll(async () => {
  server.closeAllConnections?.();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function pinnedToLoopback(
  options: Omit<PinnedFetchOptions, 'resolveHost'> = {},
  resolvedHosts: string[] = [],
): typeof fetch {
  return createPinnedFetch({
    allowPrivate: true,
    ...options,
    resolveHost: async (hostname) => {
      resolvedHosts.push(hostname);
      return [{ address: '127.0.0.1', family: 4 }];
    },
  });
}

describe('v7.70 SEC-05 连接级 DNS pin', () => {
  it('解析后固定到已校验地址：不存在域名也可连到 pin IP，Host 保持原域名', async () => {
    const lookups: string[] = [];
    const fetchImpl = pinnedToLoopback({}, lookups);
    const response = await fetchImpl(`http://rebind.example:${port}/pinned`);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      host: `rebind.example:${port}`,
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.host).toBe(`rebind.example:${port}`);
    // 连接只用这次校验结果，不再交给系统二次解析（否则 rebind.example 无法解析）
    expect(lookups).toEqual(['rebind.example']);
  });

  it('解析结果命中内网时在连接前拒绝，不发起请求', async () => {
    const fetchImpl = createPinnedFetch({
      allowPrivate: false,
      resolveHost: async () => [{ address: '127.0.0.1', family: 4 }],
    });
    await expect(fetchImpl(`http://evil.example:${port}/pinned`)).rejects.toBeInstanceOf(
      SsrfBlockedError,
    );
    expect(requests).toHaveLength(0);
  });

  it('redirect:manual 原样返回 3xx，不自动跟随', async () => {
    const fetchImpl = pinnedToLoopback();
    const response = await fetchImpl(`http://rebind.example:${port}/redirect`, {
      redirect: 'manual',
    });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/target');
    expect(requests.map((request) => request.url)).toEqual(['/redirect']);
    await response.body?.cancel().catch(() => {});
  });

  it('跟随重定向时逐跳重新校验并 pin', async () => {
    const resolved: string[] = [];
    const fetchImpl = pinnedToLoopback({}, resolved);
    const response = await fetchImpl(`http://rebind.example:${port}/redirect`);
    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe('target');
    expect(requests.map((request) => request.url)).toEqual(['/redirect', '/target']);
    expect(resolved).toEqual(['rebind.example', 'rebind.example']);
  });

  it('pin 连接保留 fetch 的 gzip 解压能力', async () => {
    const fetchImpl = pinnedToLoopback();
    const response = await fetchImpl(`http://rebind.example:${port}/gzip`);
    await expect(response.json()).resolves.toEqual({ ok: true });
  });

  it('safe-web-fetch 的 followRedirects 使用注入的 pinned fetch 逐跳跟随', async () => {
    const previous = process.env.WBFM_FETCH_ALLOW_PRIVATE;
    process.env.WBFM_FETCH_ALLOW_PRIVATE = '1';
    try {
      const fetchImpl = pinnedToLoopback();
      const { response, finalUrl } = await followRedirects(
        new URL(`http://pinned.example:${port}/start`),
        new AbortController().signal,
        'text/html',
        fetchImpl,
      );
      expect(response.status).toBe(200);
      await expect(response.text()).resolves.toContain('final');
      expect(finalUrl.pathname).toBe('/final');
      expect(requests.map((request) => request.url)).toEqual(['/start', '/final']);
    } finally {
      if (previous === undefined) delete process.env.WBFM_FETCH_ALLOW_PRIVATE;
      else process.env.WBFM_FETCH_ALLOW_PRIVATE = previous;
    }
  });
});
