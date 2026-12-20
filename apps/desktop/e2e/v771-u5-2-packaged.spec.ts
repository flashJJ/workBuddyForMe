import { expect, test } from '@playwright/test';
import {
  actionStep,
  launchPackagedWorkbench,
  type PackagedWorkbench,
} from './helpers/packaged-harness';

/**
 * v7.71 U5-2：打包/托管链路回归（不得以 mock/单测替代）。
 * - 真实打包 exe + 托管 fork + 真实 web 容器装配（wireDesktopPerformance）；
 * - 拒绝写路径保持零副作用/零核销/零回传，并验证既有 v7.10 审计 outcome 仅追加最小不透明演出关联；
 * - 不新增任何写路由/写入口/凭证输出；感知与结果表达只走既有非写链路。
 */
let wb: PackagedWorkbench;

test.beforeAll(async () => {
  wb = await launchPackagedWorkbench({
    dataPrefix: 'wbfm-v771-u52',
    providerName: 'v771-u52-e2e-planner',
    assistantName: 'v771 u52 任务助手',
    conversationTitle: 'v7.71 U5-2 打包链路回归',
    apiKey: 'sk-v771-u52',
  });
});

test.afterAll(async () => {
  await wb?.close();
});

function desktopAction(step: { resultJson: string } | undefined): Record<string, unknown> {
  if (!step) throw new Error('未找到目标步骤');
  return (JSON.parse(step.resultJson) as { desktopAction: Record<string, unknown> }).desktopAction;
}

test('U5-2 打包链路：目标缺失写被拒且零副作用；审计仅追加不透明 perf 关联', async () => {
  test.setTimeout(240_000);
  const before = wb.planner.collected().length;
  const { detail } = await wb.runTask(
    '点击未观察目标验证 U5-2 打包闭环 [v710task:u52-missing]',
    'u52-missing',
    [
      { action: 'tool', tool: 'browser_open', args: { url: wb.planner.pageUrl }, reason: '打开测试页' },
      { action: 'tool', tool: 'browser_observe', args: { maxElements: 80 }, reason: '只读观察页面' },
      { action: 'tool', tool: 'browser_click', args: { text: '不存在的按钮' }, reason: '未观察目标负例' },
      { action: 'done', message: 'U5-2 负例结束', reason: '目标缺失不执行' },
    ],
  );
  const clickStep = actionStep(detail, 'browser_click');
  expect(clickStep?.status, JSON.stringify(clickStep)).toBe('failed');
  expect(clickStep?.resultJson ?? '', JSON.stringify(clickStep)).toContain('TARGET_EXPIRED');
  expect(desktopAction(clickStep)).toMatchObject({ outcome: 'denied', dispatched: false });
  expect(wb.planner.collected()).toHaveLength(before);

  const events = await wb.auditEvents(detail.run.id);
  expect(events.some((item) => item.kind === 'action_ticket_redeemed' && item.tool === '/browser/click')).toBe(false);
  const denied = events.find((item) => item.kind === 'policy_denied');
  expect(denied, JSON.stringify(events)).toBeTruthy();
  expect(denied?.outcome ?? '').toMatch(
    /perfIntent:tp:[^;]+;perfActivity:ta:[^;]+;perfCall:[0-9a-f]{8}/,
  );
  const serialized = JSON.stringify(events);
  for (const forbidden of ['WBFM_TOKEN', 'Bearer', 'ticketId', 'grantId', 'ticket-test-']) {
    expect(serialized).not.toContain(forbidden);
  }
});
