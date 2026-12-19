import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import {
  activateWindow,
  closeWindow,
  minimizeWindow,
  moveWindow,
  prepareNotepadWindow,
} from './helpers/native-window';
import {
  actionStep,
  launchPackagedWorkbench,
  type PackagedWorkbench,
} from './helpers/packaged-harness';

/**
 * v7.10 Task 7 / AC-3 真机目标复核补证（打包/托管链路，受控脚本模型）：
 * - DPI/副屏：副屏负坐标、非 1.0 缩放的窗口观察（verified）→ HITL → window_focus 绑定登记目标并验证 matched；
 * - 目标失效：观察后窗口被最小化/移动/关闭 → 执行前只读复核失败、零派发、零票据核销。
 */
let wb: PackagedWorkbench;

test.beforeAll(async () => {
  wb = await launchPackagedWorkbench({
    dataPrefix: 'wbfm-v710-recheck',
    providerName: 'v710-e2e-recheck-planner',
    assistantName: 'v710 recheck 任务助手',
    conversationTitle: 'v7.10 目标复核 E2E',
    apiKey: 'sk-v710-recheck',
  });
});

test.afterAll(async () => {
  await wb?.close();
});

function desktopAction(step: { resultJson: string } | undefined): Record<string, unknown> {
  if (!step) throw new Error('未找到目标步骤');
  return (JSON.parse(step.resultJson) as { desktopAction: Record<string, unknown> }).desktopAction;
}

interface WindowRow {
  handle: string;
  title: string;
  isForeground: boolean;
  isMinimized?: boolean;
  rect: { x: number; y: number; width: number; height: number };
}

interface DisplayRow {
  displayId: string;
  boundsPhysical: { x: number; y: number; width: number; height: number };
  scaleFactor: number;
}

async function listDisplays(): Promise<DisplayRow[]> {
  const res = await wb.channelPost('/displays/list', {});
  return (res.json as { displays: DisplayRow[] }).displays;
}

async function listWindows(): Promise<WindowRow[]> {
  const res = await wb.channelPost('/windows/list', {});
  return (res.json as { windows: WindowRow[] }).windows;
}

async function waitWindows(
  predicate: (rows: WindowRow[]) => boolean,
  timeoutMs = 6_000,
): Promise<WindowRow[]> {
  const deadline = Date.now() + timeoutMs;
  let rows: WindowRow[] = [];
  while (Date.now() < deadline) {
    rows = await listWindows();
    if (predicate(rows)) return rows;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return rows;
}

/** 观察步截图会恢复并聚焦主窗口；在 planner 返回 desktop_observe 决策前重新把目标窗口置前 */
async function focusTargetForeground(handle: string, targetTitle: string): Promise<void> {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    await activateWindow(handle);
    await new Promise((resolve) => setTimeout(resolve, 250));
    const row = (await listWindows()).find((item) => item.title.includes(targetTitle));
    if (row?.isForeground && row.isMinimized !== true) return;
  }
  throw new Error(`目标窗口未在前台：${targetTitle}`);
}

test('TR-3.3 真机 DPI/副屏：副屏负坐标窗口观察→window_focus 绑定已验证目标并前台验证 matched', async () => {
  test.setTimeout(180_000);
  const displays = await listDisplays();
  const secondary = displays.find((item) => item.boundsPhysical.x < 0);
  test.skip(!secondary, '需要带负坐标副屏的多显示器环境');
  const file = path.join(wb.fileDir, 'v710-e2e-secondary-1.txt');
  writeFileSync(file, 'secondary-display', 'utf8');
  const sec = secondary!.boundsPhysical;
  const { handle } = await prepareNotepadWindow(file, {
    x: sec.x + 120,
    y: sec.y + 120,
    width: Math.min(800, sec.width - 240),
    height: Math.min(600, sec.height - 240),
  });
  const targetTitle = 'v710-e2e-secondary-1.txt';
  type PreWindow = WindowRow & {
    spatialRect: { space: string; displayId?: string; scaleFactor?: number; x: number };
  };
  let preWin: PreWindow | undefined;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    await activateWindow(handle);
    await new Promise((resolve) => setTimeout(resolve, 250));
    const preCheck = await wb.channelPost('/windows/list', {});
    const preRows = (preCheck.json as { windows: PreWindow[] }).windows;
    preWin = preRows.find((item) => item.title.includes(targetTitle));
    if (preWin?.isForeground && preWin.rect.x < -1000) break;
  }
  expect(preWin?.isForeground, JSON.stringify(preWin)).toBe(true);
  expect(preWin!.rect.x).toBeLessThan(-1000);
  expect(preWin!.spatialRect).toMatchObject({
    space: 'physicalGlobal', displayId: secondary!.displayId, scaleFactor: secondary!.scaleFactor,
  });
  expect(preWin!.spatialRect.x).toBeLessThan(0);
  expect(preWin!.rect.width).toBeLessThanOrEqual(sec.width);
  expect(preWin!.rect.x).toBeGreaterThanOrEqual(sec.x);

  const { detail, approvals } = await wb.runTask(
    '聚焦副屏测试文件窗口 [v710task:secondary-focus]',
    'secondary-focus',
    [
      {
        action: 'tool', tool: 'desktop_observe',
        args: { target: 'window', titleQuery: targetTitle, ttlMs: 30_000 },
        reason: '只读观察副屏窗口目标',
        beforeRespond: () => focusTargetForeground(handle, targetTitle),
      },
      { action: 'tool', tool: 'window_focus', args: { title: targetTitle }, reason: '聚焦副屏目标窗口' },
      { action: 'done', message: '已聚焦副屏窗口', reason: '目标窗口已确认' },
    ],
  );
  expect(detail.run.status, JSON.stringify(detail.steps)).toBe('completed');
  expect(approvals).toHaveLength(1);
  const obsStep = actionStep(detail, 'desktop_observe');
  expect(obsStep?.status, JSON.stringify(obsStep)).toBe('completed');
  expect(obsStep?.resultJson ?? '', JSON.stringify(obsStep)).toContain('只读观察成功：window（verified');
  const focusStep = actionStep(detail, 'window_focus');
  expect(focusStep?.status, JSON.stringify(focusStep)).toBe('completed');
  const focusAction = desktopAction(focusStep) as {
    outcome: string; dispatched: boolean; observationGeneration: number;
    verification: { status: string };
    actionRequest: { target: { targetId: string; generation: number; source: string } };
  };
  expect(focusAction).toMatchObject({
    outcome: 'succeeded',
    dispatched: true,
    observationGeneration: 1,
    verification: { status: 'matched' },
    actionRequest: { target: { targetId: expect.stringMatching(/^window:\d+$/), generation: 1, source: 'uia' } },
  });
  const win = (await listWindows()).find((item) => item.title.includes(targetTitle));
  expect(win).toBeTruthy();
  expect(win!.rect.x).toBeLessThan(-1000);
  expect(win!.isForeground).toBe(true);
  await closeWindow(handle);
});

test('TR-3.1 真机目标失效：观察后窗口最小化/移动/关闭 → window_focus 复核失败且零派发零核销', async () => {
  test.setTimeout(300_000);
  const file = path.join(wb.fileDir, `v710-e2e-invalid-${Date.now()}.txt`);
  writeFileSync(file, 'invalid-target', 'utf8');
  const targetTitle = path.basename(file);
  const { handle } = await prepareNotepadWindow(file);
  try {
    const activateForeground = async (): Promise<WindowRow> => {
      let row: WindowRow | undefined;
      for (let attempt = 0; attempt < 12; attempt += 1) {
        await activateWindow(handle);
        await new Promise((resolve) => setTimeout(resolve, 250));
        row = (await listWindows()).find((item) => item.title.includes(targetTitle));
        if (row?.isForeground && row.isMinimized !== true) break;
      }
      expect(row?.isForeground, JSON.stringify(row)).toBe(true);
      return row!;
    };

    const displays = await listDisplays();
    let movedRect: WindowRow['rect'] | null = null;
    const mutateByMode: Record<string, (row: WindowRow) => Promise<void>> = {
      minimized: async () => {
        await minimizeWindow(handle);
        const rows = await waitWindows((items) =>
          items.some((item) => item.handle === handle && item.isMinimized === true));
        expect(rows.find((item) => item.handle === handle)?.isMinimized).toBe(true);
      },
      moved: async (row) => {
        const center = { x: row.rect.x + row.rect.width / 2, y: row.rect.y + row.rect.height / 2 };
        const display = displays.find((item) => {
          const b = item.boundsPhysical;
          return center.x >= b.x && center.x <= b.x + b.width
            && center.y >= b.y && center.y <= b.y + b.height;
        }) ?? displays[0]!;
        const b = display.boundsPhysical;
        const dx = row.rect.x + row.rect.width + 120 <= b.x + b.width ? 120 : -120;
        const dy = row.rect.y + row.rect.height + 80 <= b.y + b.height ? 80 : -80;
        await moveWindow(handle, row.rect.x + dx, row.rect.y + dy, row.rect.width, row.rect.height);
        const rows = await waitWindows((items) =>
          items.some((item) => item.handle === handle && item.rect.x !== row.rect.x));
        const moved = rows.find((item) => item.handle === handle);
        expect(moved?.rect.x).not.toBe(row.rect.x);
        movedRect = moved!.rect;
      },
      closed: async () => {
        await closeWindow(handle);
        const rows = await waitWindows((items) => items.every((item) => item.handle !== handle));
        expect(rows.some((item) => item.handle === handle)).toBe(false);
      },
    };
    const expectedReasons: Record<string, string> = {
      minimized: 'WINDOW_MINIMIZED',
      moved: 'TARGET_RECT_CHANGED',
      closed: 'WINDOW_NOT_AVAILABLE',
    };
    for (const mode of ['minimized', 'moved', 'closed'] as const) {
      const before = await activateForeground();
      const scriptKey = `invalidate-${mode}`;
      const { detail } = await wb.runTask(
        `目标失效负例 ${mode} [v710task:${scriptKey}]`,
        scriptKey,
        [
          {
            action: 'tool', tool: 'desktop_observe',
            args: { target: 'window', titleQuery: targetTitle, ttlMs: 30_000 },
            reason: '只读观察目标窗口',
            beforeRespond: async () => {
              await activateForeground();
            },
          },
          {
            action: 'tool', tool: 'window_focus', args: { title: targetTitle }, reason: '目标状态变化后聚焦',
            beforeRespond: () => mutateByMode[mode]!(before),
          },
          { action: 'done', message: '目标失效负例结束', reason: '未派发写操作' },
        ],
      );
      const obsStep = actionStep(detail, 'desktop_observe');
      expect(obsStep?.status, `${mode}:${JSON.stringify(obsStep)}`).toBe('completed');
      expect(obsStep?.resultJson ?? '', `${mode}:${JSON.stringify(obsStep)}`).toContain('只读观察成功：window（verified');
      const focusStep = actionStep(detail, 'window_focus');
      expect(focusStep?.status, `${mode}:${JSON.stringify(focusStep)}`).toBe('failed');
      expect(focusStep?.resultJson ?? '', `${mode}:${JSON.stringify(focusStep)}`).toContain('desktop_target_recheck_failed');
      expect(focusStep?.resultJson ?? '', `${mode}:${JSON.stringify(focusStep)}`).toContain(expectedReasons[mode]!);
      const focusAction = desktopAction(focusStep) as {
        outcome: string; dispatched: boolean;
        actionRequest: { target: { targetId: string; generation: number; source: string } };
      };
      expect(focusAction).toMatchObject({
        outcome: 'denied', dispatched: false,
        actionRequest: { target: { targetId: expect.stringMatching(/^window:\d+$/), source: 'uia' } },
      });
      expect(focusAction.actionRequest.target.generation).toBeGreaterThanOrEqual(1);
      expect((await wb.auditEvents(detail.run.id))
        .some((item) => item.kind === 'action_ticket_redeemed' && item.tool === '/windows/focus')).toBe(false);
      const afterRows = await listWindows();
      const after = afterRows.find((item) => item.handle === handle);
      if (mode === 'minimized') expect(after?.isMinimized).toBe(true);
      if (mode === 'moved') expect(after?.rect).toEqual(movedRect);
      if (mode === 'closed') expect(after).toBeUndefined();
    }
  } finally {
    await closeWindow(handle).catch(() => undefined);
  }
});
