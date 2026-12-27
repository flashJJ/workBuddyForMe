import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import {
  createDatabase,
  createModelRepository,
  createProviderRepository,
  createSettingsRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { createWebCipher } from '@wbfm/core/secrets';
import type { ModelCapability } from '@wbfm/shared/constants';
import { DEFAULT_OBSERVATION_RUNTIME_STATUS, observationRuntimeStatusSchema } from '@wbfm/shared/schemas';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { GET } from './route';

const VISION_CAPS: ModelCapability[] = ['chat', 'vision'];

describe('GET /api/pet/observation/status（v7.67 M1）', () => {
  let db: DatabaseInstance;
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-observation-status-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
    __buildContainerForTest(db, createWebCipher());
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
    rmSync(tempRoot, { recursive: true, force: true });
  });

  function addProvider(overrides: Partial<Parameters<ReturnType<typeof createProviderRepository>['create']>[0]> = {}) {
    return createProviderRepository(db).create({
      name: 'Provider',
      protocol: 'openai-compatible',
      baseUrl: 'https://api.example.com/v1',
      apiKeyCipher: null,
      enabled: true,
      sortOrder: 0,
      ...overrides,
    });
  }

  function addModel(providerId: string, overrides: Partial<Parameters<ReturnType<typeof createModelRepository>['create']>[0]> = {}) {
    return createModelRepository(db).create({
      providerId,
      modelId: 'vision-1',
      displayName: 'Vision One',
      capabilities: VISION_CAPS,
      contextWindow: null,
      ...overrides,
    });
  }

  it('无视觉模型时返回 none/unknown 默认状态且 schema 严格通过', async () => {
    const chatProvider = addProvider({ name: 'Chat Only' });
    addModel(chatProvider.id, { capabilities: ['chat'] });
    const response = await GET(new Request('http://x/api/pet/observation/status'));
    expect(response.status).toBe(200);
    const body = (await response.json()).data;
    expect(body).toEqual(DEFAULT_OBSERVATION_RUNTIME_STATUS);
    expect(observationRuntimeStatusSchema.safeParse(body).success).toBe(true);
  });

  it('仅有云端视觉模型时返回 cloud 摘要，不泄露 baseUrl/密钥', async () => {
    const provider = addProvider({
      name: 'Cloud Provider',
      baseUrl: 'https://api.cloud.test/v1',
      apiKeyCipher: 'cipher-secret-value',
    });
    const model = addModel(provider.id, { modelId: 'gpt-vision', displayName: 'GPT Vision' });
    const response = await GET(new Request('http://x/api/pet/observation/status'));
    const body = (await response.json()).data;
    expect(body).toMatchObject({
      model: {
        provider: 'cloud',
        modelId: model.id,
        modelName: 'GPT Vision',
        providerName: 'Cloud Provider',
      },
      permission: 'unknown',
      paused: false,
      active: false,
      audits: [],
    });
    expect(observationRuntimeStatusSchema.safeParse(body).success).toBe(true);
    const serialized = JSON.stringify(body);
    for (const secret of ['api.cloud.test', 'cipher-secret-value', 'apiKey']) {
      expect(serialized).not.toContain(secret);
    }
  });

  it('本地与云端并存时优先本地（即使默认对话模型是云端）；禁用的本地供应商被忽略', async () => {
    const localProvider = addProvider({
      name: 'Local Ollama',
      protocol: 'ollama',
      baseUrl: 'http://127.0.0.1:11434',
    });
    const localModel = addModel(localProvider.id, {
      modelId: 'qwen2.5vl', displayName: 'Qwen VL',
    });
    const cloudProvider = addProvider({ name: 'Cloud Provider' });
    const cloudModel = addModel(cloudProvider.id, {
      modelId: 'gpt-vision', displayName: 'GPT Vision',
    });
    createSettingsRepository(db).setJson('app-settings', { defaultChatModelId: cloudModel.id });

    const preferred = (await (await GET(new Request('http://x/api/pet/observation/status'))).json()).data;
    expect(preferred.model).toMatchObject({
      provider: 'local',
      modelId: localModel.id,
      modelName: 'Qwen VL',
    });

    createProviderRepository(db).update(localProvider.id, { enabled: false });
    const fallback = (await (await GET(new Request('http://x/api/pet/observation/status'))).json()).data;
    expect(fallback.model).toMatchObject({
      provider: 'cloud',
      modelId: cloudModel.id,
      modelName: 'GPT Vision',
    });
  });
});
