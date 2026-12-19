import { execFile } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, _electron, type ElectronApplication, type Page } from '@playwright/test';
import { waitForMainWindow } from './helpers/main-window';
import { startFakePlannerServer, type FakePlannerServer } from './helpers/fake-planner';

/**
 * v7.10 Task 7 / TR-4.1：打包/托管可信链路正向写 E2E（AC-4 主证据）。
 * - 打包 exe + 托管 fork + WBFM_SERVER_MANAGED=1 + 在线 redeem（真实桌面写路由与 nut-js/隔离浏览器）；
 * - 受控模型只脚本化“模型决策 JSON”，策略/审批/AttemptGrant/RouteTicket/在线 redeem/目标复核/验证全走真实代码；
 * - 文件用例：Notepad 打开临时测试文件，外部校验窗口标题（≥2 轮）；
 * - 网页用例：隔离浏览器打开本地测试页、填写「姓名」并点击「提交」，页面回落输入值供外部校验（≥2 轮）。
 */
const releaseDir = process.env.WBFM_RELEASE_DIR
  ? path.resolve(__dirname, '..', process.env.WBFM_RELEASE_DIR)
  : path.join(__dirname, '..', 'release', 'win-unpacked');
const packagedExe = path.join(releaseDir, 'WorkBuddyForMe.exe');
const asarPath = path.join(releaseDir, 'resources', 'app.asar');
const officialElectron = path.join(__dirname, '..', '..', '..', 'node_modules', 'electron', 'dist', 'electron.exe');
const packagedServerPath = path.join(releaseDir, 'resources', 'server', 'apps', 'web', 'server.js');
const useOfficialElectron = process.env.WBFM_SAC_BLOCKED === '1';

interface WbfmBridge {
  token: string;
  baseUrl: string;
  isManaged: boolean;
}

interface TaskDetail {
  run: { id: string; status: string; stopReason?: string | null };
  steps: Array<{ kind: string; toolName: string | null; status: string; resultJson: string; error?: string }>;
}

interface PendingApproval {
  id: string;
  runId: string | null;
  tool?: string;
}

let electronApp: ElectronApplication;
let page: Page;
let bridge: WbfmBridge;
let planner: FakePlannerServer;
let dataRoot = '';
let fileDir = '';
let providerId = '';
let assistantId = '';
let conversationId = '';

function ensureElectronHost(): string {
  const hostExe = path.join(releaseDir, 'WbfmElectronHost.exe');
  if (!existsSync(hostExe)) {
    // 与 smoke.spec 相同的 SAC 降级宿主（仅 WBFM_SAC_BLOCKED=1 时使用）
    copyFileSync(officialElectron, hostExe);
  }
  return hostExe;
}

async function api<T>(
  method: 'GET' | 'POST' | 'DELETE',
  route: string,
  body?: unknown,
): Promise<T> {
  const response = await fetch(`${bridge.baseUrl}${route}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-wbfm-token': bridge.token },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const payload = (await response.json()) as {
    success: boolean;
    data: T;
    error?: { message?: string; code?: string };
  };
  if (!response.ok || !payload.success) {
    throw new Error(`${method} ${route} 失败：HTTP ${response.status} ${payload.error?.code ?? ''} ${payload.error?.message ?? ''}`);
  }
  return payload.data;
}

async function channelPost(route: string, body: unknown): Promise<{ status: number; json: unknown }> {
  const channelFile = path.join(dataRoot, 'computer-channel.json');
  await expect.poll(() => existsSync(channelFile), { timeout: 45_000 }).toBe(true);
  const info = JSON.parse(readFileSync(channelFile, 'utf8')) as { url: string; token: string };
  const response = await fetch(`${info.url}${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${info.token}` },
    body: JSON.stringify(body),
  });
  return { status: response.status, json: await response.json() };
}

async function runTask(
  goal: string,
  scriptKey: string,
  turns: Parameters<FakePlannerServer['registerScript']>[1],
): Promise<{ detail: TaskDetail; approvals: string[] }> {
  planner.registerScript(scriptKey, turns);
  const run = await api<{ id: string }>('POST', '/api/tasks', {
    conversationId,
    goal,
    permissionMode: 'confirm_each',
    maxSteps: 12,
  });
  const abort = new AbortController();
  const sse = (async () => {
    try {
      const res = await fetch(`${bridge.baseUrl}/api/tasks/${run.id}/events`, {
        headers: { 'x-wbfm-token': bridge.token },
        signal: abort.signal,
      });
      const reader = res.body?.getReader();
      if (!reader) return;
      for (;;) {
        const { done } = await reader.read();
        if (done) break;
      }
    } catch {
      // 任务终态后主动中止 SSE
    }
  })();
  const approvals: string[] = [];
  let detail: TaskDetail | null = null;
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    const current = await api<TaskDetail>('GET', `/api/tasks/${run.id}`);
    if (['completed', 'failed', 'stopped'].includes(current.run.status)) {
      detail = current;
      break;
    }
    const pending = await api<{ approvals: PendingApproval[] }>('GET', '/api/approvals');
    for (const item of pending.approvals) {
      if (item.runId !== run.id) continue;
      await api('POST', `/api/approvals/${encodeURIComponent(item.id)}/resolve`, { action: 'allow' });
      approvals.push(item.id);
    }
    await new Promise((resolve) => setTimeout(resolve, 180));
  }
  abort.abort();
  await sse;
  if (!detail) {
    const last = await api<TaskDetail>('GET', `/api/tasks/${run.id}`).catch(() => null);
    throw new Error(`任务超时未收敛：${JSON.stringify(last)}`);
  }
  return { detail, approvals };
}

function parseActionStep(detail: TaskDetail, toolName: string): Record<string, Record<string, unknown>> {
  const raw = detail.steps.find((item) => item.kind === 'action' && item.toolName === toolName);
  const step = raw?.status === 'completed' ? raw : undefined;
  if (!step) {
    throw new Error(`未找到成功的 ${toolName} 步骤：${JSON.stringify({
      steps: detail.steps.map((s) => ({ tool: s.toolName, status: s.status, error: s.error })),
      raw: raw?.resultJson,
    })}`);
  }
  return JSON.parse(step.resultJson) as Record<string, Record<string, unknown>>;
}

async function closeTestNotepads(): Promise<void> {
  await new Promise<void>((resolve) => {
    execFile(
      'powershell',
      ['-NoProfile', '-Command',
        "Get-Process notepad -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like '*v710-e2e-file-*' } | Stop-Process -Force"],
      () => resolve(),
    );
  });
}

test.beforeAll(async () => {
  planner = await startFakePlannerServer();
  dataRoot = mkdtempSync(path.join(tmpdir(), 'wbfm-v710-data-'));
  fileDir = mkdtempSync(path.join(tmpdir(), 'wbfm-v710-files-'));
  const userData = mkdtempSync(path.join(tmpdir(), 'wbfm-v710-user-'));
  electronApp = await _electron.launch({
    executablePath: useOfficialElectron ? ensureElectronHost() : packagedExe,
    // 隔离实例直连本地夹具服务，绕过系统代理（不改变系统设置）
    args: [...(useOfficialElectron ? [asarPath] : []), '--no-proxy-server'],
    timeout: 120_000,
    env: {
      ...process.env,
      WBFM_DATA_ROOT: dataRoot,
      WBFM_USER_DATA_DIR: userData,
      WBFM_FETCH_ALLOW_PRIVATE: '1',
      ...(useOfficialElectron ? { WBFM_SERVER_PATH: packagedServerPath } : {}),
    } as Record<string, string>,
  });
  page = await waitForMainWindow(electronApp);
  await page.waitForLoadState('domcontentloaded');
  const onboardingSkip = page.getByRole('button', { name: /跳过|Skip/ });
  await expect(onboardingSkip).toBeVisible({ timeout: 30_000 });
  await onboardingSkip.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  bridge = await page.evaluate((): WbfmBridge => {
    const wbfm = (window as { wbfm?: WbfmBridge }).wbfm;
    return { token: wbfm?.token ?? '', baseUrl: wbfm?.baseUrl ?? '', isManaged: Boolean(wbfm?.isManaged) };
  });
  expect(bridge.isManaged).toBe(true);
  expect(bridge.token).toBeTruthy();

  const provider = await api<{ id: string }>('POST', '/api/providers', {
    name: 'v710-e2e-fake-planner',
    protocol: 'openai-compatible',
    baseUrl: planner.baseUrl,
    apiKey: 'sk-v710-e2e',
  });
  providerId = provider.id;
  const model = await api<{ id: string }>('POST', `/api/providers/${provider.id}/models`, {
    modelId: 'fake-vision',
    capabilities: ['chat', 'vision'],
    contextWindow: 128_000,
  });
  const assistant = await api<{ id: string }>('POST', '/api/assistants', {
    name: 'v710 e2e 任务助手',
    modelId: model.id,
    enabledTools: [],
  });
  assistantId = assistant.id;
  const conversation = await api<{ id: string }>('POST', '/api/conversations', {
    assistantId: assistant.id,
    title: 'v7.10 正向写 E2E',
  });
  conversationId = conversation.id;
});

test.afterAll(async () => {
  await closeTestNotepads();
  if (bridge?.baseUrl) {
    await api('DELETE', `/api/assistants/${assistantId}`).catch(() => undefined);
    await api('DELETE', `/api/providers/${providerId}`).catch(() => undefined);
  }
  const pid = electronApp?.process().pid;
  if (pid) {
    await new Promise<void>((resolve) => {
      execFile('taskkill', ['/PID', String(pid), '/T', '/F'], () => resolve());
    });
  }
  await planner?.close();
});

test('TR-4.1 文件用例：打开临时测试文件两轮成功，结果经窗口验证', async () => {
  test.setTimeout(240_000);
  for (const round of [1, 2]) {
    const filePath = path.join(fileDir, `v710-e2e-file-${round}.txt`);
    writeFileSync(filePath, `v7.10 测试文件 round=${round}`, 'utf8');
    const goal = `打开临时测试文件 v710-e2e-file-${round}.txt [v710task:file-${round}]`;
    const { detail, approvals } = await runTask(goal, `file-${round}`, [
      { action: 'tool', tool: 'app_launch', args: { target: 'notepad.exe', args: [filePath] }, reason: '打开临时测试文件' },
      { action: 'done', message: `已打开临时测试文件 round=${round}`, reason: 'Notepad 窗口已出现' },
    ]);
    expect(detail.run.status, JSON.stringify(detail.steps)).toBe('completed');
    expect(approvals).toHaveLength(1);
    const parsed = parseActionStep(detail, 'app_launch');
    expect(parsed.actionRequest?.target).toMatchObject({ targetId: 'app:notepad.exe', generation: 0 });
    expect(parsed.desktopAction).toMatchObject({
      outcome: 'succeeded',
      dispatched: true,
      verification: { status: 'matched' },
    });
    expect(parsed.wbfmDispatch).toBeTruthy();
    const windows = await channelPost('/windows/list', {});
    expect(windows.status).toBe(200);
    const rows = (windows.json as { windows: Array<{ title: string; processName: string }> }).windows;
    expect(rows.some((item) => item.title.includes(`v710-e2e-file-${round}.txt`) && /notepad/i.test(item.processName)))
      .toBe(true);
  }
});

test('TR-4.1 网页用例：打开本地测试页、填写并点击提交两轮成功，输入值与页面结果经外部验证', async () => {
  test.setTimeout(300_000);
  for (const round of [1, 2]) {
    const value = `V710测试值${round}`;
    const goal = `点击测试网页按钮并填写测试值 [v710task:web-${round}]`;
    const { detail, approvals } = await runTask(goal, `web-${round}`, [
      { action: 'tool', tool: 'browser_open', args: { url: planner.pageUrl }, reason: '打开本地测试网页' },
      { action: 'tool', tool: 'browser_observe', args: { maxElements: 80 }, reason: '只读观察按钮与输入框' },
      { action: 'tool', tool: 'browser_type', args: { text: '姓名', value }, reason: '填写姓名测试值' },
      { action: 'tool', tool: 'browser_observe', args: { maxElements: 80 }, reason: '重新观察页面元素' },
      { action: 'tool', tool: 'browser_click', args: { text: '提交' }, reason: '点击提交按钮' },
      { action: 'done', message: '已填写并提交', reason: '页面已更新' },
    ]);
    expect(detail.run.status, JSON.stringify(detail.steps)).toBe('completed');
    expect(approvals).toHaveLength(3);
    const opened = parseActionStep(detail, 'browser_open');
    expect(opened.desktopAction).toMatchObject({ outcome: 'succeeded', dispatched: true, verification: { status: 'matched' } });
    const typed = parseActionStep(detail, 'browser_type');
    expect(typed.desktopAction).toMatchObject({ outcome: 'succeeded', dispatched: true, verification: { status: 'matched' } });
    const clicked = parseActionStep(detail, 'browser_click');
    expect(clicked.desktopAction).toMatchObject({ outcome: 'succeeded', dispatched: true, verification: { status: 'matched' } });
    await expect.poll(() => planner.collected().some((item) => item.value === value), { timeout: 10_000 }).toBe(true);
  }
});
