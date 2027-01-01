import { afterEach, describe, expect, it, vi } from 'vitest';
import { http, HttpResponse, setupMsw } from '../testing/msw';
import { createSearchProvider } from './index';
import { SearchError } from './types';

const SETTINGS = {
  provider: 'searxng' as const,
  endpoint: 'https://search.example',
  maxResults: 5,
  timeoutMs: 5000,
  allowPrivateEndpoint: false,
  fetchMaxBytes: 8 * 1024 * 1024,
  researchDepth: 'standard' as const,
};
const server = setupMsw();

describe('search providers', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('SearXNG 映射结果并限制条数', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          results: [
            { title: 'A', url: 'https://a.example/x', content: 'snippet a', engine: 'google' },
            { title: 'B', url: 'https://b.example/y', content: 'snippet b', engine: 'bing' },
            { title: '', url: 'https://bad.example' },
          ],
        }),
        { headers: { 'content-type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const provider = createSearchProvider(SETTINGS);
    const response = await provider.search({ query: '测试', maxResults: 2, freshness: 'day' });
    expect(response.results).toHaveLength(2);
    expect(response.results[0]).toMatchObject({
      title: 'A',
      url: 'https://a.example/x',
      snippet: 'snippet a',
      source: 'google',
    });
    expect(fetchMock.mock.calls[0]?.[0]).toContain('/search?');
    expect(fetchMock.mock.calls[0]?.[0]).toContain('time_range=day');
  });

  it('SearXNG 429 映射为 rate_limited', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('limited', { status: 429 })));
    const provider = createSearchProvider(SETTINGS);
    await expect(provider.search({ query: 'x' })).rejects.toMatchObject({
      name: 'SearchError',
      reason: 'rate_limited',
      status: 429,
    });
  });

  it('SearXNG 200 返回反爬网页时给出可读错误', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(
        () =>
          new Response('<!doctype html><title>Making sure you are not a bot!</title>', {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' },
          }),
      ),
    );
    const provider = createSearchProvider(SETTINGS);
    await expect(provider.search({ query: 'x' })).rejects.toMatchObject({
      name: 'SearchError',
      reason: 'invalid_response',
    });
    await expect(provider.search({ query: 'x' })).rejects.toThrow(/不是 JSON/);
  });

  it('SearXNG 403 网页错误页不把 HTML 塞进提示', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('<!doctype html><h1>Forbidden</h1>', {
          status: 403,
          headers: { 'content-type': 'text/html' },
        }),
      ),
    );
    const provider = createSearchProvider(SETTINGS);
    await expect(provider.search({ query: 'x' })).rejects.toThrow(/换实例或自建/);
    await expect(provider.search({ query: 'x' })).rejects.not.toThrow(/doctype/);
  });

  it('SearXNG 0 条且有不可用引擎时，错误里带引擎与原因', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            results: [],
            unresponsive_engines: [
              ['brave', 'timeout'],
              ['duckduckgo', 'timeout'],
            ],
          }),
          { headers: { 'content-type': 'application/json' } },
        ),
      ),
    );
    const provider = createSearchProvider(SETTINGS);
    // 单次调用同时校验类型与文案（Response body 只能读一次，不能重复 search）
    const error: unknown = await provider.search({ query: 'x' }).catch((e: unknown) => e);
    expect(error).toMatchObject({ name: 'SearchError', reason: 'unreachable' });
    expect((error as Error).message).toMatch(/brave（timeout）/);
  });

  it('mock 结果固定且不发起网络请求', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const provider = createSearchProvider({ ...SETTINGS, provider: 'mock' });
    const response = await provider.search({ query: 'hello', maxResults: 2 });
    expect(response.provider).toBe('mock');
    expect(response.results).toHaveLength(2);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('none 未配置时抛 not_configured', () => {
    expect(() => createSearchProvider({ ...SETTINGS, provider: 'none' })).toThrow(SearchError);
  });

  it('SEC-04：重定向逐跳校验，302 到回环地址时不发起第二跳', async () => {
    let hits = 0;
    server.use(
      http.get('https://search.example/search*', () => {
        hits += 1;
        return new HttpResponse(null, {
          status: 302,
          headers: { location: 'http://127.0.0.1:11434/secret' },
        });
      }),
    );
    const seen: string[] = [];
    const provider = createSearchProvider(SETTINGS, null, {
      validateUrl: (url) => {
        seen.push(url);
        if (new URL(url).hostname === '127.0.0.1') throw new SearchError('blocked', '内网重定向被拒绝');
      },
    });
    await expect(provider.search({ query: 'x' })).rejects.toMatchObject({
      name: 'SearchError',
      reason: 'blocked',
    });
    expect(seen).toHaveLength(2);
    expect(seen[1]).toContain('127.0.0.1');
    expect(hits).toBe(1);
  });

  it('SEC-04：超大响应体有界读取并拒绝', async () => {
    server.use(
      http.get('https://search.example/search*', () =>
        HttpResponse.json({ results: [{ title: 'x', url: 'https://a.example', content: 'x'.repeat(200) }] }),
      ),
    );
    const provider = createSearchProvider(SETTINGS, null, { maxResponseBytes: 32 });
    await expect(provider.search({ query: 'x' })).rejects.toMatchObject({
      name: 'SearchError',
      reason: 'invalid_response',
    });
  });
});
