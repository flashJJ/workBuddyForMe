import { createHash } from 'node:crypto';
import { strToU8, zipSync } from 'fflate';
import { expect, test, type Page } from '@playwright/test';

import { resetE2eData } from './reset';

// 文件级隔离：任何 spec 单独/乱序运行都从「刚安装」状态开始（见 reset.ts）
test.beforeAll(async ({ request }) => {
  await resetE2eData(request);
});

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

type Envelope<T> = { data?: T };

async function previewFingerprint(page: Page, buffer: Buffer, name: string): Promise<string> {
  const preview = await page.request.post('/api/capabilities/preview', {
    multipart: { file: { name, mimeType: 'application/zip', buffer } },
  });
  expect(preview.status()).toBe(200);
  return ((await preview.json()) as Envelope<{ fingerprint: string }>).data!.fingerprint;
}

async function installWithConfirmation(page: Page, buffer: Buffer, name: string) {
  const fingerprint = await previewFingerprint(page, buffer, name);
  return page.request.post('/api/capabilities/install', {
    multipart: {
      file: { name, mimeType: 'application/zip', buffer },
      confirm: 'true',
      fingerprint,
    },
  });
}

test.describe('v2.10 能力包', () => {
  test('示例包预览确认安装（默认停用）→ 启用 → 技能出现 → 停用 → 卸载', async ({ page }) => {
    await page.request.put('/api/settings', { data: { hasOnboarded: true } });

    const sample = await page.request.get('/api/capabilities/sample');
    expect(sample.ok()).toBeTruthy();
    const bytes = Buffer.from(await sample.body());

    const installed = await installWithConfirmation(page, bytes, 'demo.zip');
    expect(installed.status()).toBe(201);
    const capability = ((await installed.json()) as Envelope<{
      id: string;
      status: string;
      effectRef: string | null;
    }>).data!;
    expect(capability.status).toBe('disabled');
    expect(capability.effectRef).toBeNull();

    const enabled = await page.request.post(`/api/capabilities/${capability.id}/enable`);
    expect(enabled.ok()).toBeTruthy();
    const enabledView = ((await enabled.json()) as Envelope<{
      status: string;
      effectRef: string;
    }>).data!;
    expect(enabledView.status).toBe('enabled');
    expect(enabledView.effectRef).toBe('capability-demo');

    const skills = ((await (
      await page.request.get('/api/skills')
    ).json()) as Envelope<Array<{ name: string }>>).data ?? [];
    expect(skills.some((item) => item.name === 'capability-demo')).toBe(true);

    await page.goto('/capabilities');
    await skipOnboardingIfShown(page);
    await expect(page.getByTestId('capabilities-page')).toBeVisible();
    await page.getByRole('button', { name: '展开工作台入口' }).click();
    await expect(page.getByRole('link', { name: '能力包' })).toBeVisible();
    await expect(page.getByTestId(`capability-${capability.id}`)).toBeVisible();
    await expect(page.getByTestId('capability-sample-link')).toBeVisible();

    await page.request.post(`/api/capabilities/${capability.id}/disable`);
    const afterDisable = ((await (
      await page.request.get('/api/skills')
    ).json()) as Envelope<Array<{ name: string }>>).data ?? [];
    expect(afterDisable.some((item) => item.name === 'capability-demo')).toBe(false);

    await page.request.delete(`/api/capabilities/${capability.id}`);
    const list = ((await (
      await page.request.get('/api/capabilities')
    ).json()) as Envelope<unknown[]>).data ?? [];
    expect(list).toEqual([]);
  });

  test('kind 筛选、effect 详情与六类示例下载', async ({ page }) => {
    await page.request.put('/api/settings', { data: { hasOnboarded: true } });

    const sample = await page.request.get('/api/capabilities/sample?kind=workflow');
    expect(sample.ok()).toBeTruthy();
    const installed = await installWithConfirmation(
      page,
      Buffer.from(await sample.body()),
      'workflow.zip',
    );
    expect(installed.status()).toBe(201);
    const capability = ((await installed.json()) as Envelope<{
      id: string;
    }>).data!;
    const enabled = await page.request.post(`/api/capabilities/${capability.id}/enable`);
    expect(enabled.ok()).toBeTruthy();
    const enabledView = ((await enabled.json()) as Envelope<{ effectRef: string }>).data!;

    await page.goto('/capabilities');
    await skipOnboardingIfShown(page);
    await expect(page.getByTestId(`capability-${capability.id}`)).toBeVisible();

    await page.getByTestId('capability-kind-filter-skill').click();
    await expect(page.getByTestId('capability-filter-empty')).toBeVisible();
    await page.getByTestId('capability-kind-filter-workflow').click();
    await expect(page.getByTestId(`capability-${capability.id}`)).toBeVisible();
    await expect(page.getByTestId('capability-effect')).toContainText(enabledView.effectRef);

    for (const kind of [
      'skill',
      'mcp',
      'workflow',
      'pet-action',
      'event-script',
      'report-widget',
    ]) {
      const res = await page.request.get(`/api/capabilities/sample?kind=${kind}`);
      expect(res.ok(), kind).toBeTruthy();
    }

    await page.getByTestId('capability-sample-kind').selectOption('report-widget');
    await expect(page.getByTestId('capability-sample-link')).toHaveAttribute(
      'href',
      /kind=report-widget/,
    );

    await page.request.delete(`/api/capabilities/${capability.id}`);
  });

  test('非法包返回 422', async ({ page }) => {
    const res = await page.request.post('/api/capabilities/install', {
      multipart: {
        file: { name: 'bad.zip', mimeType: 'application/zip', buffer: Buffer.from('not a zip') },
      },
    });
    expect(res.status()).toBe(422);
  });

  test('SEC-02：安装预览展示 MCP 命令/参数/环境变量，确认前不落库、确认后默认停用', async ({
    page,
  }) => {
    await page.request.put('/api/settings', { data: { hasOnboarded: true } });
    const server = JSON.stringify({
      name: 'e2e-preview-mcp',
      transport: 'stdio',
      command: 'node',
      args: ['server.js'],
      env: { E2E_TOKEN: 'secret-value', LOG_LEVEL: 'debug' },
    });
    const id = 'com.wbfm.e2e.preview-mcp';
    const zip = Buffer.from(
      zipSync({
        'wbfm-capability.json': strToU8(
          JSON.stringify(
            {
              id,
              version: '1.0.0',
              kind: 'mcp',
              name: 'E2E 预览 MCP',
              permissions: ['mcp:connect'],
              entry: 'payload/server.json',
              dependencies: [],
              checksums: {
                'payload/server.json': createHash('sha256').update(server).digest('hex'),
              },
            },
            null,
            2,
          ),
        ),
        'payload/server.json': strToU8(server),
      }),
    );

    await page.goto('/capabilities');
    await skipOnboardingIfShown(page);
    await page.getByTestId('capability-file-input').setInputFiles({
      name: 'preview-mcp.zip',
      mimeType: 'application/zip',
      buffer: zip,
    });
    await page.getByTestId('capability-install-button').click();
    const dialog = page.getByTestId('capability-install-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('E2E 预览 MCP');
    await expect(dialog).toContainText('mcp:connect');
    await expect(dialog).toContainText('node');
    await expect(dialog).toContainText('server.js');
    await expect(dialog).toContainText('E2E_TOKEN');
    await expect(dialog).toContainText('******');
    await expect(dialog).not.toContainText('secret-value');
    // 仅预览不应落库
    await expect(page.getByTestId(`capability-${id}`)).toHaveCount(0);

    await page.getByTestId('capability-install-confirm').click();
    await expect(dialog).toBeHidden();
    const row = page.getByTestId(`capability-${id}`);
    await expect(row).toBeVisible();
    await expect(row).toContainText('已停用');
    await page.request.delete(`/api/capabilities/${id}`);
  });
});
