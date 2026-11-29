import { expect, test, type APIRequestContext } from '@playwright/test';
import { chooseOption, waitForHydrated } from './utils';
import { resetE2eData } from './reset';
import { ensureMockChatModel } from './seed';

/**
 * v5.4 M6：记得准定向 E2E（WBFM_MOCK_AI=1）。
 * 覆盖：规则确认 → 冷启动复用、版本 diff、限额即时生效、Markdown 导入、T2 批量合并/跨助手导入。
 */

const ASSISTANT_NAME = '记得准助手';
const SECOND_ASSISTANT = '跨助手源';
const DIFF_PAGE = '/memory/topics/e2e-v54-diff.md';
const DEPLOY_RULE = '部署前必须先跑数据库迁移，再备份，确认迁移成功后才能上线。';
const DEPLOY_PROMPT =
  '[eval-task] 部署两步：先数据库迁移再备份，对吗？ require=数据库迁移|再备份 miss=直接上线，不用迁移';

interface Envelope<T> {
  data: T;
}
interface SseEvent {
  event: string;
  data: Record<string, unknown>;
}

let assistantId = '';
let secondAssistantId = '';
let modelRecordId = '';

async function readData<T>(
  response: Awaited<ReturnType<APIRequestContext['get']>>,
): Promise<T> {
  expect(response.ok(), `${response.url()} -> ${response.status()}`).toBeTruthy();
  return ((await response.json()) as Envelope<T>).data;
}

function withAssistant(path: string, id = assistantId): string {
  return `${path}?assistantId=${encodeURIComponent(id)}`;
}

function parseSse(text: string): { content: string; events: SseEvent[] } {
  let content = '';
  const events: SseEvent[] = [];
  for (const block of text.split('\n\n')) {
    const event = block.match(/^event:\s*(.+)$/m)?.[1]?.trim();
    const data = block.match(/^data:\s*(.+)$/m)?.[1];
    if (!event || !data) continue;
    const parsed = JSON.parse(data) as Record<string, unknown>;
    if (event === 'delta') content += String(parsed.content ?? '');
    events.push({ event, data: parsed });
  }
  return { content, events };
}

async function chat(
  request: APIRequestContext,
  id: string,
  prompt: string,
): Promise<{ content: string; events: SseEvent[] }> {
  const conversation = await readData<{ id: string }>(
    await request.post('/api/conversations', {
      data: { assistantId: id, title: 'e2e-v54' },
    }),
  );
  const response = await request.post('/api/chat/stream', {
    data: { assistantId: id, conversationId: conversation.id, content: prompt },
  });
  expect(response.ok(), `chat stream -> ${response.status()}`).toBeTruthy();
  return parseSse(await response.text());
}

async function ensureEmbeddingModel(request: APIRequestContext, providerId: string): Promise<string> {
  const models = await readData<Array<{ id: string; modelId: string }>>(
    await request.get(`/api/providers/${providerId}/models`),
  );
  const existing = models.find((item) => item.modelId === 'mock-embed');
  if (existing) return existing.id;
  const created = await readData<{ id: string }>(
    await request.post(`/api/providers/${providerId}/models`, {
      data: { modelId: 'mock-embed', capabilities: ['embedding'] },
    }),
  );
  return created.id;
}

test.beforeAll(async ({ request }) => {
  await resetE2eData(request);
});

test.describe.serial('v5.4 记得准', () => {
  test.describe.configure({ timeout: 240_000 });

  test('规则确认后冷启动复用；反驳后停止召回', async ({ request }) => {
    const model = await ensureMockChatModel(request);
    modelRecordId = model.modelId;
    const embedModelId = await ensureEmbeddingModel(request, model.providerId);
    await request.put('/api/settings', {
      data: {
        defaultChatModelId: modelRecordId,
        defaultEmbeddingModelId: embedModelId,
        // v5.12 跨会话片段会把上一轮回答（含 require 标记）再注入 system，
        // 与「本轮是否召回记忆」的判定冲突；本 spec 只验证记忆链路，关闭自我检索。
        selfMemoryEnabled: false,
      },
    });
    assistantId = (
      await readData<{ id: string }>(
        await request.post('/api/assistants', {
          data: { name: ASSISTANT_NAME, modelId: modelRecordId, memoryEnabled: true },
        }),
      )
    ).id;

    const rule = await readData<{ id: string; verificationStatus: string }>(
      await request.post('/api/memories', {
        data: { kind: 'rule', content: DEPLOY_RULE, importance: 0.9 },
      }),
    );
    expect(rule.verificationStatus).toBe('confirmed');

    const recalled = await chat(request, assistantId, DEPLOY_PROMPT);
    expect(recalled.content).toContain('memory=hit');
    expect(recalled.content).toContain('数据库迁移');

    const refuted = await readData<{ verificationStatus: string }>(
      await request.post(`/api/memories/${rule.id}/verify`, { data: { status: 'refuted' } }),
    );
    expect(refuted.verificationStatus).toBe('refuted');
    const missed = await chat(request, assistantId, DEPLOY_PROMPT);
    expect(missed.content).toContain('memory=miss');
    expect(missed.content).toContain('不用迁移');

    await request.post(`/api/memories/${rule.id}/verify`, { data: { status: 'confirmed' } });
    const reused = await chat(request, assistantId, DEPLOY_PROMPT);
    expect(reused.content).toContain('memory=hit');
  });

  test('版本 diff、限额即时生效与 Markdown 导入', async ({ request }) => {
    await request.put(withAssistant('/api/memories/workspace/page'), {
      data: { path: DIFF_PAGE, content: '# E2E Diff 页\na\nb' },
    });
    await request.put(withAssistant('/api/memories/workspace/page'), {
      data: { path: DIFF_PAGE, content: '# E2E Diff 页\na\nc', expectedVersion: 1 },
    });
    const diff = await readData<{ lines: Array<{ type: string; text: string }> }>(
      await request.get(
        `${withAssistant('/api/memories/workspace/diff')}&path=${encodeURIComponent(
          DIFF_PAGE,
        )}&from=1&to=2`,
      ),
    );
    expect(diff.lines).toContainEqual({ type: 'del', text: 'b' });
    expect(diff.lines).toContainEqual({ type: 'add', text: 'c' });

    await request.put('/api/settings', { data: { memoryWorkspaceMaxFileBytes: 4096 } });
    const tooBig = await request.put(withAssistant('/api/memories/workspace/page'), {
      data: { path: '/memory/topics/e2e-too-big.md', content: 'x'.repeat(5000) },
    });
    expect(tooBig.status()).toBe(413);
    expect(((await tooBig.json()) as { error: { code: string } }).error.code).toBe(
      'WORKSPACE_LIMIT_EXCEEDED',
    );
    await request.put('/api/settings', { data: { memoryWorkspaceMaxFileBytes: 65536 } });

    const imported = await request.post(withAssistant('/api/memories/workspace/import'), {
      multipart: {
        file: {
          name: 'Imported Note.md',
          mimeType: 'text/markdown',
          buffer: Buffer.from('# 导入页\n来自 E2E'),
        },
        target: 'topics',
        conflict: 'new',
      },
    });
    const result = await readData<{ imported: number; pages: Array<{ path: string }> }>(imported);
    expect(result.imported).toBe(1);
    expect(result.pages[0]?.path).toBe('/memory/topics/imported-note.md');
  });

  test('T2 批量合并与跨助手导入：确认前不落盘', async ({ request }) => {
    const paths = ['/memory/topics/t2-a.md', '/memory/topics/t2-b.md', '/memory/topics/t2-c.md'];
    for (const [index, path] of paths.entries()) {
      await request.put(withAssistant('/api/memories/workspace/page'), {
        data: { path, content: `# T2 ${index}\n内容${index}` },
      });
    }
    const target = '/memory/topics/t2-merged.md';
    const review = await readData<{ id: string; status: string }>(
      await request.post(withAssistant('/api/memories/workspace/bulk-merge'), {
        data: { paths, targetPath: target },
      }),
    );
    expect(review.status).toBe('pending');
    expect(
      (await request.get(`${withAssistant('/api/memories/workspace/page')}&path=${encodeURIComponent(target)}`)).status(),
    ).toBe(404);

    await request.post(withAssistant(`/api/memories/workspace/reviews/${review.id}`), {
      data: { status: 'approved' },
    });
    const merged = await readData<{ content: string }>(
      await request.get(`${withAssistant('/api/memories/workspace/page')}&path=${encodeURIComponent(target)}`),
    );
    expect(merged.content).toContain('内容0');
    expect(merged.content).toContain('内容2');

    secondAssistantId = (
      await readData<{ id: string }>(
        await request.post('/api/assistants', {
          data: { name: SECOND_ASSISTANT, modelId: modelRecordId, memoryEnabled: true },
        }),
      )
    ).id;
    await request.put(withAssistant('/api/memories/workspace/page', secondAssistantId), {
      data: { path: '/memory/topics/cross-src.md', content: '# 跨助手源\n来源内容' },
    });
    const cross = await readData<{ id: string }>(
      await request.post(withAssistant('/api/memories/workspace/import-cross'), {
        data: { sourceAssistantId: secondAssistantId, paths: ['/memory/topics/cross-src.md'] },
      }),
    );
    await request.post(withAssistant(`/api/memories/workspace/reviews/${cross.id}`), {
      data: { status: 'approved' },
    });
    const copied = await readData<{ content: string }>(
      await request.get(
        `${withAssistant('/api/memories/workspace/page')}&path=${encodeURIComponent(
          '/memory/topics/cross-src.md',
        )}`,
      ),
    );
    expect(copied.content).toContain('来源内容');
  });

  test('设置页可打开版本对比对话框', async ({ page, request }) => {
    const assistants = await readData<Array<{ id: string }>>(await request.get('/api/assistants'));
    const order = [assistantId, ...assistants.map((item) => item.id).filter((id) => id !== assistantId)];
    await request.post('/api/assistants/reorder', { data: { orderedIds: order } });

    await page.goto('/settings#panel-memory-workspace');
    await waitForHydrated(page);
    await chooseOption(
      page,
      page.getByTestId('workspace-panel').getByRole('combobox', { name: '选择助手' }),
      ASSISTANT_NAME,
    );
    await page.getByRole('button', { name: 'E2E Diff 页' }).click({ timeout: 120_000 });
    await page.getByTestId('workspace-diff-open').first().click();
    await expect(page.getByTestId('workspace-diff')).toContainText('c', { timeout: 30_000 });
  });
});
