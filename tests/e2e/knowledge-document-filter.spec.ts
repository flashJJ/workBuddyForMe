import { expect, test } from '@playwright/test';
import { resetE2eData } from './reset';
import { waitForHydrated } from './utils';

/**
 * 2027-01-02：知识库文档列表搜索/状态筛选。
 * 通过路由 mock 文档集合，覆盖文件名/来源 URL/错误信息搜索、状态与待重建筛选、组合无匹配与清除。
 */
test.beforeAll(async ({ request }) => {
  await resetE2eData(request);
  await request.put('/api/settings', { data: { hasOnboarded: true } });
});

test('知识库文档搜索与状态筛选：多字段搜索、待重建/状态选项、组合无匹配与清除', async ({
  page,
  request,
}) => {
  const kbRes = await request.post('/api/knowledge-bases', { data: { name: 'E2E 文档筛选库' } });
  expect(kbRes.ok()).toBeTruthy();
  const kbId = ((await kbRes.json()) as { data: { id: string } }).data.id;
  const base = {
    knowledgeBaseId: kbId,
    byteSize: 1024,
    contentHash: 'hash',
    fileType: '.md',
    source: 'upload',
    sourceUrl: null,
    ocrStatus: null,
    ocrEngine: null,
    errorMessage: null,
    chunkCount: 3,
    parseVersion: 1,
    createdAt: '2027-01-02T00:00:00.000Z',
    indexedAt: '2027-01-02T00:01:00.000Z',
  };
  const documents = [
    {
      ...base,
      id: 'e2e-doc-handbook',
      filename: '产品手册.md',
      status: 'indexed',
      createdAt: '2027-01-01T00:00:00.000Z',
    },
    {
      ...base,
      id: 'e2e-doc-web',
      filename: '发布说明.html',
      fileType: '.html',
      source: 'webpage',
      sourceUrl: 'https://example.com/release',
      status: 'indexed',
      chunkCount: 5,
      createdAt: '2027-01-05T00:00:00.000Z',
    },
    {
      ...base,
      id: 'e2e-doc-pending',
      filename: '待处理.pdf',
      fileType: '.pdf',
      status: 'pending',
      chunkCount: 0,
      indexedAt: null,
      createdAt: '2027-01-03T00:00:00.000Z',
    },
    {
      ...base,
      id: 'e2e-doc-failed',
      filename: '损坏文件.docx',
      fileType: '.docx',
      status: 'failed',
      errorMessage: '无法解析文档',
      chunkCount: 0,
      indexedAt: null,
      createdAt: '2027-01-04T00:00:00.000Z',
    },
    {
      ...base,
      id: 'e2e-doc-stale',
      filename: '旧版解析.md',
      status: 'indexed',
      parseVersion: 0,
      chunkCount: 0,
      createdAt: '2027-01-02T00:00:00.000Z',
    },
  ];
  await page.route('**/api/knowledge-bases/*/documents', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: documents }),
    });
  });
  await page.goto(`/knowledge?kb=${kbId}`);
  await waitForHydrated(page);
  const rows = page.locator('[data-document-id]');
  await expect(page.getByTestId('document-list')).toBeVisible();
  await expect(rows).toHaveCount(5);
  await expect(page.getByTestId('document-result-count')).toHaveText('显示 5 / 5 篇');
  await expect(page.getByTestId('reparse-summary')).toContainText('1 篇文档待重建');

  // 按错误信息搜索 → 只保留失败文档；清除搜索恢复全部
  await page.getByTestId('document-search').fill('无法解析');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveAttribute('data-document-id', 'e2e-doc-failed');
  await expect(page.getByTestId('document-result-count')).toHaveText('显示 1 / 5 篇');
  await page.getByTestId('document-search-clear').click();
  await expect(rows).toHaveCount(5);

  // 多词搜索命中文件名 + 来源 URL（大小写不敏感）
  await page.getByTestId('document-search').fill('发布 RELEASE');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveAttribute('data-document-id', 'e2e-doc-web');
  await page.getByTestId('document-search-clear').click();

  // 状态选项只列出当前存在的状态 + 全部；待重建筛选命中旧解析版本文档
  const statusSelect = page.getByTestId('document-status-filter');
  await expect(statusSelect.locator('option')).toHaveCount(5);
  await statusSelect.selectOption('stale');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveAttribute('data-document-id', 'e2e-doc-stale');
  await expect(page.getByTestId('document-result-count')).toHaveText('显示 1 / 5 篇');

  // 状态 + 搜索组合无匹配 → 空态与清除筛选
  await statusSelect.selectOption('indexed');
  await page.getByTestId('document-search').fill('损坏');
  await expect(page.getByTestId('document-filtered-empty')).toBeVisible();
  await expect(page.getByTestId('document-result-count')).toHaveText('显示 0 / 5 篇');
  await page.getByTestId('document-clear-filters').click();
  await expect(rows).toHaveCount(5);
  await expect(page.getByTestId('document-search')).toHaveValue('');
  await expect(statusSelect).toHaveValue('all');

  // 来源筛选：选项带计数；仅网页剪藏；与状态组合无匹配后清除筛选恢复全部
  const sourceSelect = page.getByTestId('document-source-filter');
  await expect(sourceSelect.locator('option')).toHaveCount(3);
  await expect(sourceSelect).toHaveValue('all');
  await sourceSelect.selectOption('webpage');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveAttribute('data-document-id', 'e2e-doc-web');
  await expect(page.getByTestId('document-result-count')).toHaveText('显示 1 / 5 篇');
  await sourceSelect.selectOption('upload');
  await expect(rows).toHaveCount(4);
  await statusSelect.selectOption('failed');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveAttribute('data-document-id', 'e2e-doc-failed');
  await sourceSelect.selectOption('webpage');
  await expect(page.getByTestId('document-filtered-empty')).toBeVisible();
  await expect(page.getByTestId('document-result-count')).toHaveText('显示 0 / 5 篇');
  await page.getByTestId('document-clear-filters').click();
  await expect(rows).toHaveCount(5);
  await expect(sourceSelect).toHaveValue('all');
  await expect(statusSelect).toHaveValue('all');

  // 排序：最近上传 / 分块最多只重排当前结果；恢复默认回到服务端顺序
  const sortSelect = page.getByTestId('document-sort');
  await expect(sortSelect.locator('option')).toHaveCount(4);
  await sortSelect.selectOption('newest');
  await expect(rows.nth(0)).toHaveAttribute('data-document-id', 'e2e-doc-web');
  await expect(rows.nth(1)).toHaveAttribute('data-document-id', 'e2e-doc-failed');
  await expect(rows.nth(4)).toHaveAttribute('data-document-id', 'e2e-doc-handbook');
  await sortSelect.selectOption('chunks');
  await expect(rows.nth(0)).toHaveAttribute('data-document-id', 'e2e-doc-web');
  await expect(rows.nth(1)).toHaveAttribute('data-document-id', 'e2e-doc-handbook');
  await sortSelect.selectOption('default');
  await expect(rows.nth(0)).toHaveAttribute('data-document-id', 'e2e-doc-handbook');

  // UX-04：知识库行编辑/删除不再依赖 hover（常驻可见），键盘 Tab 可聚焦并打开编辑弹窗
  const kbActions = page.getByTestId(`kb-row-actions-${kbId}`);
  await expect(kbActions).toBeVisible();
  const idleOpacity = Number(
    await kbActions.evaluate((el) => getComputedStyle(el).opacity),
  );
  expect(idleOpacity).toBeGreaterThan(0);
  await page
    .getByTestId('kb-sidebar')
    .getByRole('button', { name: /^E2E 文档筛选库/ })
    .focus();
  await page.keyboard.press('Tab');
  const kbEdit = page.getByRole('button', { name: '编辑 E2E 文档筛选库' });
  await expect(kbEdit).toBeFocused();
  await expect(kbActions).toHaveCSS('opacity', '1');
  await page.keyboard.press('Enter');
  const kbDialog = page.getByRole('dialog', { name: '编辑知识库' });
  await expect(kbDialog).toBeVisible();
  await kbDialog.getByRole('button', { name: '取消' }).click();
  await expect(kbDialog).toHaveCount(0);
});
