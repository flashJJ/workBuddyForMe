import { expect, type Locator, type Page } from '@playwright/test';

/**
 * 等待整页水合完成（AppProviders 的 HydrationMarker 在根被动 effect 中置位）。
 *
 * 慢机/CI 高负载下，SSR 内容早已可见但 React 事件尚未附着，立刻点击会成为
 * 无响应的「死点击」（对话框永不打开，后续 fill 超时）。任何首屏即交互的
 * 用例在 goto 之后都应先等待该标记。
 */
export async function waitForHydrated(page: Page): Promise<void> {
  await page.waitForSelector('html[data-hydrated="1"]', { timeout: 15_000 });
  // Next 15 流式渲染：路由级 loading 边界的段内容可能晚于根水合到达。
  // 切换窗口内隐藏段（div[hidden][id^="S:"]）与已挂载副本会同时存在，
  // strict mode 的 getByTestId 会命中两个节点（如 run-report-page）。
  // 等所有段容器清空，确保页面只剩一份已挂载的 DOM。
  // CI 软件渲染下 /stage 首载（VRM + 流式段）可能超过 15s，单独放宽此段等待。
  await page.waitForFunction(
    () =>
      Array.from(document.querySelectorAll('div[hidden][id^="S:"]')).every(
        (segment) => segment.childElementCount === 0,
      ),
    undefined,
    { timeout: 45_000 },
  );
}

/**
 * 等待页面异步数据基本稳定。
 *
 * 不能直接 `waitForLoadState('networkidle')`：/chat 等页面会持有长效 SSE
 * （`/api/work-signals/stream`），连接一直不结束，networkidle 永远不满足（a11y / 响应式
 * 用例因此整例 120s 超时）。这里最多等 `timeoutMs`：无 SSE 的页面仍按 500ms 静默提前返回，
 * 有 SSE 的页面等待上限后放行，由后续具体断言等待内容。
 */
export async function waitForNetworkSettled(page: Page, timeoutMs = 3_000): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: timeoutMs }).catch(() => {
    // 长效 SSE/轮询保持连接：不视为失败
  });
}

/**
 * v2.3：下拉统一为 Radix 版 `SimpleSelect`（按钮触发器 + listbox），页面上**已不存在原生
 * `<select>`**，旧写法 `locator.selectOption()` 会报「Element is not a <select> element」。
 * 统一改用本组 helper：点触发器 → 在 listbox 中操作。
 */

/**
 * v2.16：设置页按分组可见区触发查询（锚点固定存在，面板数据按需到达）。
 * 断言分组内数据 / 与默认隐藏控件交互前，先把该分组锚点滚入视口；
 * 仅调整等待方式，不改产品结构与文案。
 *
 * 分组 id 必须与 `apps/web/src/lib/settings/catalog.ts` 的 SETTINGS_SECTIONS 保持一致；
 * v3.0 起旧的 dialog 分组已拆分为 avatar / motion / voice / emotion / events。
 */
export async function revealSettingsSection(
  page: Page,
  section:
    | 'base'
    | 'appearance'
    | 'avatar'
    | 'motion'
    | 'voice'
    | 'music'
    | 'emotion'
    | 'events'
    | 'tools'
    | 'agents'
    | 'data'
    | 'about',
): Promise<void> {
  // 先等整页水合：SSR 的锚点会在水合时被替换，直接 scroll 可能命中已脱离 DOM 的旧节点。
  await waitForHydrated(page);
  // 可见区门控会在滚动时触发一次状态更新，锚点可能短暂重挂载；重试到滚动成功。
  // 同时确认分组面板已真正挂载（SettingsSectionGate 依赖 IntersectionObserver 回调）：
  // 只滚锚点可能在 IO 观察建立前错过触发，i18n 用例实测首跑 120s 找不到 #language-preference、
  // 重试才通过；挂载标记由门控组件输出（data-mounted），滚动后未挂载就再滚一次。
  await expect(async () => {
    await page.locator(`#setting-${section}`).scrollIntoViewIfNeeded({ timeout: 10_000 });
    await expect(
      page.locator(`[data-testid="settings-section-body-${section}"][data-mounted="true"]`),
    ).toHaveCount(1, { timeout: 5_000 });
  }).toPass({ timeout: 30_000 });
}

/**
 * 舞台剧本模式：暂停并把时钟钉住（等定位断言时演出状态不再推进）。
 *
 * 逐句渲染会重挂载工具栏，CI 软件渲染下点击偶发被吞；这里用 toPass 重试
 * 「点击暂停 + 按钮变继续」，已暂停时直接通过。收场会清空会话 claims，
 * 断言剧会话状态前先调用本函数，避免断言窗口被时钟走完。
 */
export async function pauseStageScript(page: Page): Promise<void> {
  const toggle = page.getByTestId('stage-script-toggle');
  await expect(async () => {
    if ((await toggle.textContent())?.trim() === '暂停') await toggle.click();
    await expect(toggle).toHaveText('继续', { timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
}

/**
 * 按可访问名选择选项（等价于旧的 `selectOption({ label })`）。
 *
 * 取 `.first()` 对齐原生 select 语义：不同供应商可能注册同名模型
 * （如「mock-chat（mock-chat）」出现两次），原生按 label 取首个匹配，
 * 而 Radix 严格模式会因多元素命中直接报错。
 */
export async function chooseOption(
  page: Page,
  trigger: Locator,
  name: string | RegExp,
): Promise<void> {
  await trigger.click();
  await page.getByRole('option', { name }).first().click();
}

/** 按序号选择（等价于旧的 `selectOption({ index })`） */
export async function chooseOptionByIndex(page: Page, trigger: Locator, index: number): Promise<void> {
  await trigger.click();
  await page.getByRole('option').nth(index).click();
}

/** 读取全部选项文本（等价于旧的 `locator('option').allInnerTexts()`）：打开后读取，随即关闭 */
export async function optionTexts(page: Page, trigger: Locator): Promise<string[]> {
  await trigger.click();
  const texts = await page.getByRole('option').allInnerTexts();
  await page.keyboard.press('Escape');
  return texts;
}

/** 读取触发器当前展示的选中项文本（等价于旧的 `select.inputValue()` 的「读当前值」用途） */
export async function selectedText(trigger: Locator): Promise<string> {
  return (await trigger.innerText()).trim();
}
