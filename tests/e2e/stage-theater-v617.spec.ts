import { expect, test, type Page } from '@playwright/test';
import { chooseOption, waitForHydrated } from './utils';

import { resetE2eData } from './reset';

// 文件级隔离：从「刚安装」状态开始（见 reset.ts）
test.beforeAll(async ({ request }) => {
  await resetE2eData(request);
  await request.put('/api/settings', { data: { hasOnboarded: true } });
});

/** 4 集内置剧本：标题（下拉展示）与首句台词（对话框断言） */
const EPISODES = [
  {
    id: 'late-tea-break',
    title: '摸鱼小剧场 · 深夜茶歇',
    first: '今天也没干什么正事……就摸了一会儿鱼。',
  },
  {
    id: 'morning-drill',
    title: '摸鱼小剧场 · 清晨拉练',
    first: '闹钟响了三遍，我才刚从被子里爬出来。',
  },
  {
    id: 'proposal-night',
    title: '办公室小剧场 · 提案夜',
    first: '明天就要提案了，我连开场白都还没背熟。',
  },
  {
    id: 'rainy-wait',
    title: '雨夜小剧场 · 等伞',
    first: '雨一直没停，站台的广播也安静了。',
  },
];

async function openTheater(page: Page): Promise<void> {
  await page.goto('/stage?stage=play');
  await waitForHydrated(page);
  await expect(page.getByTestId('stage-root')).toBeVisible();
  await expect(page.getByTestId('stage-root')).toHaveAttribute('data-mode', 'theater');
  // 三席 VRM 就绪前幕布遮罩常驻；CI 软件渲染下首载较慢
  await expect(page.getByTestId('theater-loading-curtain')).toBeHidden({ timeout: 180_000 });
}

/** 控制栏空闲会淡出，交互前先移动鼠标唤醒 */
async function showChrome(page: Page): Promise<void> {
  await page.mouse.move(40, 40);
  await page.mouse.move(60, 60);
}

/** 暂停剧场时间线（已暂停则直接通过），避免断言窗口被自动推进 */
async function pauseTheater(page: Page): Promise<void> {
  await showChrome(page);
  const toggle = page.getByTestId('stage-theater-toggle');
  await expect(async () => {
    if ((await toggle.textContent())?.trim() === '暂停') await toggle.click();
    await expect(toggle).toHaveText('继续', { timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
}

async function selectEpisode(page: Page, title: string): Promise<void> {
  await showChrome(page);
  await chooseOption(page, page.getByTestId('stage-theater-episode'), title);
  await expect(page.getByTestId('stage-theater-episode')).toHaveText(title);
}

/** 先把进度钉回首句再暂停，保证断言不被时钟推进影响 */
async function restartAndPause(page: Page): Promise<void> {
  // 先暂停再重播：重播会重新计时，暂停紧随其后，避免慢渲染下首句被自动推进
  await pauseTheater(page);
  await showChrome(page);
  const toggle = page.getByTestId('stage-theater-toggle');
  // 用 dispatchEvent 跳过可操作性等待（慢渲染下稳定等待可能超过一句时长），
  // 并等按钮文案变为「暂停」再点，避免误判为已暂停。
  await page.getByTestId('stage-theater-restart').dispatchEvent('click');
  await expect(toggle).toHaveText('暂停', { timeout: 10_000 });
  await toggle.dispatchEvent('click');
  await expect(toggle).toHaveText('继续', { timeout: 3_000 });
}

test.describe.serial('v6.17 小剧场剧集切换', () => {
  test('4 集均可选，切集后从首句开演', async ({ page }) => {
    test.setTimeout(300_000);
    await openTheater(page);

    for (const episode of EPISODES) {
      await selectEpisode(page, episode.title);
      await restartAndPause(page);

      await expect(page.getByTestId('stage-theater-badge')).toContainText('第 1/6 句');
      await expect(page.getByTestId('stage-dialog')).toContainText(episode.first);
    }
  });

  test('第 3 句后进入第二幕，角标显示新幕名', async ({ page }) => {
    test.setTimeout(300_000);
    await openTheater(page);

    await selectEpisode(page, '办公室小剧场 · 提案夜');
    await restartAndPause(page);
    await expect(page.getByTestId('stage-theater-badge')).toContainText('排练 · 第 1/6 句');

    const badge = page.getByTestId('stage-theater-badge');
    for (let target = 2; target <= 4; target += 1) {
      await expect(async () => {
        const text = await badge.textContent();
        const current = Number(/第 (\d+)\//.exec(text ?? '')?.[1] ?? 0);
        if (current < target) await page.getByTestId('stage-theater-next').click();
        await expect(badge).toContainText(`第 ${target}/6 句`, { timeout: 3_000 });
      }).toPass({ timeout: 15_000 });
    }
    await expect(badge).toContainText('上台 · 第 4/6 句');
  });
});
