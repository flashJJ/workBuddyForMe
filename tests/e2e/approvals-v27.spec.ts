import { expect, test, type Page } from '@playwright/test';

import { resetE2eData } from './reset';
import { revealSettingsSection } from './utils';

// 文件级隔离：任何 spec 单独/乱序运行都从「刚安装」状态开始（见 reset.ts）
test.beforeAll(async ({ request }) => {
  await resetE2eData(request);
});

/** 全新数据根首启必弹向导；跳过即写 hasOnboarded 标记 */
async function skipOnboardingIfShown(page: Page): Promise<void> {
  const wizard = page.getByRole('dialog', { name: '首次使用向导' });
  try {
    await wizard.waitFor({ state: 'visible', timeout: 5_000 });
  } catch {
    return;
  }
  await page.getByRole('button', { name: '跳过' }).click();
  await expect(wizard).toBeHidden();
}

test.describe('v2.7 工作信号与审批中心', () => {
  test('工作信号快照 API 与审批中心空态', async ({ page }) => {
    const res = await page.request.get('/api/work-signals');
    expect(res.ok()).toBeTruthy();
    const body = (await res.json()) as {
      data?: { signals?: unknown[]; approvals?: unknown[] };
    };
    // 全量套件共享数据根：前序 spec 刚完成的运行会以 idle/succeeded 进入最近信号，
    // 因此只断言「无待审批」与 signals 为数组，不再要求空数组（CI 模式跑得更快时必然非空）。
    expect(Array.isArray(body.data?.signals)).toBe(true);
    expect(body.data?.approvals).toEqual([]);

    await page.goto('/approvals');
    await skipOnboardingIfShown(page);
    await expect(page.getByTestId('approvals-page')).toBeVisible();
    await expect(page.getByText('没有待处理的审批。')).toBeVisible();
    // 审批中心入口收在工作台展开菜单里，先展开再断言可达。
    await page.getByRole('button', { name: '展开工作台入口' }).click();
    await expect(page.getByRole('link', { name: '审批中心' })).toBeVisible();
  });

  test('设置页工作汇报面板可切换并落库', async ({ page }) => {
    await page.goto('/settings');
    await skipOnboardingIfShown(page);
    await revealSettingsSection(page, 'voice');
    const panel = page.getByTestId('work-signal-panel');
    await panel.scrollIntoViewIfNeeded();
    await expect(panel).toBeVisible();

    const toggle = panel.getByTestId('work-signal-enabled');
    await expect(toggle).toBeChecked();
    await toggle.uncheck();
    await expect
      .poll(async () => {
        const res = await page.request.get('/api/settings');
        const body = (await res.json()) as { data?: { workSignalEnabled?: boolean } };
        return body.data?.workSignalEnabled;
      })
      .toBe(false);

    // 复位，避免影响同数据根后续 spec
    await toggle.check();
    await expect
      .poll(async () => {
        const res = await page.request.get('/api/settings');
        const body = (await res.json()) as { data?: { workSignalEnabled?: boolean } };
        return body.data?.workSignalEnabled;
      })
      .toBe(true);
  });

  test('待审批提醒：侧栏折叠工作台/审批入口与命令面板显示数量，点击直达审批中心', async ({ page }) => {
    const pending = {
      id: 'e2e-pending-approval',
      source: 'tool',
      title: 'E2E 待审批工具调用',
      tool: 'read_file',
      permission: 'read',
      argsSummary: null,
      runId: null,
      conversationId: null,
      createdAt: '2027-01-02T00:00:00.000Z',
      expiresAt: null,
      deepLink: '/approvals',
    };
    await page.route('**/api/approvals', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { approvals: [pending] } }),
      });
    });
    // 2027-01-02：待审批提醒改由共享工作信号 SSE 即时同步；与 /api/approvals 保持同一份快照
    await page.route('**/api/work-signals/stream', async (route) => {
      const snapshot = {
        seq: 1,
        generatedAt: '2027-01-02T00:00:00.000Z',
        signals: [],
        approvals: [pending],
      };
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: `event: work_signal\ndata: ${JSON.stringify(snapshot)}\n\n`,
      });
    });
    await page.goto('/chat');
    await skipOnboardingIfShown(page);

    const toggle = page.getByTestId('sidebar-workbench-toggle');
    await expect(toggle.getByTestId('sidebar-workbench-badge')).toHaveText('1');
    await expect(toggle).toHaveAttribute('aria-describedby', 'sidebar-pending-approvals-desc');
    await expect(page.locator('#sidebar-pending-approvals-desc')).toHaveText(
      '审批中心有 1 项待审批',
    );

    await toggle.click();
    const approvalsLink = page.getByRole('link', { name: '审批中心' });
    await expect(approvalsLink.getByTestId('sidebar-approvals-badge')).toHaveText('1');
    await expect(approvalsLink).toHaveAttribute('aria-describedby', 'sidebar-pending-approvals-desc');

    await page.keyboard.press('Control+k');
    await page.getByTestId('command-input').fill('审批中心');
    await expect(page.getByTestId('command-item-nav:approvals')).toContainText('1 项待审批');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/approvals$/);
    await expect(page.getByTestId('approval-e2e-pending-approval')).toBeVisible();
  });

  test('审批中心计数与来源筛选：按工具/流程筛选并回到全部', async ({ page }) => {
    const base = {
      tool: null,
      permission: null,
      argsSummary: null,
      runId: null,
      conversationId: null,
      createdAt: '2027-01-02T00:00:00.000Z',
      expiresAt: null,
      deepLink: '/approvals',
    };
    const approvals = [
      { ...base, id: 'e2e-filter-tool', source: 'tool', title: '工具审批一' },
      { ...base, id: 'e2e-filter-flow-1', source: 'flow', title: '流程审批一' },
      { ...base, id: 'e2e-filter-flow-2', source: 'flow', title: '流程审批二' },
    ];
    await page.route('**/api/approvals', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { approvals } }),
      });
    });
    await page.route('**/api/work-signals/stream', async (route) => {
      const snapshot = {
        seq: 1,
        generatedAt: '2027-01-02T00:00:00.000Z',
        signals: [],
        approvals,
      };
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: `event: work_signal\ndata: ${JSON.stringify(snapshot)}\n\n`,
      });
    });
    await page.goto('/approvals');
    await skipOnboardingIfShown(page);
    await expect(page.getByTestId('approvals-count')).toHaveText('3 项待审批');
    await expect(page.getByTestId('approval-e2e-filter-tool')).toBeVisible();
    await expect(page.getByTestId('approval-e2e-filter-flow-1')).toBeVisible();
    await expect(page.getByTestId('approval-e2e-filter-flow-2')).toBeVisible();
    await expect(page.getByTestId('approval-filter-desktop')).toHaveCount(0);

    await page.getByTestId('approval-filter-flow').click();
    await expect(page.getByTestId('approval-filter-flow')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('approval-e2e-filter-tool')).toHaveCount(0);
    await expect(page.getByTestId('approval-e2e-filter-flow-1')).toBeVisible();
    await expect(page.getByTestId('approval-e2e-filter-flow-2')).toBeVisible();
    await expect(page.getByTestId('approvals-count')).toHaveText('3 项待审批');

    await page.getByTestId('approval-filter-all').click();
    await expect(page.getByTestId('approval-filter-all')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('approval-e2e-filter-tool')).toBeVisible();
  });
});
