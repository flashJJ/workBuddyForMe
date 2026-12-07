import { expect, test, type APIRequestContext, type APIResponse } from '@playwright/test';
import { resetE2eData } from './reset';
import { ensureMockChatModel } from './seed';

/**
 * v6.20 会议记忆产品链路（WBFM_MOCK_AI=1，零外网）。
 * 只证明真实 API/数据库/检索/UI 闭环与授权负例；mock 候选不代表真实模型抽取质量。
 */
const TOKEN = 'E2E_MEETING_MEMORY_TOKEN_731';

async function readData<T>(response: APIResponse): Promise<T> {
  expect(response.ok(), `${response.url()} -> ${response.status()}`).toBeTruthy();
  const body = await response.json() as { data: T; error?: { message: string } };
  expect(body.error).toBeUndefined();
  return body.data;
}

async function api<T>(request: APIRequestContext, method: string, path: string, body?: unknown): Promise<T> {
  return readData<T>(await request.fetch(`/api${path}`, {
    method, data: body === undefined ? undefined : body as object,
  }));
}

async function chat(request: APIRequestContext, assistantId: string, prompt: string): Promise<string> {
  const conversation = await api<{ id: string }>(request, 'POST', '/conversations', {
    assistantId, title: 'v620-memory-probe',
  });
  const response = await request.post('/api/chat/stream', {
    data: { assistantId, conversationId: conversation.id, content: prompt },
  });
  expect(response.ok()).toBeTruthy();
  const text = await response.text();
  return text.split('\n\n')
    .filter((block) => /^event:\s*delta/m.test(block))
    .map((block) => {
      const line = block.split('\n').find((item) => item.startsWith('data: '));
      return line ? String((JSON.parse(line.slice(6)) as { content?: unknown }).content ?? '') : '';
    }).join('');
}

test.beforeAll(async ({ request }) => {
  await resetE2eData(request);
  await request.put('/api/settings', { data: { hasOnboarded: true } });
});

test('会议候选确认后 A/B 可回忆；撤回 B 后 B miss、A 保留；删除后 A 也 miss', async ({ request }) => {
  const model = await ensureMockChatModel(request);
  await request.put('/api/settings', {
    data: { defaultChatModelId: model.modelId, selfMemoryEnabled: false },
  });
  const createAssistant = (name: string) => api<{ id: string }>(request, 'POST', '/assistants', {
    name, memoryEnabled: true,
  });
  const a = await createAssistant('v620阿策');
  const b = await createAssistant('v620阿审');

  const meeting = await api<{ id: string }>(request, 'POST', '/meetings', {
    topic: 'v620 周五发布评审', memberIds: [a.id, b.id], mode: 'manual', modelId: null,
  });
  await api(request, 'POST', `/meetings/${meeting.id}/turns`, {
    content: `@v620阿策 请确认${TOKEN}`, clientRequestId: 'v620-turn-0001',
  });
  await expect.poll(async () => {
    const detail = await api<{ messages: Array<{ speakerKind: string }> }>(
      request, 'GET', `/meetings/${meeting.id}`,
    );
    return detail.messages.filter((message) => message.speakerKind === 'assistant').length;
  }, { timeout: 30_000 }).toBe(1);
  await api(request, 'POST', `/meetings/${meeting.id}/finish`);

  const generated = await api<{
    batch: { status: string; error: string | null } | null;
    candidates: Array<{ id: string; editVersion: number; selected: boolean; status: string }>;
  }>(request, 'POST', `/meetings/${meeting.id}/memory-candidates`, { force: false });
  expect(generated.batch).toMatchObject({ status: 'ready', error: null });
  const candidate = generated.candidates.find((item) => item.selected);
  expect(candidate).toBeTruthy();

  const confirmation = await api<{ failures: unknown[]; items: Array<{ memoryId: string }> }>(
    request, 'POST', `/meetings/${meeting.id}/memory-confirm`, {
      requestId: 'v620-confirm-0001',
      candidates: [{ candidateId: candidate!.id, editVersion: candidate!.editVersion }],
    },
  );
  expect(confirmation.failures).toEqual([]);
  const memoryId = confirmation.items[0]!.memoryId;
  const probe = '[eval-task] 发布决定 require=' + TOKEN + ' miss=没有该决定';
  expect(await chat(request, a.id, probe)).toContain('memory=hit');
  expect(await chat(request, b.id, probe)).toContain('memory=hit');

  await api(request, 'PUT', `/memories/${memoryId}/meeting-grants`, { assistantIds: [a.id] });
  expect(await chat(request, b.id, probe)).toContain('memory=miss');
  expect(await chat(request, a.id, probe)).toContain('memory=hit');

  await api(request, 'DELETE', `/memories/${memoryId}`);
  expect(await chat(request, a.id, probe)).toContain('memory=miss');
});
