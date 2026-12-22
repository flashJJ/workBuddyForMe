/** API 集成测试夹具（从 app/api/integration.test.ts 外提，守 260 行预警） */
import {
  createModelRepository,
  createProviderRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { createSettingsService } from '@wbfm/core/services';
import { createWebCipher } from '@wbfm/core/secrets';

export const jsonRequest = (body: unknown, method = 'POST') =>
  new Request('http://127.0.0.1/x', { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export const paramCtx = (id: string) => ({ params: Promise.resolve({ id }) });

export const SSE_BODY =
  'data: {"choices":[{"delta":{"content":"回答"}}]}\n\n' +
  'data: {"choices":[{"delta":{}}],"usage":{"prompt_tokens":3,"completion_tokens":2,"total_tokens":5}}\n\n' +
  'data: [DONE]\n\n';

export async function readAll(response: Response): Promise<string> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let raw = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    raw += decoder.decode(value, { stream: true });
  }
  return raw + decoder.decode();
}

export function seedChatModel(db: DatabaseInstance): string {
  const provider = createProviderRepository(db).create({
    name: 'p',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.example.com/v1',
    apiKeyCipher: '',
    enabled: true,
    sortOrder: 0,
  });
  const model = createModelRepository(db).create({
    providerId: provider.id,
    modelId: 'gpt-test',
    capabilities: ['chat'],
    contextWindow: null,
  });
  createSettingsService({ db, cipher: createWebCipher() }).update({
    defaultChatModelId: model.id,
  });
  return provider.id;
}
