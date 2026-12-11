/**
 * CDP 验收选窗硬门禁：角色只接受主进程 app:get-window-role 的回答。
 * 不按 URL、标题、尺寸或 pages()[0] 猜测，也不提供导航/关闭能力。
 */

export const WINDOW_ROLES = new Set(['main', 'pet', 'pet-chat', 'stage', 'unknown']);

/** 错误/报告只保留 origin 与 pathname，query 可能含 OBS token 或会议信息 */
export function sanitizeWindowUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    return `${url.origin}${url.pathname}`;
  } catch {
    return String(rawUrl ?? '').slice(0, 180);
  }
}

export async function readWindowIdentity(page) {
  const url = page.url();
  try {
    const identity = await page.evaluate(async () => {
      if (!window.wbfm?.appWindow?.getRole) return { role: 'unknown', roleSupported: false };
      const role = await window.wbfm.appWindow.getRole();
      return { role, roleSupported: true };
    });
    const viewport = await page.evaluate(() => ({
      innerWidth,
      innerHeight,
      titlebar: Boolean(document.querySelector('[data-testid="pet-chat-title-bar"]')),
    })).catch(() => ({ innerWidth: null, innerHeight: null, titlebar: false }));
    return { url, ...identity, ...viewport };
  } catch (error) {
    return {
      url,
      role: 'unknown',
      roleSupported: false,
      error: String(error).slice(0, 240),
      innerWidth: null,
      innerHeight: null,
      titlebar: false,
    };
  }
}

export async function listWindowIdentities(browser) {
  const pages = browser.contexts().flatMap((context) => context.pages());
  return Promise.all(pages.map(async (page) => ({ page, ...await readWindowIdentity(page) })));
}

export function formatWindowIdentities(windows) {
  return windows.map((win, index) => ({
    index,
    role: win.role,
    roleSupported: win.roleSupported,
    url: sanitizeWindowUrl(win.url),
    viewport: win.innerWidth == null ? null : [win.innerWidth, win.innerHeight],
  }));
}

/** 允许预期内尚未创建的角色（如桌宠），但多个同角色窗口仍必须停止 */
export function findOptionalUniqueWindow(windows, role) {
  const matches = windows.filter((win) => win.role === role);
  if (matches.length <= 1) return matches[0] ?? null;
  const detail = JSON.stringify(formatWindowIdentities(windows));
  throw new Error(`CDP 找到 ${matches.length} 个 ${role} 窗口；请先明确目标，禁止猜测。当前 targets: ${detail}`);
}

/** 同一角色必须恰好一个；零个或多个都停止，避免误选旧舞台或重复主窗 */
export function findUniqueWindow(windows, role) {
  const match = findOptionalUniqueWindow(windows, role);
  if (match) return match;
  const detail = JSON.stringify(formatWindowIdentities(windows));
  throw new Error(`CDP 未找到唯一 ${role} 窗口；禁止回退 pages()[0]。当前 targets: ${detail}`);
}

export async function requireUniqueWindow(browser, role) {
  const windows = await listWindowIdentities(browser);
  const match = findUniqueWindow(windows, role);
  return { page: match.page, window: match, windows };
}
