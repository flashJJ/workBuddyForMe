import { expect, test, type Page } from '@playwright/test';
import { pauseStageScript, waitForHydrated } from './utils';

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
    // 三席 VRM 首载在 CI 软件渲染下约 50s；dev 下退出还要按需编译 /chat，整体放宽
    test.setTimeout(300_000);
    // 预热 /chat：dev 首次客户端路由切换要编译页面 chunk 与首屏 API，冷启动会超过 30s
    await page.goto('/chat');
    await waitForHydrated(page);
    await openScriptStage(page, SAMPLE);

    await expect(page.getByTestId('stage-root')).toHaveAttribute('data-mode', 'script');
    const status = page.getByTestId('stage-script-status');
    await expect(status).toBeVisible();
    await expect(status).toContainText('今晚有戏');

    // 模型就绪后第一条台词立即触发
    await expect(status).toContainText(`第 1/${TOTAL} 句`, { timeout: 120_000 });
    await expect(page.getByTestId('stage-dialog')).toContainText(/\S/);
    // 暖光必须在深色背景上可见（screen），且全 VRM 舞台不创建多余 Live2D 全屏画布
    await expect(page.getByTestId('stage-script-lighting')).toHaveCSS('mix-blend-mode', 'screen');
    await expect(page.getByTestId('stage-live2d-layer').locator('canvas')).toHaveCount(0);

    // 暂停：进度不再推进，按钮切到「继续」
    const toggle = page.getByTestId('stage-script-toggle');
    await pauseStageScript(page);
    // CI 上从「第 1 句」走到点中暂停可能已过十几秒，这里不绑定具体第几句，
    // 只断言「暂停后文本不再变化」（第 1 句已在上方断言过）
    const frozen = await status.textContent();
    await page.waitForTimeout(1_500);
    expect(await status.textContent()).toBe(frozen);
    await toggle.click();
    await expect(toggle).toHaveText('暂停');

    // 继续后进度至少推进一句（不绑定第几句，避免卡顿错过某句的展示窗口）
    const indexOf = (text: string | null): number => Number(/第 (\d+)\/\d+ 句/.exec(text ?? '')?.[1] ?? 0);
    const frozenIndex = indexOf(frozen);
    expect(frozenIndex).toBeGreaterThan(0);
    await expect
      .poll(async () => indexOf(await status.textContent()), { timeout: 60_000 })
      .toBeGreaterThan(frozenIndex);

    // 重播：进度回到第一句。逐句渲染会让工具栏重挂载，CI 下点击偶发被吞，
    // 用 toPass 重试「点击 + 进度回到第一句」，避免一次丢点击就整条用例失败
    await pauseStageScript(page);
    await expect(async () => {
      await page.getByTestId('stage-script-replay').click();
      await expect
        .poll(async () => indexOf(await status.textContent()), { timeout: 5_000 })
        .toBe(1);
    }).toPass({ timeout: 60_000 });

    // 退出前先暂停，避免逐句渲染导致按钮重挂载时吞掉点击
    await pauseStageScript(page);
    await page.getByRole('button', { name: '退出剧场' }).click();
    // dev 下首屏 API 仍可能排队，给足路由提交时间（CI 产线构建通常 <2s）
    await expect(page).toHaveURL(/\/chat$/, { timeout: 120_000 });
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
    await page.getByRole('button', { name: '退出剧场' }).click();
    await expect(page).toHaveURL(/\/chat$/, { timeout: 120_000 });
  });
});
