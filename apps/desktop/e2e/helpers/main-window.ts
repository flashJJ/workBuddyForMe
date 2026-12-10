import type { ElectronApplication, Page } from '@playwright/test';

const POLL_MS = 150;
const DEFAULT_TIMEOUT_MS = 120_000;

function isSplashUrl(url: string): boolean {
  return url.includes('/splash/') || url.includes('splash\\index.html');
}

/** 桌宠窗与主窗共用标题；按路径排除，避免冒烟抓错窗口 */
function isPetUrl(url: string): boolean {
  try {
    return new URL(url).pathname.startsWith('/pet');
  } catch {
    return false;
  }
}

async function readRole(page: Page): Promise<string | null> {
  try {
    return await page.evaluate(async () => {
      type RoleWindow = Window & { wbfm?: { appWindow?: { getRole?: () => Promise<string> } } };
      const getRole = (window as RoleWindow).wbfm?.appWindow?.getRole;
      return getRole ? getRole() : null;
    });
  } catch {
    return null;
  }
}

/** v4.5：启动画面是第一个窗口，既有 e2e 必须按 URL 排除后再取主窗 */
export async function waitForSplashWindow(
  app: ElectronApplication,
  timeoutMs = 30_000,
): Promise<Page> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const hit = app.windows().find((page) => isSplashUrl(page.url()));
    if (hit) return hit;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  throw new Error('splash window not found');
}

export async function waitForMainWindow(
  app: ElectronApplication,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<Page> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const page of app.windows()) {
      const url = page.url();
      if (isSplashUrl(url) || isPetUrl(url)) continue;
      const role = await readRole(page);
      if (role === 'main') return page;
      if (role !== null || process.env.WBFM_E2E_ALLOW_TITLE_WINDOW_FALLBACK !== '1') continue;
      try {
        // 仅旧壳兼容模式允许标题兜底；默认宁可等待/超时，也不猜辅助窗。
        if ((await page.title()) === 'WorkBuddyForMe') return page;
      } catch {
        // 页面仍在导航
      }
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  throw new Error('main window not found');
}

export async function hasSplashWindow(app: ElectronApplication): Promise<boolean> {
  return app.windows().some((page) => isSplashUrl(page.url()));
}
