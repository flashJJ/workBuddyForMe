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

  test('审批中心搜索与排序：多词搜索、来源组合无匹配、到期/最新排序与结果计数', async ({
    page,
  }) => {
    const base = {
      tool: null,
      permission: null,
      argsSummary: null,
      runId: null,
      conversationId: null,
      createdAt: '2027-01-02T01:00:00.000Z',
      expiresAt: null,
      deepLink: '/approvals',
    };
    const approvals = [
      {
        ...base,
        id: 'e2e-search-alpha',
        source: 'tool',
        title: '部署生产审批',
        argsSummary: 'target=prod cluster=alpha',
        expiresAt: '2027-01-02T05:00:00.000Z',
      },
      {
        ...base,
        id: 'e2e-search-beta',
        source: 'flow',
        title: '发布评审',
        argsSummary: 'target=staging',
        createdAt: '2027-01-02T03:00:00.000Z',
        expiresAt: '2027-01-02T04:00:00.000Z',
      },
      {
        ...base,
        id: 'e2e-search-gamma',
        source: 'desktop',
        title: '桌面写入',
        actionSummary: 'click 保存按钮',
        createdAt: '2027-01-02T02:00:00.000Z',
      },
      {
        ...base,
        id: 'e2e-search-delta',
        source: 'subagent',
        title: '外部代理请求',
        runId: 'run-delta-42',
        createdAt: '2027-01-02T04:00:00.000Z',
        expiresAt: '2027-01-02T06:00:00.000Z',
      },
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
    await expect(page.getByTestId('approvals-count')).toHaveText('4 项待审批');
    await expect(page.getByTestId('approval-result-count')).toHaveText('显示 4 / 4 项');
    const order = () =>
      page
        .locator('[data-testid^="approval-e2e-search-"]')
        .evaluateAll((items) => items.map((item) => item.getAttribute('data-testid')));

    await page.getByTestId('approval-search').fill('prod alpha');
    await expect(page.getByTestId('approval-e2e-search-alpha')).toBeVisible();
    await expect(page.getByTestId('approval-e2e-search-beta')).toHaveCount(0);
    await expect(page.getByTestId('approval-result-count')).toHaveText('显示 1 / 4 项');
    await page.getByTestId('approval-search-clear').click();
    await expect(page.getByTestId('approval-e2e-search-beta')).toBeVisible();

    await page.getByTestId('approval-filter-flow').click();
    await page.getByTestId('approval-search').fill('部署');
    await expect(page.getByTestId('approval-filtered-empty')).toBeVisible();
    await expect(page.getByTestId('approval-result-count')).toHaveText('显示 0 / 4 项');
    await page.getByTestId('approval-clear-filters').click();
    await expect(page.getByTestId('approval-filter-all')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('approval-result-count')).toHaveText('显示 4 / 4 项');

    await page.getByTestId('approval-sort').selectOption('expiry');
    await expect.poll(order).toEqual([
      'approval-e2e-search-beta',
      'approval-e2e-search-alpha',
      'approval-e2e-search-delta',
      'approval-e2e-search-gamma',
    ]);
    await page.getByTestId('approval-sort').selectOption('newest');
    await expect.poll(order).toEqual([
      'approval-e2e-search-delta',
      'approval-e2e-search-beta',
      'approval-e2e-search-gamma',
      'approval-e2e-search-alpha',
    ]);
    await page.getByTestId('approval-sort').selectOption('default');
    await expect.poll(order).toEqual([
      'approval-e2e-search-alpha',
      'approval-e2e-search-beta',
      'approval-e2e-search-gamma',
      'approval-e2e-search-delta',
    ]);
  });

  test('审批到期提示：即将到期/已过期徽标、本地化时间与相对倒计时、页头汇总', async ({ page }) => {
    const now = Date.now();
    const base = {
      tool: null,
      permission: null,
      argsSummary: null,
      runId: null,
      conversationId: null,
      createdAt: '2027-01-02T00:00:00.000Z',
      deepLink: '/approvals',
    };
    const approvals = [
      {
        ...base,
        id: 'e2e-exp-soon',
        source: 'tool',
        title: '即将到期审批',
        expiresAt: new Date(now + 45 * 60_000 + 50_000).toISOString(),
      },
      {
        ...base,
        id: 'e2e-exp-later',
        source: 'flow',
        title: '稍后到期审批',
        expiresAt: new Date(now + 5 * 3_600_000 + 30 * 60_000 + 50_000).toISOString(),
      },
      {
        ...base,
        id: 'e2e-exp-past',
        source: 'desktop',
        title: '已过期审批',
        expiresAt: new Date(now - 2 * 3_600_000 - 50_000).toISOString(),
      },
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
    await expect(page.getByTestId('approvals-expiring-count')).toHaveText('1 项即将到期');
    await expect(page.getByTestId('approvals-expired-count')).toHaveText('1 项已过期');

    const soonRow = page.getByTestId('approval-expiry-e2e-exp-soon');
    await expect(soonRow).toContainText('有效期至：');
    await expect(soonRow).toContainText('剩余 45 分钟');
    await expect(soonRow).not.toContainText(approvals[0]!.expiresAt);
    await expect(page.getByTestId('approval-expiring-badge-e2e-exp-soon')).toHaveText('即将到期');
    await expect(page.getByTestId('approval-expiring-badge-e2e-exp-later')).toHaveCount(0);
    await expect(page.getByTestId('approval-expiry-e2e-exp-later')).toContainText('剩余 5 小时');
    await expect(page.getByTestId('approval-expired-badge-e2e-exp-past')).toHaveText('已过期');
    await expect(page.getByTestId('approval-expiry-e2e-exp-past')).toContainText('已过期 2 小时');

    // 页头到期汇总可点击：只看已过期 → 切换到即将到期 → 再次点击取消
    await page.getByTestId('approvals-expired-count').click();
    await expect(page.getByTestId('approvals-expired-count')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByTestId('approval-e2e-exp-past')).toBeVisible();
    await expect(page.getByTestId('approval-e2e-exp-soon')).toHaveCount(0);
    await expect(page.getByTestId('approval-e2e-exp-later')).toHaveCount(0);
    await expect(page.getByTestId('approval-result-count')).toHaveText('显示 1 / 3 项');
    await expect(page.getByTestId('approvals-count')).toHaveText('3 项待审批');

    await page.getByTestId('approvals-expiring-count').click();
    await expect(page.getByTestId('approvals-expiring-count')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByTestId('approvals-expired-count')).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await expect(page.getByTestId('approval-e2e-exp-soon')).toBeVisible();
    await expect(page.getByTestId('approval-e2e-exp-past')).toHaveCount(0);
    await expect(page.getByTestId('approval-result-count')).toHaveText('显示 1 / 3 项');

    await page.getByTestId('approvals-expiring-count').click();
    await expect(page.getByTestId('approvals-expiring-count')).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await expect(page.getByTestId('approval-e2e-exp-past')).toBeVisible();
    await expect(page.getByTestId('approval-e2e-exp-later')).toBeVisible();
    await expect(page.getByTestId('approval-result-count')).toHaveText('显示 3 / 3 项');
  });

  test('审批批量处理：全选/取消确认/批量拒绝后逐项解决并刷新列表', async ({ page }) => {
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
    let approvals = [
      { ...base, id: 'e2e-batch-a', source: 'tool', title: '批量审批 A' },
      { ...base, id: 'e2e-batch-b', source: 'flow', title: '批量审批 B' },
      { ...base, id: 'e2e-batch-c', source: 'desktop', title: '批量审批 C' },
    ];
    await page.route('**/api/approvals', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { approvals } }),
      });
    });
    await page.route('**/api/approvals/*/resolve', async (route) => {
      const id = decodeURIComponent(route.request().url().split('/').slice(-2)[0] ?? '');
      approvals = approvals.filter((item) => item.id !== id);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { ok: true } }),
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
    await expect(page.getByTestId('approval-select-all')).toBeVisible();

    await page.getByTestId('approval-select-all').check();
    await expect(page.getByTestId('approval-selected-count')).toHaveText('已选 3 项');
    await page.getByTestId('approval-select-e2e-batch-c').uncheck();
    await expect(page.getByTestId('approval-selected-count')).toHaveText('已选 2 项');

    // 取消确认：不解决任何审批
    await page.getByTestId('approval-batch-deny').click();
    const dialog = page.getByRole('dialog', { name: '批量拒绝 2 项审批？' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: '取消' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId('approval-e2e-batch-a')).toBeVisible();

    // 确认批量拒绝：逐项解决并刷新，成功提示与选择清空
    await page.getByTestId('approval-batch-deny').click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: '批量拒绝' }).click();
    await expect(page.getByTestId('approvals-notice')).toHaveText('已处理 2 项审批');
    await expect(page.getByTestId('approvals-count')).toHaveText('1 项待审批');
    await expect(page.getByTestId('approval-e2e-batch-c')).toBeVisible();
    await expect(page.locator('[data-testid^="approval-e2e-batch-"]')).toHaveCount(1);
    await expect(page.getByTestId('approval-selected-count')).toHaveText('已选 0 项');
  });

  test('工作台运行态提示：运行/排队计数、需输入/失败提醒与展开运行中/最近失败列表', async ({ page }) => {
    const baseSignal = {
      title: 'E2E 任务',
      activity: 'thinking',
      stepLabel: null,
      completedSteps: 0,
      totalSteps: 3,
      startedAt: '2027-01-02T00:00:00.000Z',
      updatedAt: '2027-01-02T00:00:00.000Z',
      endedAt: null,
      errorReason: null,
      deepLink: '/tasks?run=e2e-run',
    };
    const snapshot = {
      seq: 1,
      generatedAt: '2027-01-02T00:00:00.000Z',
      signals: [
        {
          ...baseSignal,
          key: 'task:e2e-running',
          source: 'task',
          runId: 'e2e-running',
          title: 'E2E 运行任务',
          outcome: 'running',
          attention: 'none',
          stepLabel: '读取文档',
          completedSteps: 1,
          updatedAt: '2027-01-02T00:01:00.000Z',
          deepLink: '/tasks?run=e2e-running',
        },
        {
          ...baseSignal,
          key: 'task:e2e-queued',
          source: 'task',
          runId: 'e2e-queued',
          title: 'E2E 排队任务',
          outcome: 'queued',
          attention: 'none',
          totalSteps: null,
          updatedAt: '2027-01-02T00:02:00.000Z',
          deepLink: '/tasks?run=e2e-queued',
        },
        {
          ...baseSignal,
          key: 'task:e2e-done',
          source: 'task',
          runId: 'e2e-done',
          title: 'E2E 完成任务',
          outcome: 'succeeded',
          attention: 'none',
          updatedAt: '2027-01-02T00:03:00.000Z',
          deepLink: '/tasks?run=e2e-done',
        },
        {
          ...baseSignal,
          key: 'task:e2e-failed',
          source: 'task',
          runId: 'e2e-failed',
          title: 'E2E 失败任务',
          outcome: 'failed',
          attention: 'none',
          errorReason: '模型超时',
          endedAt: '2027-01-02T00:04:00.000Z',
          updatedAt: '2027-01-02T00:04:00.000Z',
          deepLink: '/tasks?run=e2e-failed',
        },
      ],
      approvals: [],
    };
    await page.route('**/api/work-signals/stream', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: `event: work_signal\ndata: ${JSON.stringify(snapshot)}\n\n`,
      });
    });
    await page.goto('/chat');
    await skipOnboardingIfShown(page);
    const toggle = page.getByTestId('sidebar-workbench-toggle');
    await expect(toggle.getByTestId('sidebar-workbench-running')).toHaveText('2');
    await expect(page.locator('#sidebar-workbench-running-desc')).toHaveText(
      '工作台有 2 项运行中',
    );
    await expect(page.locator('#sidebar-workbench-failure-desc')).toHaveText(
      '工作台最近有 1 项失败',
    );
    await expect(toggle).toHaveAttribute(
      'aria-describedby',
      'sidebar-workbench-running-desc sidebar-workbench-failure-desc',
    );
    await expect(toggle).toHaveAttribute('title', '工作台 · 2 项运行中 · 1 项失败');
    await expect(toggle.getByTestId('sidebar-workbench-badge')).toHaveCount(0);

    // 展开工作台：运行中列表显示标题、步骤、进度与深链；最近更新的排队项在前
    await toggle.click();
    const list = page.getByTestId('sidebar-running-list');
    await expect(list).toBeVisible();
    const links = list.getByRole('link');
    await expect(links).toHaveCount(2);
    await expect(links.nth(0)).toContainText('E2E 排队任务');
    await expect(links.nth(0)).toContainText('任务');
    await expect(links.nth(0)).toHaveAttribute('href', '/tasks?run=e2e-queued');
    await expect(links.nth(1)).toContainText('E2E 运行任务');
    await expect(links.nth(1)).toContainText('1/3');
    await expect(links.nth(1)).toContainText('读取文档');
    await expect(links.nth(1)).toHaveAttribute('href', '/tasks?run=e2e-running');

    // 最近失败：失败终态不进运行数，但进入提醒与展开列表
    const failedList = page.getByTestId('sidebar-failed-list');
    await expect(failedList).toBeVisible();
    const failedLink = failedList.getByTestId('sidebar-failed-item-task-e2e-failed');
    await expect(failedLink).toContainText('E2E 失败任务');
    await expect(failedLink).toContainText('任务');
    await expect(failedLink).toContainText('模型超时');
    await expect(failedLink).toHaveAttribute('href', '/tasks?run=e2e-failed');
  });
});
