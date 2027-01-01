import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDatabase, createSettingsRepository } from '@wbfm/database';
import type { SecretCipher } from '../../secrets/cipher';
import { createSearchService } from './search-service';
import { resolveSearchSettings } from './search-settings';

const cipher: SecretCipher = {
  encrypt: (plaintext) => `enc:${plaintext}`,
  decrypt: (ciphertext) => (ciphertext.startsWith('enc:') ? ciphertext.slice(4) : null),
};

describe('search service', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('mock provider 返回结果且不发起网络请求', async () => {
    const db = createDatabase(':memory:');
    const settings = createSettingsRepository(db);
    settings.setJson('app-settings', {
      searchSettings: {
        provider: 'mock',
        endpoint: '',
        maxResults: 4,
        timeoutMs: 10_000,
        allowPrivateEndpoint: false,
      },
    });
    vi.stubGlobal('fetch', vi.fn());
    const search = createSearchService({ db, cipher });
    const result = await search.search({ query: 'hi', maxResults: 2 });
    expect(result.provider).toBe('mock');
    expect(result.results).toHaveLength(2);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('未启用时返回 not_configured', async () => {
    const db = createDatabase(':memory:');
    const search = createSearchService({ db, cipher });
    await expect(search.search({ query: 'hi' })).rejects.toMatchObject({
      name: 'SearchError',
      reason: 'not_configured',
    });
    await expect(search.testConnection()).resolves.toMatchObject({ ok: false });
  });

  it('自建 SearXNG 显式允许私网后可请求本机地址', async () => {
    const db = createDatabase(':memory:');
    const settings = createSettingsRepository(db);
    settings.setJson('app-settings', {
      searchSettings: {
        provider: 'searxng',
        endpoint: 'http://127.0.0.1:8080',
        maxResults: 2,
        timeoutMs: 5000,
        allowPrivateEndpoint: true,
      },
    });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ results: [{ title: 'A', url: 'https://a.example', content: 'x' }] }), {
        headers: { 'content-type': 'application/json' },
      }),
    );
    const fetchFactory = vi.fn((_allowPrivate: boolean) => fetchMock as unknown as typeof fetch);
    const search = createSearchService({ db, cipher, fetchFactory });
    const result = await search.search({ query: 'hi' });
    expect(result.results[0]?.title).toBe('A');
    // v7.70 SEC-05：策略透传，实际连接交给 pinned fetch
    expect(fetchFactory).toHaveBeenCalledWith(true);
    expect(fetchMock.mock.calls[0]?.[0]).toContain('127.0.0.1:8080/search');
  });

  it('SEC-05：公网搜索使用 allowPrivate=false 的 pinned fetch 策略', async () => {
    const db = createDatabase(':memory:');
    const settings = createSettingsRepository(db);
    settings.setJson('app-settings', {
      searchSettings: {
        provider: 'searxng',
        endpoint: 'https://8.8.8.8',
        maxResults: 2,
        timeoutMs: 5000,
        allowPrivateEndpoint: false,
      },
    });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ results: [{ title: 'B', url: 'https://b.example', content: 'y' }] }),
        { headers: { 'content-type': 'application/json' } },
      ),
    );
    const fetchFactory = vi.fn((_allowPrivate: boolean) => fetchMock as unknown as typeof fetch);
    const search = createSearchService({ db, cipher, fetchFactory });
    const result = await search.search({ query: 'hi' });
    expect(result.results[0]?.title).toBe('B');
    expect(fetchFactory).toHaveBeenCalledWith(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toContain('https://8.8.8.8/search');
  });

  it('settings 钳制非法值', () => {
    expect(resolveSearchSettings({ provider: 'bad', maxResults: 99, timeoutMs: 1 })).toMatchObject({
      provider: 'none',
      maxResults: 8,
      timeoutMs: 1000,
    });
  });
});
