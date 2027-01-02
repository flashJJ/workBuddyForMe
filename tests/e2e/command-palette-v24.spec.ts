import { expect, test } from '@playwright/test';
import { waitForHydrated } from './utils';

import { resetE2eData } from './reset';
import { ensureMockChatModel } from './seed';

// 文件级隔离：任何 spec 单独/乱序运行都从「刚安装」状态开始（见 reset.ts）
test.beforeAll(async ({ request }) => {
  await resetE2eData(request);
});

/**
 * v2.4 M5 / P1-3：命令面板覆盖高频动作。
 * 导航（任务/工作流）+ 新建（知识库/工作流/助手/角色卡）必须可用；
 * 新建命令走 ?new= 深链接，进入页面即打开创建表单。
 */
test.describe('v2.4 命令面板覆盖与新建深链接', () => {
  test.beforeAll(async ({ request }) => {
    await request.put('/api/settings', { data: { hasOnboarded: true } });
  });

  test('命令面板含任务/工作流导航与四类新建命令', async ({ page }) => {
    await page.goto('/chat');
    await waitForHydrated(page);
    await page.keyboard.press('Control+k');
    await expect(page.getByTestId('command-input')).toBeVisible();

    for (const id of [
      'nav:tasks',
      'nav:reports',
      'nav:audit',
      'nav:plans',
      'nav:capabilities',
      'nav:meetings',
      'nav:journal',
      'nav:flows',
      'kb:new',
      'flow:new',
      'assistant:new',
      'card:new',
    ]) {
      await expect(page.getByTestId(`command-item-${id}`)).toBeVisible();
    }
  });

  test('Ctrl+K 搜索「新建知识库」并回车，直达创建表单', async ({ page }) => {
    await page.goto('/chat');
    await waitForHydrated(page);
    await page.keyboard.press('Control+k');
    await page.getByTestId('command-input').fill('新建知识库');
    await expect(page.getByTestId('command-item-kb:new')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: '新建知识库' })).toBeVisible();
  });

  test('新建工作流深链接（/flows?new=1）直接打开创建表单', async ({ page }) => {
    await page.goto('/flows?new=1');
    await waitForHydrated(page);
    await expect(page.getByRole('heading', { name: '新建工作流' })).toBeVisible();
  });

  test('新建助手深链接（/assistants?new=1）直接打开创建表单', async ({ page }) => {
    await page.goto('/assistants?new=1');
    await waitForHydrated(page);
    await expect(page.getByRole('heading', { name: '新建助手' })).toBeVisible();
  });

  test('新建角色卡深链接（/settings?new=card）直接打开编辑器', async ({ page }) => {
    await page.goto('/settings?new=card#setting-data');
    await waitForHydrated(page);
    await expect(page.getByRole('heading', { name: '新建角色卡' })).toBeVisible();
  });

  test('命令面板「自定义快捷键」直达改键模式，面板自动关闭', async ({ page }) => {
    await page.goto('/chat');
    await waitForHydrated(page);
    await page.keyboard.press('Control+k');
    await expect(page.getByTestId('command-input')).toBeVisible();
    await page.getByTestId('command-input').fill('自定义快捷键');
    await expect(page.getByTestId('command-item-help:shortcuts-customize')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('shortcuts-overlay')).toBeVisible();
    // 直达改键模式：录制按钮直接可见；命令面板已关闭（不再以 z-70 压住 z-51 浮层）
    await expect(page.getByTestId('shortcuts-record-commandPalette')).toBeVisible();
    await expect(page.getByTestId('command-input')).toHaveCount(0);
  });

  test('命令面板「查看快捷键」打开浮层并关闭面板', async ({ page }) => {
    await page.goto('/chat');
    await waitForHydrated(page);
    await page.keyboard.press('Control+k');
    await page.getByTestId('command-input').fill('查看快捷键');
    await expect(page.getByTestId('command-item-help:shortcuts')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('shortcuts-overlay')).toBeVisible();
    await expect(page.getByTestId('shortcuts-record-commandPalette')).toHaveCount(0);
    await expect(page.getByTestId('command-input')).toHaveCount(0);
  });

  test('面板打开时按全局检索 / 快捷键浮层快捷键：先收起面板，浮层可见', async ({ page }) => {
    await page.goto('/chat');
    await waitForHydrated(page);
    await page.keyboard.press('Control+k');
    await expect(page.getByTestId('command-input')).toBeVisible();
    await page.keyboard.press('Control+Shift+F');
    await expect(page.getByTestId('global-search-dialog')).toBeVisible();
    await expect(page.getByTestId('command-input')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('global-search-dialog')).toBeHidden();

    await page.keyboard.press('Control+k');
    await expect(page.getByTestId('command-input')).toBeVisible();
    await page.keyboard.press('Control+/');
    await expect(page.getByTestId('shortcuts-overlay')).toBeVisible();
    await expect(page.getByTestId('command-input')).toHaveCount(0);
  });

  test('命令面板快速切换最近会话：标题可检索并直达深链，行尾显示实时快捷键', async ({
    page,
    request,
  }) => {
    const { modelId } = await ensureMockChatModel(request);
    const assistantRes = await request.post('/api/assistants', {
      data: { name: 'E2E 快速切换助手' },
    });
    expect(assistantRes.ok()).toBeTruthy();
    const assistantId = ((await assistantRes.json()) as { data: { id: string } }).data.id;
    expect(
      (await request.patch(`/api/assistants/${assistantId}`, { data: { modelId } })).ok(),
    ).toBeTruthy();
    const conversationRes = await request.post('/api/conversations', {
      data: { assistantId, title: '快速切换目标会话' },
    });
    expect(conversationRes.ok()).toBeTruthy();
    const conversationId = ((await conversationRes.json()) as { data: { id: string } }).data.id;

    try {
      await page.goto('/chat');
      await waitForHydrated(page);
      await page.keyboard.press('Control+k');
      await expect(page.getByTestId('command-shortcut-help:search')).toHaveText('Ctrl+Shift+F');
      await expect(page.getByTestId('command-shortcut-help:shortcuts')).toHaveText('Ctrl+/');
      await page.getByTestId('command-input').fill('快速切换目标会话');
      const item = page.getByTestId(`command-item-conv:open:${conversationId}`);
      await expect(item).toContainText('快速切换目标会话');
      await expect(item).toContainText('最近会话');
      await expect(item).toContainText('E2E 快速切换助手');
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(new RegExp(`/chat\\?conversation=${conversationId}`));
    } finally {
      await request.delete(`/api/conversations/${conversationId}`).catch(() => undefined);
      await request.delete(`/api/assistants/${assistantId}`).catch(() => undefined);
    }
  });

  test('命令面板固定与最近使用：固定置顶去重、刷新保留、清空最近不影响固定', async ({ page }) => {
    await page.goto('/settings');
    await waitForHydrated(page);
    await page.keyboard.press('Control+k');
    await expect(page.getByTestId('command-input')).toBeVisible();
    await page.getByTestId('command-input').fill('前往对话');
    await page.getByTestId('command-item-nav:chat').click();
    await expect(page).toHaveURL(/\/chat$/);
    await waitForHydrated(page);

    await page.keyboard.press('Control+k');
    await expect(page.getByTestId('command-recent')).toBeVisible();
    await expect(
      page.getByTestId('command-recent').getByTestId('command-item-nav:chat'),
    ).toBeVisible();
    await page.getByTestId('command-pin-nav:chat').click();
    await expect(page.getByTestId('command-pinned')).toBeVisible();
    await expect(
      page.getByTestId('command-pinned').getByTestId('command-item-nav:chat'),
    ).toBeVisible();
    await expect(page.getByTestId('command-pin-nav:chat')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('command-recent')).toHaveCount(0);
    await page.keyboard.press('Escape');

    // 刷新后固定状态保留
    await page.reload();
    await waitForHydrated(page);
    await page.keyboard.press('Control+k');
    await expect(
      page.getByTestId('command-pinned').getByTestId('command-item-nav:chat'),
    ).toBeVisible();
    await expect(page.getByTestId('command-pin-nav:chat')).toHaveAttribute('aria-pressed', 'true');

    // 再执行另一条命令：最近使用与固定项去重
    await page.getByTestId('command-input').fill('前往任务');
    await page.getByTestId('command-item-nav:tasks').click();
    await expect(page).toHaveURL(/\/tasks$/);
    await waitForHydrated(page);
    await page.keyboard.press('Control+k');
    await expect(
      page.getByTestId('command-recent').getByTestId('command-item-nav:tasks'),
    ).toBeVisible();
    await expect(
      page.getByTestId('command-recent').getByTestId('command-item-nav:chat'),
    ).toHaveCount(0);

    // 搜索态：匹配的已固定（前往对话）与最近（前往任务）排在普通分组匹配之前
    await page.getByTestId('command-input').fill('前往');
    const searchOptions = page.locator('[data-testid^="command-item-"]');
    await expect(searchOptions.nth(0)).toHaveAttribute('data-testid', 'command-item-nav:chat');
    await expect(searchOptions.nth(1)).toHaveAttribute('data-testid', 'command-item-nav:tasks');
    await expect(page.getByTestId('command-pinned')).toBeVisible();
    await expect(page.getByTestId('command-recent')).toBeVisible();
    await expect(page.getByTestId('command-recent-clear')).toHaveCount(0);
    await page.getByTestId('command-input').fill('');
    await expect(page.getByTestId('command-recent-clear')).toBeVisible();

    // 清空最近使用不影响已固定命令
    await page.getByTestId('command-recent-clear').click();
    await expect(page.getByTestId('command-recent')).toHaveCount(0);
    await expect(
      page.getByTestId('command-pinned').getByTestId('command-item-nav:chat'),
    ).toBeVisible();
    expect(
      await page.evaluate(() => localStorage.getItem('wbfm.commandPalette.recent')),
    ).toBeNull();
    expect(
      await page.evaluate(() => localStorage.getItem('wbfm.commandPalette.pinned')),
    ).toBe('["nav:chat"]');

    await page.getByTestId('command-pin-nav:chat').click();
    await expect(page.getByTestId('command-pinned')).toHaveCount(0);
    await expect(page.getByTestId('command-pin-nav:chat')).toHaveAttribute('aria-pressed', 'false');
  });
});
