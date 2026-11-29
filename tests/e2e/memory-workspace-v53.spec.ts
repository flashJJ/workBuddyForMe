import { expect, test, type APIRequestContext } from '@playwright/test';
import { chooseOption, waitForHydrated } from './utils';
import { resetE2eData } from './reset';
import { ensureMockChatModel } from './seed';

/**
 * v5.3 M6：记忆工作区定向 E2E。
 * 服务以 WBFM_MOCK_AI=1 运行，串联：建页 → 改页 → 历史/搜索 → 摘要/导出 →
 * 版本撤销 → dreaming → 恶意路径拒绝 → 设置页面板可见。
 */

const ASSISTANT_NAME = '记事助手';
const PAGE_PATH = '/memory/topics/e2e-deploy.md';

interface Envelope<T> {
  data: T;
}

let assistantId = '';

async function readData<T>(response: Awaited<ReturnType<APIRequestContext['get']>>): Promise<T> {
  expect(response.ok(), `${response.url()} -> ${response.status()}`).toBeTruthy();
  return ((await response.json()) as Envelope<T>).data;
}

function withAssistant(path: string): string {
  return `${path}?assistantId=${encodeURIComponent(assistantId)}`;
}

test.beforeAll(async ({ request }) => {
  await resetE2eData(request);
});

test.describe.serial('v5.3 记忆工作区', () => {
  // 设置页在 dev 下冷启动要编译全部面板 chunk，首屏请求可能排队较久
  test.describe.configure({ timeout: 240_000 });
  test('建页→改页→历史→搜索→摘要→导出', async ({ request }) => {
    const model = await ensureMockChatModel(request);
    const created = await request.post('/api/assistants', {
      data: { name: ASSISTANT_NAME, modelId: model.modelId, memoryEnabled: true },
    });
    expect(created.ok(), `创建助手失败：${created.status()}`).toBeTruthy();
    assistantId = ((await created.json()) as Envelope<{ id: string }>).data.id;
    // 设置页默认选中第一个助手：把新建助手排到首位，面板首屏即加载目标工作区
    const assistants = await readData<Array<{ id: string }>>(
      await request.get('/api/assistants'),
    );
    const order = [assistantId, ...assistants.map((item) => item.id).filter((id) => id !== assistantId)];
    const reordered = await request.post('/api/assistants/reorder', {
      data: { orderedIds: order },
    });
    expect(reordered.ok()).toBeTruthy();

    const tree = await readData<Array<{ path: string }>>(
      await request.get(withAssistant('/api/memories/workspace/tree')),
    );
    expect(tree.map((item) => item.path)).toContain('/memory/global.md');

    const first = await readData<{ version: number; content: string }>(
      await request.put(withAssistant('/api/memories/workspace/page'), {
        data: { path: PAGE_PATH, content: '# E2E 部署\n先跑迁移' },
      }),
    );
    expect(first.version).toBe(1);

    const second = await readData<{ version: number; content: string }>(
      await request.put(withAssistant('/api/memories/workspace/page'), {
        data: {
          path: PAGE_PATH,
          content: '# E2E 部署\n先跑迁移再备份',
          expectedVersion: 1,
        },
      }),
    );
    expect(second.version).toBe(2);

    const history = await readData<Array<{ version: number }>>(
      await request.get(
        `${withAssistant('/api/memories/workspace/history')}&path=${encodeURIComponent(PAGE_PATH)}`,
      ),
    );
    expect(history.map((item) => item.version)).toEqual([2, 1]);

    const hits = await readData<Array<{ path: string }>>(
      await request.get(`${withAssistant('/api/memories/workspace/search')}&q=${encodeURIComponent('备份')}`),
    );
    expect(hits.map((item) => item.path)).toContain(PAGE_PATH);

    const digest = await readData<{ counts: Record<string, number>; pendingReviews: unknown[] }>(
      await request.get(withAssistant('/api/memories/workspace/digest')),
    );
    expect(digest.counts.workspace_create ?? 0).toBeGreaterThan(0);
    expect(digest.counts.workspace_update ?? 0).toBeGreaterThan(0);
    expect(Array.isArray(digest.pendingReviews)).toBe(true);

    const exported = await request.get(withAssistant('/api/memories/workspace/export'));
    expect(exported.ok()).toBeTruthy();
    expect(exported.headers()['content-type']).toContain('application/zip');
    expect(Number(exported.headers()['x-workspace-file-count'])).toBeGreaterThanOrEqual(3);
  });

  test('一键撤销 update 回到上一版本', async ({ request }) => {
    const events = await readData<Array<{ id: string; action: string; path: string | null }>>(
      await request.get(`${withAssistant('/api/memories/workspace/events')}&limit=50`),
    );
    const update = events.find(
      (event) => event.action === 'workspace_update' && event.path === PAGE_PATH,
    );
    expect(update).toBeTruthy();

    const undone = await readData<{ ok: boolean }>(
      await request.post(withAssistant('/api/memories/workspace/undo'), {
        data: { eventId: update!.id },
      }),
    );
    expect(undone.ok).toBe(true);

    const page = await readData<{ content: string; version: number }>(
      await request.get(
        `${withAssistant('/api/memories/workspace/page')}&path=${encodeURIComponent(PAGE_PATH)}`,
      ),
    );
    expect(page.content).toBe('# E2E 部署\n先跑迁移');
    expect(page.version).toBe(3);
  });

  test('手动 dreaming 返回摘要且不改动页面', async ({ request }) => {
    const before = await readData<{ content: string }>(
      await request.get(
        `${withAssistant('/api/memories/workspace/page')}&path=${encodeURIComponent(PAGE_PATH)}`,
      ),
    );
    const summary = await readData<{
      at: string;
      actions: number;
      tokens: number;
      pendingReviews: number;
    }>(await request.post('/api/memories/dream', { data: {} }));
    expect(typeof summary.at).toBe('string');
    expect(summary.actions).toBeGreaterThanOrEqual(0);
    expect(summary.pendingReviews).toBeGreaterThanOrEqual(0);

    const after = await readData<{ content: string }>(
      await request.get(
        `${withAssistant('/api/memories/workspace/page')}&path=${encodeURIComponent(PAGE_PATH)}`,
      ),
    );
    expect(after.content).toBe(before.content);
  });

  test('恶意路径与跨助手读取被拒绝', async ({ request }) => {
    const badPath = await request.put(withAssistant('/api/memories/workspace/page'), {
      data: { path: '/memory/topics/../../escape.md', content: 'evil' },
    });
    expect(badPath.status()).toBe(422);
    const body = (await badPath.json()) as { error?: { code?: string } };
    expect(body.error?.code).toBeTruthy();

    const cross = await request.get(
      `/api/memories/workspace/page?assistantId=other-assistant&path=${encodeURIComponent(PAGE_PATH)}`,
    );
    expect(cross.status()).toBe(404);

    const tree = await readData<Array<{ path: string }>>(
      await request.get(withAssistant('/api/memories/workspace/tree')),
    );
    expect(tree.map((item) => item.path)).not.toContain('/memory/topics/../../escape.md');

    // 内置助手首次访问也会播种模板，不应被其他助手的数据污染
    const builtinTree = await readData<Array<{ path: string }>>(
      await request.get('/api/memories/workspace/tree?assistantId=builtin-general'),
    );
    expect(builtinTree.map((item) => item.path)).not.toContain(PAGE_PATH);
  });

  test('设置页可见记忆工作区面板与已建页面', async ({ page }) => {
    await page.goto('/settings#panel-memory-workspace');
    await waitForHydrated(page);
    const panel = page.getByTestId('workspace-panel');
    await expect(panel).toBeVisible();
    // 「选择助手」在设置里不止一处（记忆工作区 + 打扰率统计），先限定到本面板
    await chooseOption(page, panel.getByLabel('选择助手'), ASSISTANT_NAME);
    await expect(page.getByTestId('workspace-tree')).toContainText('E2E 部署', {
      timeout: 120_000,
    });
  });
});
