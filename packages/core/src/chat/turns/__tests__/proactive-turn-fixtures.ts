import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';
import {
  createDatabase,
  createModelRepository,
  createProviderRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import type { Assistant } from '@wbfm/shared/types';
import { createWebCipher, type SecretCipher } from '../../../secrets/cipher';
import { createAssistantsService } from '../../../services/assistant/assistant-service';
import { createSettingsService } from '../../../services/settings/settings-service';
import type { OrchestratorEvent } from '../../base/types';

export const SSE_BODY =
  'data: {"choices":[{"delta":{"content":"嗨，还记得我们刚才聊的 AI 入门吗？"}}]}\n\n' +
  'data: {"choices":[{"delta":{}}],"usage":{"prompt_tokens":80,"completion_tokens":12,"total_tokens":92}}\n\n' +
  'data: [DONE]\n\n';

export async function drain(generator: AsyncGenerator<OrchestratorEvent>) {
  const events: OrchestratorEvent[] = [];
  for await (const event of generator) events.push(event);
  return events;
}

export interface ProactiveHarness {
  db: DatabaseInstance;
  cipher: SecretCipher;
  fetchMock: ReturnType<typeof vi.fn>;
  seed: () => Assistant;
  mockSse: (body?: string) => void;
  dispose: () => void;
}

/** 主动说话测试环境：临时数据根 + 内存库 + fetch 桩；seed 建供应商/模型/默认助手 */
export function createProactiveHarness(): ProactiveHarness {
  const tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-proactive-'));
  setDataRootForTest(tempRoot);
  const db = createDatabase(':memory:');
  const cipher = createWebCipher();
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);

  const seed = () => {
    const providers = createProviderRepository(db);
    const models = createModelRepository(db);
    const provider = providers.create({
      name: '测试供应',
      protocol: 'openai-compatible',
      baseUrl: 'https://api.example.com/v1',
      apiKeyCipher: '',
      enabled: true,
      sortOrder: 0,
    });
    const model = models.create({
      providerId: provider.id,
      modelId: 'gpt-test',
      displayName: '测试模型',
      capabilities: ['chat'],
      contextWindow: 4096,
    });
    createSettingsService({ db, cipher }).update({ defaultChatModelId: model.id });
    return createAssistantsService({ db, cipher }).list()[0]!;
  };

  const mockSse = (body = SSE_BODY) => {
    fetchMock.mockResolvedValue(
      new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    );
  };

  const dispose = () => {
    vi.unstubAllGlobals();
    db.close();
    resetDataRootForTest();
  };

  return { db, cipher, fetchMock, seed, mockSse, dispose };
}
