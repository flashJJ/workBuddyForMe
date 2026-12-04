import { expect, test, type Page } from '@playwright/test';
import { resetE2eData } from './reset';
import { pauseStageScript, waitForHydrated } from './utils';

/**
 * v6.14 M2：五人构图与会话清理 E2E（发布硬验收的自动化部分）。
 *
 * 剧本由 /api/testing/pet-journal 注入（WBFM_MOCK_AI=1），3 常驻 + 2 客串：
 * - 构图：5 个 stage-actor、面板列出客串；
 * - 会话：__stageDebug.session 记录场景组/骨相/缩放裁决；
 * - 清理：重播不残留、打断后 claims 为空、退出后 debug 卸载。
 */

const SCENE_ID = 'show.e2e.quintet';

const QUINTET = {
  id: SCENE_ID,
  schemaVersion: 2,
  triggers: [],
  priority: 2,
  cooldownMs: 180_000,
  interrupt: 'all',
  cast: ['actor:xuetuan', 'actor:rankaluli', 'actor:feibi', 'guest:neighbor', 'guest:courier'],
  guests: [
    {
      id: 'neighbor',
      model: 'vrm:builtin:feibi',
      name: '邻居',
      entranceAt: 1000,
      exitAt: 95_000,
    },
    {
      id: 'courier',
      model: 'vrm:builtin:rankaluli',
      name: '快递员',
      entranceAt: 2000,
      exitAt: 95_000,
    },
  ],
  /**
   * 时间轴刻意拉开：CI 软件渲染下点击/断言可能耗掉几十秒，
   * 句与句、道具与缩放之间留大间隔，断言窗口才不会被时钟走完。
   * 第 1/2/3/4 句分别在 1s / 8s / 40s / 55s，道具 60s、缩放回 1 在 72s，收场 ~102s。
   */
  beats: [
    { at: 0, cue: { kind: 'look', target: 'camera' } },
    { at: 0, cue: { kind: 'expression', tag: 'joy', holdMs: 2000 } },
    { at: 1000, cue: { kind: 'line', pool: 'ambient' } },
    { at: 2000, cue: { kind: 'scene', scene: 'scene.desk-work', action: 'show' } },
    { at: 5000, cue: { kind: 'motion', motion: 'motion.clap' } },
    { at: 6500, cue: { kind: 'scale', to: 1.2, durationMs: 800 } },
    { at: 8000, cue: { kind: 'line', pool: 'head-tap', actor: 'guest:neighbor' } },
    { at: 40_000, cue: { kind: 'line', pool: 'work-rest', actor: 'guest:courier' } },
    { at: 55_000, cue: { kind: 'line', pool: 'ambient' } },
    { at: 60_000, cue: { kind: 'prop', prop: 'teacup', action: 'attach' } },
    { at: 66_000, cue: { kind: 'prop', prop: 'teacup', action: 'detach' } },
    { at: 72_000, cue: { kind: 'scale', to: 1, durationMs: 800 } },
    { at: 74_000, cue: { kind: 'scene', scene: 'scene.desk-work', action: 'hide' } },
    { at: 100_000, cue: { kind: 'wait', ms: 2000 } },
  ],
};

type SessionSnapshot = {
  sceneId: string | null;
  claims: { key: string; payload?: unknown }[];
  entries: unknown[];
};

async function openQuintet(page: Page): Promise<void> {
  // CI 的 E2E 跑生产构建（next start），__stageDebug 默认不挂载；
  // 这里在页面初始化前显式 opt-in，仅用于读取只读会话快照。
  await page.addInitScript(() => {
    (window as unknown as { __WBFM_E2E__?: boolean }).__WBFM_E2E__ = true;
  });
  await page.goto(`/stage?stage=script&scene=${encodeURIComponent(SCENE_ID)}`);
  await waitForHydrated(page);
  await expect(page.getByTestId('stage-root')).toHaveAttribute('data-mode', 'script');
}

function sessionOf(page: Page): Promise<SessionSnapshot | undefined> {
  return page.evaluate(
    () =>
      (window as unknown as { __stageDebug?: { session: SessionSnapshot } }).__stageDebug
        ?.session,
  );
}

test.beforeAll(async ({ request }) => {
  await resetE2eData(request);
  await request.put('/api/settings', { data: { hasOnboarded: true } });
  await request.get('/chat');
  const seeded = await request.post('/api/testing/pet-journal', {
    data: { sceneId: SCENE_ID, title: '五人构图', scene: QUINTET },
  });
  expect(seeded.ok()).toBe(true);
});

test.describe.serial('v6.14 M2 五人构图与会话清理', () => {
  test('五人同台、缩放与场景组裁决可见，重播不残留', async ({ page }) => {
    test.setTimeout(300_000);
    await openQuintet(page);

    // 3 常驻 + 2 客串
    await expect(page.locator('[data-testid^="stage-actor-"]')).toHaveCount(5, {
      timeout: 180_000,
    });
    await expect(page.getByTestId('stage-actor-guest1')).toBeVisible();
    await expect(page.getByTestId('stage-actor-guest2')).toBeVisible();

    const status = page.getByTestId('stage-script-status');
    // 只要求「已开演」，不绑定具体第几句：CI 慢帧下某一句话的展示窗口可能被跳过
    await expect(status).toContainText(/第 [1-4]\/4 句/, { timeout: 120_000 });
    // 等到缩放裁决真正落到会话（6.5s 的 scale cue），说明场景组/骨相/缩放都已提交
    await expect
      .poll(async () => ((await sessionOf(page))?.claims ?? []).some((c) => c.key === 'scale:center'), {
        timeout: 60_000,
      })
      .toBe(true);

    // 暂停：收场（~102s）会走 session.end 清空 claims，而 72s 还会把缩放收回 1；
    // CI 软件渲染下断言耗时不可控，先把时钟钉住，claims 才稳定在断言窗口内
    await pauseStageScript(page);

    await page.getByTestId('stage-session-panel').locator('summary').click();
    await expect(page.getByTestId('stage-session-panel')).toContainText('邻居');
    await expect(page.getByTestId('stage-session-panel')).toContainText('快递员');

    const snapshot = await sessionOf(page);
    expect(snapshot?.sceneId).toBe(SCENE_ID);
    const keys = (snapshot?.claims ?? []).map((claim) => claim.key);
    expect(keys).toEqual(expect.arrayContaining(['scene:center', 'body:upperBody', 'scale:center']));
    const scale = snapshot?.claims.find((claim) => claim.key === 'scale:center');
    expect(scale?.payload).toMatchObject({ to: 1.2 });

    // 重播：会话先清空再开演，不残留上一轮道具/场景组
    await page.getByTestId('stage-script-replay').click();
    await expect(status).toContainText('第 1/4 句', { timeout: 15_000 });
    // 重播后立刻暂停，避免时钟走到 60s 的道具 cue 又把 prop 挂上
    await pauseStageScript(page);
    const replayKeys = ((await sessionOf(page))?.claims ?? []).map((claim) => claim.key);
    expect(replayKeys).not.toContain('prop:center');
  });

  test('打断后 claims 清空，退出后 debug 卸载', async ({ page }) => {
    test.setTimeout(300_000);
    await openQuintet(page);
    // 推进到第 3 句之后即算「演出进行中」；不卡死某一句的展示窗口
    const indexOf = (text: string | null): number =>
      Number(/第 (\d+)\/\d+ 句/.exec(text ?? '')?.[1] ?? 0);
    await expect
      .poll(async () => indexOf(await page.getByTestId('stage-script-status').textContent()), {
        timeout: 180_000,
      })
      .toBeGreaterThanOrEqual(3);
    await pauseStageScript(page);

    const before = await sessionOf(page);
    expect((before?.claims ?? []).length).toBeGreaterThan(0);

    // 打断：切回自由舞台，剧本卸载按 interrupt 清理
    await page.goto('/stage');
    await waitForHydrated(page);
    await expect
      .poll(async () => (await sessionOf(page))?.claims.length ?? -1, { timeout: 30_000 })
      .toBe(0);

    // 退出：回到聊天页后 __stageDebug 卸载
    await openQuintet(page);
    await expect(page.getByTestId('stage-script-status')).toBeVisible();
    await page.getByRole('button', { name: '退出剧场' }).click();
    await expect(page).toHaveURL(/\/chat$/, { timeout: 120_000 });
    const debug = await page.evaluate(
      () => (window as unknown as { __stageDebug?: unknown }).__stageDebug,
    );
    expect(debug).toBeUndefined();
  });
});