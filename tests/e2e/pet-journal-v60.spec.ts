import { expect, test, type APIRequestContext } from '@playwright/test';
import { waitForHydrated } from './utils';

import { resetE2eData } from './reset';

// 文件级隔离：从「刚安装」状态开始（见 reset.ts）
test.beforeAll(async ({ request }) => {
  await resetE2eData(request);
  await request.put('/api/settings', { data: { hasOnboarded: true } });
});

/**
 * v6.0 M5 剧场日记 e2e：
 * - 真实 GET /api/pet/script/journal 渲染列表；
 * - 重演跳 `/stage?stage=script&scene=`；
 * - 删除走真实 DELETE，条目消失且 API 为空。
 *
 * 种子由测试专用接口写入（仅 WBFM_MOCK_AI=1），生成器本身仍依赖真实模型。
 */

const SCENE_ID = 'gen.e2e.journal';
const TITLE = 'E2E 午后短剧';

async function seedJournal(request: APIRequestContext): Promise<void> {
  const response = await request.post('/api/testing/pet-journal', {
    data: { sceneId: SCENE_ID, title: TITLE, theme: '雨后的便利店' },
  });
  expect(response.ok(), `播种日记失败：${response.status()} ${await response.text()}`).toBeTruthy();
}

test.describe.serial('v6.0 M5 剧场日记', () => {
  test('列表 → 重演跳舞台', async ({ page, request }) => {
    test.setTimeout(180_000);
    await seedJournal(request);
    await page.goto('/journal');
    await waitForHydrated(page);

    // dev 下首次请求日记 API 需按需编译，给足冷启动时间
    await expect(page.getByText(TITLE, { exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('生成 1 段')).toBeVisible();
    await expect(page.getByText('还没播放过')).toBeVisible();

    await page.getByRole('button', { name: '重演' }).click();
    await expect(page).toHaveURL(new RegExp(`/stage\\?stage=script&scene=${SCENE_ID}$`));
    await expect(page.getByTestId('stage-root')).toHaveAttribute('data-mode', 'script');
    await expect(page.getByTestId('stage-script-status')).toContainText('今晚有戏');
  });

  test('删除：条目消失且 API 为空', async ({ page, request }) => {
    await page.goto('/journal');
    await waitForHydrated(page);
    // dev 下首次请求日记 API 需按需编译，给足冷启动时间
    await expect(page.getByText(TITLE, { exact: true })).toBeVisible({ timeout: 60_000 });

    await page.getByRole('button', { name: '删除' }).click();
    await expect(page.getByText('已删除这条回顾')).toBeVisible();
    await expect(page.getByText(TITLE, { exact: true })).toBeHidden();
    await expect(page.getByText('这一天还没有剧情')).toBeVisible();

    const body = (await (await request.get('/api/pet/script/journal')).json()) as {
      data: { items: unknown[] };
    };
    expect(body.data.items).toHaveLength(0);
  });
});
