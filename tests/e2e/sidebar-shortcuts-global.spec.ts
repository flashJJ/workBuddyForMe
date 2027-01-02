import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resetE2eData } from './reset';
import { ensureMockChatModel } from './seed';
import { waitForHydrated, waitForNetworkSettled } from './utils';

// 文件级隔离：从「刚安装」状态开始（见 reset.ts）
test.beforeAll(async ({ request }) => {
  await resetE2eData(request);
  await request.put('/api/settings', { data: { hasOnboarded: true } });
});

/**
 * 2027-01-02：侧栏快捷键全局化。
 * 对话页由 useChatSidebarShortcuts 处理；其余页面由 SidebarShortcutsHost 补齐同组快捷键：
 * Alt+1/2 视图切换并跳 /chat，Alt+Shift+N 新对话，Alt+↑/↓ 按列表顺序打开上/下一条会话。
 */
test.describe('侧栏快捷键全局化', () => {
  test('设置页按 Alt+1 / Alt+2 / Alt+Shift+N：写入视图并跳到 /chat', async ({ page }) => {
    await page.goto('/settings');
    await waitForHydrated(page);
    await page.keyboard.press('Alt+1');
    await expect(page).toHaveURL(/\/chat$/);
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('wbfm.chat.sidebar.view')))
      .toBe('projects');

    await page.goto('/settings');
    await waitForHydrated(page);
    await page.keyboard.press('Alt+2');
    await expect(page).toHaveURL(/\/chat$/);
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('wbfm.chat.sidebar.view')))
      .toBe('recent');

    await page.goto('/settings');
    await waitForHydrated(page);
    await page.keyboard.press('Alt+Shift+N');
    await expect(page).toHaveURL(/\/chat$/);
  });

  test('设置页按 Alt+↑/↓：按列表顺序打开上/下一条会话深链', async ({ page, request }) => {
    const { modelId } = await ensureMockChatModel(request);
    const assistantRes = await request.post('/api/assistants', {
      data: { name: 'E2E 全局快捷键助手' },
    });
    expect(assistantRes.ok()).toBeTruthy();
    const assistantId = ((await assistantRes.json()) as { data: { id: string } }).data.id;
    expect(
      (await request.patch(`/api/assistants/${assistantId}`, { data: { modelId } })).ok(),
    ).toBeTruthy();
    const created: string[] = [];
    try {
      for (const title of ['全局快捷键会话 A', '全局快捷键会话 B']) {
        const res = await request.post('/api/conversations', { data: { assistantId, title } });
        expect(res.ok()).toBeTruthy();
        created.push(((await res.json()) as { data: { id: string } }).data.id);
      }
      const listRes = await request.get('/api/conversations?kind=work&limit=50&offset=0');
      expect(listRes.ok()).toBeTruthy();
      const list = ((await listRes.json()) as { data: Array<{ id: string }> }).data;
      expect(list.length).toBeGreaterThanOrEqual(2);
      const first = list[0]!.id;
      const last = list[list.length - 1]!.id;

      await page.goto('/settings');
      await waitForHydrated(page);
      await waitForNetworkSettled(page);
      await page.keyboard.press('Alt+ArrowDown');
      await expect(page).toHaveURL(new RegExp(`/chat\\?conversation=${first}`));

      await page.goto('/settings');
      await waitForHydrated(page);
      await waitForNetworkSettled(page);
      await page.keyboard.press('Alt+ArrowUp');
      await expect(page).toHaveURL(new RegExp(`/chat\\?conversation=${last}`));
    } finally {
      for (const id of created) {
        await request.delete(`/api/conversations/${id}`).catch(() => undefined);
      }
      await request.delete(`/api/assistants/${assistantId}`).catch(() => undefined);
    }
  });

  test('全局动作快捷键：Alt+Shift+A 审批中心、Alt+Shift+S 设置、Alt+Shift+T 切换主题', async ({
    page,
  }) => {
    await page.goto('/chat');
    await waitForHydrated(page);
    await page.keyboard.press('Alt+Shift+A');
    await expect(page).toHaveURL(/\/approvals$/);

    await page.keyboard.press('Alt+Shift+S');
    await expect(page).toHaveURL(/\/settings$/);
    await waitForHydrated(page);

    await expect(page.locator('html')).not.toHaveClass(/dark/);
    await page.keyboard.press('Alt+Shift+T');
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.keyboard.press('Alt+Shift+T');
    await expect(page.locator('html')).not.toHaveClass(/dark/);
  });

  test('快捷键配置导出/导入：下载 JSON 并导入自定义绑定即时生效', async ({ page }) => {
    await page.goto('/chat');
    await waitForHydrated(page);
    await page.keyboard.press('Control+/');
    await expect(page.getByTestId('shortcuts-overlay')).toBeVisible();
    await page.getByTestId('shortcuts-edit-toggle').click();

    const config = JSON.stringify({
      version: 1,
      exportedAt: '2027-01-02T00:00:00.000Z',
      bindings: { toggleTheme: { mod: 'alt', key: 'm', shift: true } },
    });
    await page.getByTestId('shortcuts-import-input').setInputFiles({
      name: 'wbfm-shortcuts.json',
      mimeType: 'application/json',
      buffer: Buffer.from(config),
    });
    await expect(page.getByTestId('shortcut-keys-toggleTheme')).toHaveText('Alt + Shift + M');
    await expect(page.getByTestId('shortcuts-notice')).toContainText('已导入快捷键配置');

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('shortcuts-export').click(),
    ]);
    expect(download.suggestedFilename()).toBe('wbfm-shortcuts.json');
    const filePath = await download.path();
    expect(filePath).toBeTruthy();
    const exported = JSON.parse(readFileSync(filePath!, 'utf8')) as {
      version: number;
      bindings: { toggleTheme: { mod: string; key: string; shift: boolean } };
    };
    expect(exported.version).toBe(1);
    expect(exported.bindings.toggleTheme).toEqual({ mod: 'alt', key: 'm', shift: true });

    await page.getByTestId('shortcuts-reset').click();
    await expect(page.getByTestId('shortcut-keys-toggleTheme')).toHaveText('Alt + Shift + T');
  });
});
