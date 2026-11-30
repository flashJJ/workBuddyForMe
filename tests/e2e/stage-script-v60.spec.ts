import { expect, test, type Page } from '@playwright/test';
import { waitForHydrated } from './utils';

import { resetE2eData } from './reset';

// 文件级隔离：从「刚安装」状态开始（见 reset.ts）
test.beforeAll(async ({ request }) => {
  await resetE2eData(request);
  await request.put('/api/settings', { data: { hasOnboarded: true } });
  // 退出剧场走客户端路由：dev 下首次访问 /chat 需按需编译，提前预热避免 RSC 请求超时
  await request.get('/chat');
});

/**
 * v6.0 M5 舞台脚本模式 e2e：
 * - 深链 `?stage=script&scene=show.dialogue.sample` 开演：状态卡/台词；
 * - 暂停/继续、重播、退出剧场；
 * - 工具栏「今晚有戏」入口无模型回落内置样例；
 * - 未知剧本显示空场提示并可退出。
 */

const SAMPLE = 'show.dialogue.sample';
/** 90s 样例：8 条台词（12s 一句） */
const TOTAL = 8;

async function openScriptStage(page: Page, scene: string): Promise<void> {
  await page.goto(`/stage?stage=script&scene=${encodeURIComponent(scene)}`);
  await waitForHydrated(page);
  await expect(page.getByTestId('stage-root')).toBeVisible();
}

test.describe.serial('v6.0 M5 舞台脚本模式', () => {
  test('样例开演：状态卡/台词、暂停继续、重播、退出', async ({ page }) => {
    // 三席 VRM 首载在 CI 软件渲染下约 50s，整条生命周期合并为一条用例
    test.setTimeout(240_000);
    await openScriptStage(page, SAMPLE);

    await expect(page.getByTestId('stage-root')).toHaveAttribute('data-mode', 'script');
    const status = page.getByTestId('stage-script-status');
    await expect(status).toBeVisible();
    await expect(status).toContainText('今晚有戏');

    // 模型就绪后第一条台词立即触发
    await expect(status).toContainText(`第 1/${TOTAL} 句`, { timeout: 120_000 });
    await expect(page.getByTestId('stage-dialog')).toContainText(/\S/);

    // 暂停：进度不再推进，按钮切到「继续」
    const toggle = page.getByTestId('stage-script-toggle');
    await toggle.click();
    await expect(toggle).toHaveText('继续');
    await page.waitForTimeout(1_500);
    await expect(status).toContainText(`第 1/${TOTAL} 句`);
    await toggle.click();
    await expect(toggle).toHaveText('暂停');

    // 继续后等到第二句，再重播验证进度回到第一句
    await expect(status).toContainText(`第 2/${TOTAL} 句`, { timeout: 30_000 });
    await page.getByTestId('stage-script-replay').click();
    await expect(status).toContainText(`第 1/${TOTAL} 句`, { timeout: 15_000 });

    // 退出前先暂停，避免逐句渲染导致按钮重挂载时吞掉点击
    await toggle.click();
    await expect(toggle).toHaveText('继续');
    // dev 下 RSC 首次编译可能超时，重试点击直到路由生效
    await expect(async () => {
      await page.getByRole('button', { name: '退出剧场' }).click();
      await expect(page).toHaveURL(/\/chat$/, { timeout: 5_000 });
    }).toPass({ timeout: 30_000 });
  });

  test('工具栏入口：无模型回落内置样例', async ({ page }) => {
    test.setTimeout(240_000);
    await page.goto('/stage');
    await waitForHydrated(page);

    await page.getByTestId('stage-tonight').click();
    await expect(page).toHaveURL(new RegExp(`/stage\\?stage=script&scene=${SAMPLE}`));
    await expect(page.getByTestId('stage-script-status')).toContainText('今晚有戏');
  });

  test('未知剧本：空场提示与退出', async ({ page }) => {
    await openScriptStage(page, 'missing.e2e');
    // 首次请求该 API 时 dev server 需按需编译，给足冷启动时间
    await expect(page.getByText('剧本不存在或已被删除')).toBeVisible({ timeout: 60_000 });
    await expect(async () => {
      await page.getByRole('button', { name: '退出剧场' }).click();
      await expect(page).toHaveURL(/\/chat$/, { timeout: 5_000 });
    }).toPass({ timeout: 30_000 });
  });
});
