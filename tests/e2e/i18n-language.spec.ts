import { expect, test } from '@playwright/test';
import { chooseOption, revealSettingsSection, waitForHydrated } from './utils';

import { resetE2eData } from './reset';

// 文件级隔离：任何 spec 单独/乱序运行都从「刚安装」状态开始（见 reset.ts）
test.beforeAll(async ({ request }) => {
  await resetE2eData(request);
});

test.describe('i18n 语言切换（v1.2 M4）', () => {
  // 前序 spec 异常可能留下 en-US（如本用例中途失败），入口先复位为中文保证可重入
  test.beforeAll(async ({ request }) => {
    await request.put('/api/settings', { data: { language: 'zh-CN' } });
  });

  test('设置页切英文即时生效，导航/命令面板英文化，刷新后保持', async ({ page }) => {
    await page.goto('/settings');
    await waitForHydrated(page);
    await revealSettingsSection(page, 'base');
    await expect(page.getByRole('button', { name: '新增供应商' })).toBeVisible();

    // 中文默认：导航与跳过链接为中文
    await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible();

    // 切换 English（v2.3 Radix SimpleSelect：点触发器 → 按可访问名选选项）
    await chooseOption(page, page.locator('#language-preference'), 'English');

    // 即时生效，无需刷新（FAQ 锚点 chip 文案可能含 Chat 等词，导航断言用 exact）
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Chat', exact: true })).toBeVisible();
    // 知识库入口收在工作台展开菜单里
    await page.getByRole('button', { name: 'Expand workbench entries' }).click();
    await expect(page.getByRole('link', { name: 'Knowledge', exact: true })).toBeVisible();
    await expect(page.locator('header').getByRole('button', { name: 'Add provider' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');

    // 命令面板随语言
    await page.keyboard.press('Control+k');
    const dialog = page.getByRole('dialog', { name: 'Command palette' });
    await expect(dialog).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Search and run a command' })).toBeVisible();
    await expect(page.getByRole('listbox', { name: 'Commands' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    // 刷新前确认语言设置已落盘（select 触发的是防抖 PUT，冷编译下 reload 抢跑会读到旧值）
    await expect
      .poll(
        async () => {
          const res = await page.request.get('/api/settings');
          const body = (await res.json()) as { data: { language: string } };
          return body.data.language;
        },
        { timeout: 10_000 },
      )
      .toBe('en-US');

    // 刷新后语言保持（localStorage 缓存 + 服务端设置水合）
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');
    await expect(page.getByRole('link', { name: 'Chat', exact: true })).toBeVisible();
    // reload 会重置滚动位置/可见区门控：重新把 base 分组滚入并确认挂载，否则语言下拉不挂载
    // （实测 flaky：首跑 120s 找不到 #language-preference、重试通过）
    await revealSettingsSection(page, 'base');

    // UX-03：英文态陪伴主路径（私聊顶栏）——标题/导演台/回到工作台无硬编码中文
    await page.goto('/chat?pet=1');
    await waitForHydrated(page);
    const petHeader = page.getByTestId('chat-pet-header');
    await expect(petHeader).toBeVisible();
    await expect(petHeader.getByText('Chat with her')).toBeVisible();
    await expect(petHeader.getByText('Private chat · just the two of you')).toBeVisible();
    await expect(petHeader.getByRole('button', { name: 'Director' })).toBeVisible();
    await expect(petHeader.getByRole('button', { name: 'Back to workbench' })).toBeVisible();
    expect(await petHeader.innerText()).not.toMatch(/[\u4e00-\u9fff]/);

    await page.goto('/settings');
    await waitForHydrated(page);
    await revealSettingsSection(page, 'base');

    // 切回中文
    await chooseOption(page, page.locator('#language-preference'), '简体中文');
    await expect(page.getByRole('link', { name: '对话', exact: true })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
  });
});
