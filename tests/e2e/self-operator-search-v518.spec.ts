import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { waitForHydrated } from './utils';

import { resetE2eData } from './reset';

/**
 * v5.18–v5.20 集成回归：自我面板的「她想起的片段」→「回到这段话」。
 *
 * 覆盖跨层契约：设置面板卡片 → 只读检索 API → 消息级深链 → 聊天页高亮。
 * 数据由真实发送一条消息产生，不使用接口直插消息，确保触发器与 FTS 同步也被走到。
 */

const PROVIDER_NAME = 'v518-search-e2e-mock';
const MESSAGE = '上次那个登录报错是怎么修的？';

async function seedModel(request: APIRequestContext): Promise<string> {
  const providers = (await request.get('/api/providers').then((r) => r.json())).data as Array<{
    id: string;
    name: string;
  }>;
  let provider = providers.find((item) => item.name === PROVIDER_NAME);
  if (!provider) {
    const res = await request.post('/api/providers', {
      data: {
        name: PROVIDER_NAME,
        protocol: 'openai-compatible',
        baseUrl: 'http://mock.local/v1',
        apiKey: 'sk-mock-v518',
      },
    });
    expect(res.ok()).toBeTruthy();
    provider = ((await res.json()) as { data: { id: string; name: string } }).data;
  }
  const models = (await (
    await request.get(`/api/providers/${provider.id}/models`)
  ).json()).data as Array<{ id: string; modelId: string }>;
  const existing = models.find((model) => model.modelId === 'mock-chat');
  if (existing) return existing.id;
  const res = await request.post(`/api/providers/${provider.id}/models`, {
    data: { modelId: 'mock-chat', capabilities: ['chat'] },
  });
  expect(res.ok()).toBeTruthy();
  return ((await res.json()) as { data: { id: string } }).data.id;
}

async function skipOnboardingIfShown(page: Page): Promise<void> {
  const wizard = page.getByRole('dialog', { name: '首次使用向导' });
  try {
    await wizard.waitFor({ state: 'visible', timeout: 10_000 });
  } catch {
    return;
  }
  await page.getByRole('button', { name: '跳过' }).click();
  await expect(wizard).toBeHidden();
}

test.beforeAll(async ({ request }) => {
  await resetE2eData(request);
  const modelId = await seedModel(request);
  await request.put('/api/settings', {
    data: { hasOnboarded: true, defaultChatModelId: modelId, selfMemoryEnabled: true },
  });
  // 预热 Next dev 的页面/API 编译，避免首个请求把测试等待时间吃满
  await request.get('/api/self');
  await request.post('/api/self/operator/search', { data: { query: '预热' } });
});

test.describe.serial('她想起的片段：从预览回到命中的那段话', () => {
  test.setTimeout(240_000);
  let deepLinkUrl = '';

  test('发送消息后可在设置中检索并跳回高亮', async ({ page }) => {
    await page.goto('/chat');
    await waitForHydrated(page);
    await skipOnboardingIfShown(page);

    const composer = page.getByLabel('消息输入框');
    await composer.fill(MESSAGE);
    await composer.press('Enter');
    // 等 mock 回复落定，确保本轮消息已持久化并进入 FTS
    await expect(page.getByText(/mock 模型/).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: '发送消息' })).toBeVisible();

    await page.goto('/settings');
    await waitForHydrated(page);
    await skipOnboardingIfShown(page);
    await page.getByPlaceholder('搜索设置项，如「语音」「勿扰」「备份」').fill('自我');
    await expect(page.getByText('她想起的片段')).toBeVisible({ timeout: 60_000 });

    await page.getByPlaceholder('比如：部署失败、缓存问题').fill('登录报错怎么修');
    await page.getByRole('button', { name: '翻一翻' }).click();
    const open = page.getByRole('button', { name: '回到这段话' });
    await expect(open).toBeVisible({ timeout: 60_000 });

    await open.click();
    await expect(page).toHaveURL(/\/chat\?conversation=[^&]+&message=/);
    deepLinkUrl = page.url();
    const highlighted = page.locator('[data-highlighted="true"]');
    await expect(highlighted).toBeVisible({ timeout: 60_000 });
    await expect(highlighted).toContainText(MESSAGE);
  });

  test('v6.0：未配置对话模型时，深链仍可只读回看历史消息', async ({ page, request }) => {
    // 删掉全部供应商：模型列表为空 → hasChatModel=false，但消息仍在
    const providers = (await request.get('/api/providers').then((r) => r.json())).data as Array<{
      id: string;
    }>;
    for (const provider of providers) {
      const res = await request.delete(`/api/providers/${provider.id}`);
      expect(res.ok()).toBeTruthy();
    }

    await page.goto(deepLinkUrl);
    await waitForHydrated(page);
    await skipOnboardingIfShown(page);

    // 消息区照常渲染并保留高亮，输入区降级为配置条
    const highlighted = page.locator('[data-highlighted="true"]');
    await expect(highlighted).toBeVisible({ timeout: 60_000 });
    await expect(highlighted).toContainText(MESSAGE);
    await expect(page.getByTestId('chat-setup-banner')).toBeVisible();
    await expect(page.getByLabel('消息输入框')).toHaveCount(0);
  });
});
