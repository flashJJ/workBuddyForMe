import { expect, test, type Page } from '@playwright/test';
import { resetE2eData } from './reset';
import { waitForHydrated } from './utils';

/**
 * v7.14 首启向导 v2（一屏傻瓜包）e2e：
 * - 三条首启路径：云端一 Key / 本地 Ollama / 试玩（本地模拟）；
 * - 老用户不自动弹、跳过写 hasOnboarded、普通设置 6 卡；
 * - 关于面板重放向导、Ctrl+/ 快捷键与帮助中心回归。
 *
 * 离线确定性：拦截外部厂商连通性探测与离线语音包真实下载（避免 E2E 触发约 430MB 下载）。
 * 文件名 00- 前缀：web e2e 串行（workers:1）共享一个临时数据根，本用例最先执行。
 */
async function stubOnboardingNetwork(page: Page): Promise<void> {
  await page.route('**/api/providers/*/test', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: { ok: true, status: 'verified', checks: [{ step: 'models', ok: true }] },
      }),
    });
  });
  await page.route(/\/api\/providers\/[^/]+\/models\?remote=1$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: [{ id: 'qwen2.5:7b' }] }),
    });
  });
  await page.route('**/api/capabilities/repair', async (route) => {
    const body = route.request().postDataJSON() as { action?: string } | null;
    if (body?.action !== 'start-offline-voice-pack') {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        data: { result: { capabilityId: 'tts', action: 'start-offline-voice-pack', changed: false } },
      }),
    });
  });
}

async function readSettings(page: Page): Promise<Record<string, unknown>> {
  const res = await page.request.get('/api/settings');
  const body = (await res.json()) as { data: Record<string, unknown> };
  return body.data;
}

async function expectAllSetupStepsDone(page: Page): Promise<void> {
  for (const id of ['connect', 'defaults', 'voice', 'companion']) {
    await expect(page.getByTestId(`ob2-step-${id}`)).toHaveAttribute('data-status', 'done');
  }
}

test.describe('M5 首启体验', () => {
  test('首启 v2 · 云端一 Key：一屏准备完成并进入应用', async ({ page, request }) => {
    await resetE2eData(request, { onboarded: false });
    await stubOnboardingNetwork(page);
    await page.goto('/chat');

    const dialog = page.getByTestId('onboarding-dialog');
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId('ob2-source-demo')).toContainText('本地模拟');

    await page.getByTestId('ob2-source-cloud').click();
    await page.locator('#ob2-cloud-key').fill('sk-e2e-test-key');
    await page.getByTestId('ob-next').click();

    await expect(page.getByTestId('onboarding-done')).toBeVisible({ timeout: 30_000 });
    await expectAllSetupStepsDone(page);

    await expect
      .poll(async () => {
        const res = await page.request.get('/api/providers');
        const body = (await res.json()) as { data: Array<{ name: string }> };
        return body.data.some((provider) => provider.name === 'DeepSeek');
      })
      .toBe(true);
    expect((await readSettings(page)).defaultChatModelId).toBeTruthy();

    await page.getByTestId('ob-enter').click();
    await expect(dialog).toBeHidden();
    await expect.poll(async () => (await readSettings(page)).hasOnboarded).toBe(true);
    await page.reload();
    await expect(dialog).toBeHidden();
  });

  test('首启 v2 · 本地 Ollama：检测在线、添加模型并完成准备', async ({ page, request }) => {
    await resetE2eData(request, { onboarded: false });
    await stubOnboardingNetwork(page);
    await page.goto('/chat');
    await expect(page.getByTestId('onboarding-dialog')).toBeVisible();

    await page.getByTestId('ob2-source-local').click();
    await expect(page.getByTestId('onboarding-ollama')).toBeVisible();
    await page.getByTestId('ob-ollama-detect').click();
    const remoteModel = page.getByRole('button', { name: '+ qwen2.5:7b' });
    await expect(remoteModel).toBeVisible({ timeout: 30_000 });
    await remoteModel.click();
    await expect(page.getByRole('button', { name: '✓ qwen2.5:7b' })).toBeVisible();

    await page.getByTestId('ob-next').click();
    await expect(page.getByTestId('onboarding-done')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('ob2-step-connect')).toContainText('Ollama');
    await expectAllSetupStepsDone(page);
    await page.getByTestId('ob-enter').click();
    await expect(page.getByTestId('onboarding-dialog')).toBeHidden();
  });

  test('首启 v2 · 试玩（本地模拟）：明确标注模拟、开启演示模式并可一键关闭', async ({
    page,
    request,
  }) => {
    await resetE2eData(request, { onboarded: false });
    await stubOnboardingNetwork(page);
    await page.goto('/chat');
    const dialog = page.getByTestId('onboarding-dialog');
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId('ob2-source-demo')).toContainText('不是真实 AI');

    await page.getByTestId('ob2-source-demo').click();
    await expect(page.getByTestId('onboarding-demo')).toBeVisible();
    await page.getByTestId('ob-demo-enable').click();
    await expect(page.getByTestId('ob-demo-ready')).toBeVisible({ timeout: 60_000 });
    await page.getByTestId('ob-next').click();

    await expect(page.getByTestId('onboarding-done')).toBeVisible({ timeout: 30_000 });
    await expectAllSetupStepsDone(page);
    const settings = await readSettings(page);
    expect(settings.demoModeEnabled).toBe(true);
    expect(settings.defaultChatModelId).toBeTruthy();

    await page.getByTestId('ob-enter').click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId('demo-mode-badge')).toBeVisible();

    // 深链直达演示模式面板（自动切高级）：等设置加载出「已开启」再点关闭，避免读到未水合态误开
    await page.goto('/settings#panel-demo-mode');
    await waitForHydrated(page);
    await expect(page.getByTestId('demo-mode-on')).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('demo-mode-toggle').click();
    await expect(page.getByTestId('demo-mode-on')).toBeHidden({ timeout: 60_000 });
    await expect
      .poll(async () => {
        const res = await page.request.get('/api/providers');
        const body = (await res.json()) as { data: Array<{ id: string }> };
        return body.data.some((provider) => provider.id === 'demo');
      })
      .toBe(false);
    await expect
      .poll(async () => {
        const next = await readSettings(page);
        return next.demoModeEnabled === false && next.defaultChatModelId === null;
      })
      .toBe(true);
  });

  test('老用户不自动弹向导；跳过写入 hasOnboarded；普通设置 6 卡可见', async ({
    page,
    request,
  }) => {
    await resetE2eData(request, { settingsMode: 'simple' });
    await page.goto('/chat');
    await expect(page.getByTestId('onboarding-dialog')).toBeHidden();

    await page.request.put('/api/settings', { data: { hasOnboarded: false } });
    await page.goto('/chat');
    const dialog = page.getByTestId('onboarding-dialog');
    await expect(dialog).toBeVisible();
    await page.getByTestId('ob-skip').click();
    await expect(dialog).toBeHidden();
    await expect.poll(async () => (await readSettings(page)).hasOnboarded).toBe(true);

    await page.goto('/settings');
    await waitForHydrated(page);
    await expect(page.getByTestId('settings-simple')).toBeVisible();
    for (const card of ['ai', 'voice', 'pet', 'identity', 'memory', 'data']) {
      await expect(page.getByTestId(`simple-card-${card}`)).toBeVisible();
    }
  });

  test('普通设置直达关于：重放向导、Ctrl+/ 快捷键与帮助中心可达', async ({ page, request }) => {
    await resetE2eData(request, { settingsMode: 'simple' });
    await page.goto('/settings');
    await waitForHydrated(page);
    await page.getByTestId('simple-data-about').click();

    const dialog = page.getByTestId('onboarding-dialog');
    await expect(page.getByTestId('about-replay-wizard')).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('about-replay-wizard').click();
    await expect(dialog).toBeVisible();
    await page.getByTestId('ob-skip').click();
    await expect(dialog).toBeHidden();

    await page.keyboard.press('Control+/');
    const overlay = page.getByTestId('shortcuts-overlay');
    await expect(overlay).toBeVisible();
    await expect(overlay.getByText('Ctrl + K')).toBeVisible();
    // scopeNote 说明文案也含「Ctrl + Alt + Esc」：精确匹配 kbd 键位项，避免 strict mode 命中两处
    await expect(overlay.getByText('Ctrl + Alt + Esc', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(overlay).toBeHidden();

    await page.getByTestId('about-help').click();
    await expect(page).toHaveURL(/#help-center$/);
    const help = page.getByTestId('help-center');
    await expect(help).toBeVisible();
    await expect(help.locator('article')).toHaveCount(10);
    await expect(page.getByTestId('help-item-ollama')).toContainText('11434');
    await expect(page.getByTestId('help-item-shortcuts')).toContainText('Ctrl + K');
  });
});
