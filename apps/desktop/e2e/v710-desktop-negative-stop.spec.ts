import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import {
  actionStep,
  launchPackagedWorkbench,
  type PackagedWorkbench,
  type PendingApproval,
} from './helpers/packaged-harness';

/**
 * v7.10 Task 7：打包/托管链路负例与停止路径补证。
 * - 目标失效/同名歧义/未观察目标：不绑定、不点击、无 /collect 回传、无 /browser/click 核销；
 * - 等待审批时 POST /api/tasks/stop-all：任务 stopped、无副作用、无票据核销；
 * - 旧审批 id 不能批准新任务（404），新任务必须由自己的审批 id 放行。
 */
let wb: PackagedWorkbench;

test.beforeAll(async () => {
  wb = await launchPackagedWorkbench({
    dataPrefix: 'wbfm-v710-neg',
    providerName: 'v710-e2e-neg-planner',
    assistantName: 'v710 neg 任务助手',
    conversationTitle: 'v7.10 负例与停止 E2E',
    apiKey: 'sk-v710-neg',
  });
});

test.afterAll(async () => {
  await wb?.close();
});

function desktopAction(step: { resultJson: string } | undefined): Record<string, unknown> {
  if (!step) throw new Error('未找到目标步骤');
  return (JSON.parse(step.resultJson) as { desktopAction: Record<string, unknown> }).desktopAction;
}

async function pressEmergencyHotkey(): Promise<void> {
  const script = [
    'Add-Type @"',
    'using System;',
    'using System.Runtime.InteropServices;',
    'public static class WbfmKeys {',
    '  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);',
    '  public static void Press() {',
    '    keybd_event(0x11, 0, 0, UIntPtr.Zero);',
    '    keybd_event(0x12, 0, 0, UIntPtr.Zero);',
    '    keybd_event(0x1B, 0, 0, UIntPtr.Zero);',
    '    keybd_event(0x1B, 0, 2, UIntPtr.Zero);',
    '    keybd_event(0x12, 0, 2, UIntPtr.Zero);',
    '    keybd_event(0x11, 0, 2, UIntPtr.Zero);',
    '  }',
    '}',
    '"@',
    '[WbfmKeys]::Press()',
  ].join('\n');
  await new Promise<void>((resolve, reject) => {
    execFile('powershell', ['-NoProfile', '-Command', script], (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

test('TR-4.1 负例：同名歧义与未观察目标不触发写副作用或核销', async () => {
  test.setTimeout(240_000);
  const ambiguous = await wb.runTask('点击歧义测试页提交按钮 [v710task:neg-ambig]', 'neg-ambig', [
    { action: 'tool', tool: 'browser_open', args: { url: wb.planner.ambiguousPageUrl }, reason: '打开歧义测试页' },
    { action: 'tool', tool: 'browser_observe', args: { maxElements: 80 }, reason: '只读观察页面' },
    { action: 'tool', tool: 'browser_click', args: { text: '提交' }, reason: '同名按钮歧义' },
    { action: 'done', message: '负例结束', reason: '目标不唯一不执行' },
  ]);
  const ambigStep = actionStep(ambiguous.detail, 'browser_click');
  expect(ambigStep?.status).toBe('failed');
  expect(ambigStep?.resultJson ?? '').toContain('TARGET_EXPIRED');
  expect(desktopAction(ambigStep)).toMatchObject({ outcome: 'denied', dispatched: false });
  expect(wb.planner.collected()).toHaveLength(0);
  expect((await wb.auditEvents(ambiguous.detail.run.id))
    .some((item) => item.kind === 'action_ticket_redeemed' && item.tool === '/browser/click')).toBe(false);

  const missing = await wb.runTask('点击未观察按钮 [v710task:neg-missing]', 'neg-missing', [
    { action: 'tool', tool: 'browser_open', args: { url: wb.planner.pageUrl }, reason: '打开测试页' },
    { action: 'tool', tool: 'browser_observe', args: { maxElements: 80 }, reason: '只读观察页面' },
    { action: 'tool', tool: 'browser_click', args: { text: '不存在的按钮' }, reason: '未观察目标' },
    { action: 'done', message: '负例结束', reason: '目标不存在不执行' },
  ]);
  const missingStep = actionStep(missing.detail, 'browser_click');
  expect(missingStep?.status).toBe('failed');
  expect(missingStep?.resultJson ?? '').toContain('TARGET_EXPIRED');
  expect(desktopAction(missingStep)).toMatchObject({ outcome: 'denied', dispatched: false });
  expect(wb.planner.collected()).toHaveLength(0);
  expect((await wb.auditEvents(missing.detail.run.id))
    .some((item) => item.kind === 'action_ticket_redeemed' && item.tool === '/browser/click')).toBe(false);
});

test('TR-5.4/TR-7.1：打包 stop-all 在等待审批时终止零副作用；旧审批不能批准新任务', async () => {
  test.setTimeout(240_000);
  const firstFile = path.join(wb.fileDir, 'v710-e2e-stop-1.txt');
  writeFileSync(firstFile, 'stop-1', 'utf8');
  const first = await wb.startTask('打开临时文件 stop-1 [v710task:stop-1]', 'stop-1', [
    { action: 'tool', tool: 'app_launch', args: { target: 'notepad.exe', args: [firstFile] }, reason: '打开 stop-1' },
    { action: 'done', message: '不应到达', reason: '应被停止' },
  ]);
  const pending = await wb.waitApproval(first.runId);
  expect(pending.tool).toBe('app_launch');
  const stopped = await wb.api<{ stopped: number }>('POST', '/api/tasks/stop-all');
  expect(stopped.stopped).toBeGreaterThanOrEqual(1);
  const detail1 = await wb.waitTerminal(first.runId);
  await first.stopSse();
  expect(detail1.run.status).toBe('stopped');
  expect(detail1.steps.some((s) => s.kind === 'action' && s.toolName === 'app_launch' && s.status === 'completed')).toBe(false);
  expect((await wb.auditEvents(first.runId)).some((item) => item.kind === 'action_ticket_redeemed')).toBe(false);
  const windows1 = await wb.channelPost('/windows/list', {});
  expect((windows1.json as { windows: Array<{ title: string }> }).windows
    .some((item) => item.title.includes('v710-e2e-stop-1.txt'))).toBe(false);
  await expect.poll(async () => {
    const list = await wb.api<{ approvals: PendingApproval[] }>('GET', '/api/approvals');
    return list.approvals.some((item) => item.id === pending.id);
  }, { timeout: 5_000 }).toBe(false);

  const secondFile = path.join(wb.fileDir, 'v710-e2e-stop-2.txt');
  writeFileSync(secondFile, 'stop-2', 'utf8');
  const second = await wb.startTask('打开临时文件 stop-2 [v710task:stop-2]', 'stop-2', [
    { action: 'tool', tool: 'app_launch', args: { target: 'notepad.exe', args: [secondFile] }, reason: '打开 stop-2' },
    { action: 'done', message: '已打开', reason: '窗口已出现' },
  ]);
  const pending2 = await wb.waitApproval(second.runId);
  const stale = await wb.apiResponse('POST', `/api/approvals/${encodeURIComponent(pending.id)}/resolve`, { action: 'allow' });
  expect(stale.status).toBe(404);
  const still = await wb.api<{ approvals: PendingApproval[] }>('GET', '/api/approvals');
  expect(still.approvals.some((item) => item.id === pending2.id)).toBe(true);
  const allowed = await wb.apiResponse('POST', `/api/approvals/${encodeURIComponent(pending2.id)}/resolve`, { action: 'allow' });
  expect(allowed.status).toBe(200);
  const detail2 = await wb.waitTerminal(second.runId);
  await second.stopSse();
  expect(detail2.run.status).toBe('completed');
  expect(desktopAction(actionStep(detail2, 'app_launch')))
    .toMatchObject({ outcome: 'succeeded', dispatched: true, verification: { status: 'matched' } });
  const windows2 = await wb.channelPost('/windows/list', {});
  expect((windows2.json as { windows: Array<{ title: string }> }).windows
    .some((item) => item.title.includes('v710-e2e-stop-2.txt'))).toBe(true);
});

test('TR-5.4 急停热键：打包 GUI Ctrl+Alt+Esc 终止等待审批任务且零副作用', async () => {
  test.setTimeout(120_000);
  const file = path.join(wb.fileDir, 'v710-e2e-hotkey-1.txt');
  writeFileSync(file, 'hotkey-1', 'utf8');
  const task = await wb.startTask('打开临时文件 hotkey-1 [v710task:hotkey-1]', 'hotkey-1', [
    { action: 'tool', tool: 'app_launch', args: { target: 'notepad.exe', args: [file] }, reason: '打开 hotkey-1' },
    { action: 'done', message: '不应到达', reason: '应被急停' },
  ]);
  const pending = await wb.waitApproval(task.runId);
  expect(pending.tool).toBe('app_launch');
  await pressEmergencyHotkey();
  const detail = await wb.waitTerminal(task.runId, 20_000);
  await task.stopSse();
  expect(detail.run.status).toBe('stopped');
  expect(detail.steps.some((s) => s.kind === 'action' && s.toolName === 'app_launch' && s.status === 'completed')).toBe(false);
  expect((await wb.auditEvents(task.runId)).some((item) => item.kind === 'action_ticket_redeemed')).toBe(false);
  const windows = await wb.channelPost('/windows/list', {});
  expect((windows.json as { windows: Array<{ title: string }> }).windows
    .some((item) => item.title.includes('v710-e2e-hotkey-1.txt'))).toBe(false);
});

test('TR-3.1 负例：观察后页面导航 → browser_click 复核拒绝且零点击零回传零核销', async () => {
  test.setTimeout(180_000);
  const before = wb.planner.collected().length;
  const { detail } = await wb.runTask(
    '导航测试页后点击提交 [v710task:neg-nav]',
    'neg-nav',
    [
      { action: 'tool', tool: 'browser_open', args: { url: wb.planner.pageUrl }, reason: '打开测试页' },
      { action: 'tool', tool: 'browser_observe', args: { maxElements: 80 }, reason: '只读观察页面' },
      {
        action: 'tool', tool: 'browser_click', args: { text: '提交' }, reason: '导航后点击提交',
        beforeRespond: () => wb.planner.triggerPageNavigation(),
      },
      { action: 'done', message: '导航负例结束', reason: '页面代际变化不执行' },
    ],
  );
  expect(actionStep(detail, 'browser_observe')?.status).toBe('completed');
  const clickStep = actionStep(detail, 'browser_click');
  expect(clickStep?.status, JSON.stringify(clickStep)).toBe('failed');
  expect(clickStep?.resultJson ?? '', JSON.stringify(clickStep)).toContain('desktop_target_recheck_failed');
  expect(clickStep?.resultJson ?? '', JSON.stringify(clickStep)).toContain('DOM_NAVIGATED');
  expect(desktopAction(clickStep)).toMatchObject({ outcome: 'denied', dispatched: false });
  expect(wb.planner.collected()).toHaveLength(before);
  expect((await wb.auditEvents(detail.run.id))
    .some((item) => item.kind === 'action_ticket_redeemed' && item.tool === '/browser/click')).toBe(false);
});
