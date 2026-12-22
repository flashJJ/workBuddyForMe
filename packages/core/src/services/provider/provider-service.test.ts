import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher, type SecretCipher } from '../../secrets/cipher';
import { createModelService } from './model-service';
import { createProviderService } from './provider-service';

describe('provider/model 服务（TR-12.2）', () => {
  let db: DatabaseInstance;
  let cipher: SecretCipher;
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-core-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
    cipher = createWebCipher();
  });

  afterEach(() => {
    db.close();
    resetDataRootForTest();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('testConnection 成功与失败归一化', async () => {
    const providers = createProviderService({ db, cipher });
    const models = createModelService({ db, cipher });
    const provider = providers.create({
      name: 'P',
      protocol: 'openai-compatible',
      baseUrl: 'https://x/v1',
      apiKey: 'sk-x',
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: [{ id: 'm-a' }] }), {
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: [{ id: 'm1' }, { id: 'm2' }] }), {
          headers: { 'content-type': 'application/json' },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    await expect(providers.testConnection(provider.id)).resolves.toMatchObject({
      ok: true,
      status: 'verified',
      checks: [{ step: 'models', ok: true }],
    });
    // v0.5：远端模型发现返回 DiscoveredModel（OpenAI 兼容协议无上下文长度字段，恒为 null）
    await expect(models.fetchRemoteList(provider.id)).resolves.toEqual([
      { id: 'm1', contextLength: null },
      { id: 'm2', contextLength: null },
    ]);

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { message: 'bad key' } }), { status: 401 }),
    );
    await expect(providers.testConnection(provider.id)).rejects.toMatchObject({
      name: 'ApiError',
      code: 'PROVIDER_ERROR',
      status: 502,
      details: { upstreamStatus: 401, providerMessage: 'bad key' },
    });
  });

  it('未知厂商不提供 /models：有对话模型时首字探活兜底', async () => {
    const providers = createProviderService({ db, cipher });
    const models = createModelService({ db, cipher });
    const provider = providers.create({
      name: 'Unknown',
      protocol: 'openai-compatible',
      baseUrl: 'https://unknown.example/v1',
      apiKey: 'sk-x',
    });
    models.add(provider.id, { modelId: 'unknown-chat', capabilities: ['chat'] });

    const sse = 'data: {"choices":[{"delta":{"content":"hi"}}]}\n\ndata: [DONE]\n\n';
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('not found', { status: 404 }))
      .mockResolvedValueOnce(
        new Response(sse, { headers: { 'content-type': 'text/event-stream' } }),
      );
    vi.stubGlobal('fetch', fetchMock);

    await expect(providers.testConnection(provider.id)).resolves.toMatchObject({
      ok: true,
      status: 'verified',
      checks: [
        { step: 'models', ok: false },
        { step: 'chat-probe', ok: true },
      ],
      modelId: 'unknown-chat',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('manual-only 厂商拉取远端模型：不请求 /models，直接返回推荐列表', async () => {
    const providers = createProviderService({ db, cipher });
    const models = createModelService({ db, cipher });
    const provider = providers.create({
      name: 'Ark Agent Plan',
      protocol: 'openai-compatible',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/plan/v3',
      apiKey: 'sk-ark',
    });
    vi.stubGlobal('fetch', vi.fn());

    await expect(models.fetchRemoteList(provider.id)).resolves.toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('/models 404 且有推荐模型：回落到预设模型列表', async () => {
    const providers = createProviderService({ db, cipher });
    const models = createModelService({ db, cipher });
    const provider = providers.create({
      name: 'DeepSeek',
      protocol: 'openai-compatible',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: 'sk-ds',
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('not found', { status: 404 })));

    await expect(models.fetchRemoteList(provider.id)).resolves.toEqual([
      { id: 'deepseek-chat', contextLength: null },
      { id: 'deepseek-reasoner', contextLength: null },
    ]);
  });

  it('不提供 /models 的厂商：manual-only 直接走首字探活', async () => {
    const providers = createProviderService({ db, cipher });
    const models = createModelService({ db, cipher });
    const provider = providers.create({
      name: 'Ark Agent Plan',
      protocol: 'openai-compatible',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/plan/v3',
      apiKey: 'sk-ark',
    });
    models.add(provider.id, { modelId: 'doubao-seed', capabilities: ['chat'] });

    const sse = 'data: {"choices":[{"delta":{"content":"hi"}}]}\n\ndata: [DONE]\n\n';
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(sse, { headers: { 'content-type': 'text/event-stream' } }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(providers.testConnection(provider.id)).resolves.toMatchObject({
      ok: true,
      status: 'verified',
      checks: [{ step: 'chat-probe', ok: true }],
      modelId: 'doubao-seed',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('manual-only 且无对话模型：返回 reachable_unverified，不伪造成功', async () => {
    const providers = createProviderService({ db, cipher });
    const provider = providers.create({
      name: 'Ark',
      protocol: 'openai-compatible',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/plan/v3',
      apiKey: 'sk-ark',
    });
    vi.stubGlobal('fetch', vi.fn());

    await expect(providers.testConnection(provider.id)).resolves.toMatchObject({
      ok: false,
      status: 'reachable_unverified',
      checks: [{ step: 'chat-probe', ok: false }],
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});
