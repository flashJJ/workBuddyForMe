import { expect, test, type APIRequestContext } from '@playwright/test';
import { ensureMockChatModel } from './seed';
import { resetE2eData } from './reset';

/**
 * v5.5 M6：信得过定向 E2E（WBFM_MOCK_AI=1）。
 * 覆盖：对话级待确认（T2 不进卡片）、变更追溯聚合、T2 约束确认、subjectKey 版本链。
 */

interface Envelope<T> {
  data: T;
}

let assistantId = '';
let modelRecordId = '';

async function readData<T>(
  response: Awaited<ReturnType<APIRequestContext['get']>>,
): Promise<T> {
  expect(response.ok(), `${response.url()} -> ${response.status()}`).toBeTruthy();
  return ((await response.json()) as Envelope<T>).data;
}

function withAssistant(path: string): string {
  return `${path}?assistantId=${encodeURIComponent(assistantId)}`;
}

test.beforeAll(async ({ request }) => {
  await resetE2eData(request);
});

test.describe.serial('v5.5 信得过', () => {
  test.describe.configure({ timeout: 180_000 });

  test('准备助手与 mock 模型', async ({ request }) => {
    const model = await ensureMockChatModel(request);
    modelRecordId = model.modelId;
    await request.put('/api/settings', { data: { defaultChatModelId: modelRecordId } });
    assistantId = (
      await readData<{ id: string }>(
        await request.post('/api/assistants', {
          data: { name: '信得过助手', modelId: modelRecordId, memoryEnabled: true },
        }),
      )
    ).id;
    expect(assistantId).toBeTruthy();
  });

  test('对话级待确认只返回 T1，T2 不进卡片', async ({ request }) => {
    const conversation = await readData<{ id: string }>(
      await request.post('/api/conversations', {
        data: { assistantId, title: 'e2e-v55-pending' },
      }),
    );
    const pending = await readData<{ rules: unknown[]; reviews: unknown[] }>(
      await request.get(
        `/api/memories/pending?assistantId=${assistantId}&conversationId=${conversation.id}`,
      ),
    );
    expect(pending.rules).toEqual([]);
    expect(pending.reviews).toEqual([]);

    const review = await readData<{ id: string; action: string; status: string }>(
      await request.post(withAssistant('/api/memories/workspace/reviews'), {
        data: { kind: 'constraint', content: '用户对花生过敏', subjectKey: 'allergy:peanut-e2e' },
      }),
    );
    expect(review).toMatchObject({ action: 'constraint', status: 'pending' });

    const after = await readData<{ reviews: unknown[] }>(
      await request.get(
        `/api/memories/pending?assistantId=${assistantId}&conversationId=${conversation.id}`,
      ),
    );
    expect(after.reviews).toEqual([]);
  });

  test('变更追溯聚合记忆与工作区，并支持来源过滤', async ({ request }) => {
    await request.post('/api/memories', {
      data: { kind: 'fact', content: 'E2E-V55-CHANGE 记忆变更', importance: 0.6 },
    });
    const path = '/memory/topics/e2e-v55-changes.md';
    await request.put(withAssistant('/api/memories/workspace/page'), {
      data: { path, content: '# E2E 变更\n来自 v5.5' },
    });

    const changes = await readData<Array<{ source: string; summary: string; path?: string }>>(
      await request.get(withAssistant('/api/memories/changes')),
    );
    expect(
      changes.some((entry) => entry.source === 'memory' && entry.summary.includes('E2E-V55-CHANGE')),
    ).toBe(true);
    expect(
      changes.some((entry) => entry.source === 'workspace' && entry.path === path),
    ).toBe(true);

    const memoryOnly = await readData<Array<{ source: string }>>(
      await request.get(`${withAssistant('/api/memories/changes')}&source=memory`),
    );
    expect(memoryOnly.length).toBeGreaterThan(0);
    expect(memoryOnly.every((entry) => entry.source === 'memory')).toBe(true);
  });

  test('T2 约束确认后才写记忆，拒绝不落盘', async ({ request }) => {
    const approvedReview = await readData<{ id: string }>(
      await request.post(withAssistant('/api/memories/workspace/reviews'), {
        data: {
          kind: 'constraint',
          content: '用户对花生过敏',
          subjectKey: 'allergy:peanut-e2e',
        },
      }),
    );
    await request.post(withAssistant(`/api/memories/workspace/reviews/${approvedReview.id}`), {
      data: { status: 'approved' },
    });
    const constraints = await readData<Array<{ pinned: boolean; subjectKey: string | null }>>(
      await request.get('/api/memories?kind=constraint'),
    );
    const hit = constraints.find((memory) => memory.subjectKey === 'allergy:peanut-e2e');
    expect(hit?.pinned).toBe(true);

    const rejectedReview = await readData<{ id: string }>(
      await request.post(withAssistant('/api/memories/workspace/reviews'), {
        data: {
          kind: 'constraint',
          content: '用户不吃香菜',
          subjectKey: 'diet:avoid:coriander-e2e',
        },
      }),
    );
    await request.post(withAssistant(`/api/memories/workspace/reviews/${rejectedReview.id}`), {
      data: { status: 'rejected' },
    });
    const afterReject = await readData<Array<{ subjectKey: string | null }>>(
      await request.get('/api/memories?kind=constraint'),
    );
    expect(afterReject.some((memory) => memory.subjectKey === 'diet:avoid:coriander-e2e')).toBe(
      false,
    );
  });

  test('版本链按 subjectKey 返回全部版本，缺失记忆 404', async ({ request }) => {
    const first = await readData<{ id: string }>(
      await request.post('/api/memories', {
        data: {
          kind: 'preference',
          content: 'E2E 住在北京',
          importance: 0.5,
          subjectKey: 'residence:e2e-v55',
        },
      }),
    );
    const second = await readData<{ id: string }>(
      await request.post('/api/memories', {
        data: {
          kind: 'preference',
          content: 'E2E 住在上海',
          importance: 0.5,
          subjectKey: 'residence:e2e-v55',
        },
      }),
    );
    const chain = await readData<Array<{ id: string; content: string }>>(
      await request.get(`/api/memories/${second.id}/chain`),
    );
    expect(chain).toHaveLength(2);
    expect(chain.map((entry) => entry.id)).toContain(first.id);
    expect(chain.map((entry) => entry.content)).toContain('E2E 住在上海');

    const missing = await request.get('/api/memories/999999/chain');
    expect(missing.status()).toBe(404);
  });
});
