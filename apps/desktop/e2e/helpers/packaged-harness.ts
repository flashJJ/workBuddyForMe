import { execFile } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, _electron } from '@playwright/test';
import { waitForMainWindow } from './main-window';
import {
  startFakePlannerServer,
  type FakeDecision,
  type FakePlannerServer,
} from './fake-planner';

export interface WbfmBridge { token: string; baseUrl: string; isManaged: boolean }
export interface TaskDetail {
  run: { id: string; status: string };
  steps: Array<{ kind: string; toolName: string | null; status: string; resultJson: string; error?: string }>;
}
export interface PendingApproval { id: string; runId: string | null; tool?: string }
export interface StartedTask { runId: string; stopSse: () => Promise<void> }

export interface PackagedWorkbench {
  planner: FakePlannerServer;
  dataRoot: string;
  fileDir: string;
  api<T>(method: 'GET' | 'POST' | 'DELETE', route: string, body?: unknown): Promise<T>;
  apiResponse(method: 'GET' | 'POST' | 'DELETE', route: string, body?: unknown): Promise<{ status: number; payload: unknown }>;
  channelPost(route: string, body: unknown): Promise<{ status: number; json: unknown }>;
  startTask(goal: string, scriptKey: string, turns: FakeDecision[]): Promise<StartedTask>;
  waitTerminal(runId: string, timeoutMs?: number): Promise<TaskDetail>;
  waitApproval(runId: string, timeoutMs?: number): Promise<PendingApproval>;
  runTask(goal: string, scriptKey: string, turns: FakeDecision[]): Promise<{ detail: TaskDetail; approvals: string[] }>;
  auditEvents(runId: string): Promise<Array<{ kind: string; tool: string | null; outcome?: string; reasonCode?: string }>>;
  close(): Promise<void>;
}

interface LaunchInput {
  dataPrefix: string;
  providerName: string;
  assistantName: string;
  conversationTitle: string;
  apiKey: string;
}

function ensureElectronHost(): string {
  const releaseDir = process.env.WBFM_RELEASE_DIR
    ? path.resolve(__dirname, '..', '..', process.env.WBFM_RELEASE_DIR)
    : path.join(__dirname, '..', '..', 'release', 'win-unpacked');
  const hostExe = path.join(releaseDir, 'WbfmElectronHost.exe');
  if (!existsSync(hostExe)) {
    const official = path.join(__dirname, '..', '..', '..', '..', 'node_modules', 'electron', 'dist', 'electron.exe');
    copyFileSync(official, hostExe);
  }
  return hostExe;
}

export async function launchPackagedWorkbench(input: LaunchInput): Promise<PackagedWorkbench> {
  const planner = await startFakePlannerServer();
  const dataRoot = mkdtempSync(path.join(tmpdir(), `${input.dataPrefix}-data-`));
  const fileDir = mkdtempSync(path.join(tmpdir(), `${input.dataPrefix}-files-`));
  const userData = mkdtempSync(path.join(tmpdir(), `${input.dataPrefix}-user-`));
  const releaseDir = process.env.WBFM_RELEASE_DIR
    ? path.resolve(__dirname, '..', '..', process.env.WBFM_RELEASE_DIR)
    : path.join(__dirname, '..', '..', 'release', 'win-unpacked');
  const packagedExe = path.join(releaseDir, 'WorkBuddyForMe.exe');
  const asarPath = path.join(releaseDir, 'resources', 'app.asar');
  const packagedServerPath = path.join(releaseDir, 'resources', 'server', 'apps', 'web', 'server.js');
  const useOfficialElectron = process.env.WBFM_SAC_BLOCKED === '1';
  const electronApp = await _electron.launch({
    executablePath: useOfficialElectron ? ensureElectronHost() : packagedExe,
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
  const page = await waitForMainWindow(electronApp);
  await page.waitForLoadState('domcontentloaded');
  const onboardingSkip = page.getByRole('button', { name: /跳过|Skip/ });
  await expect(onboardingSkip).toBeVisible({ timeout: 30_000 });
  await onboardingSkip.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const bridge = await page.evaluate((): WbfmBridge => {
    const wbfm = (window as { wbfm?: WbfmBridge }).wbfm;
    return { token: wbfm?.token ?? '', baseUrl: wbfm?.baseUrl ?? '', isManaged: Boolean(wbfm?.isManaged) };
  });
  expect(bridge.isManaged).toBe(true);
  expect(bridge.token).toBeTruthy();

  const apiResponse: PackagedWorkbench['apiResponse'] = async (method, route, body) => {
    const response = await fetch(`${bridge.baseUrl}${route}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-wbfm-token': bridge.token },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      // 非 JSON 响应保留 null
    }
    return { status: response.status, payload };
  };
  const api: PackagedWorkbench['api'] = async <T>(method: 'GET' | 'POST' | 'DELETE', route: string, body?: unknown) => {
    const { status, payload } = await apiResponse(method, route, body);
    const envelope = payload as { success: boolean; data: T; error?: { message?: string; code?: string } };
    if (status < 200 || status >= 300 || !envelope?.success) {
      throw new Error(`${method} ${route} 失败：HTTP ${status} ${envelope?.error?.code ?? ''} ${envelope?.error?.message ?? ''}`);
    }
    return envelope.data;
  };
  const provider = await api<{ id: string }>('POST', '/api/providers', {
    name: input.providerName, protocol: 'openai-compatible', baseUrl: planner.baseUrl, apiKey: input.apiKey,
  });
  const model = await api<{ id: string }>('POST', `/api/providers/${provider.id}/models`, {
    modelId: 'fake-vision', capabilities: ['chat', 'vision'], contextWindow: 128_000,
  });
  const assistant = await api<{ id: string }>('POST', '/api/assistants', {
    name: input.assistantName, modelId: model.id, enabledTools: [],
  });
  const conversation = await api<{ id: string }>('POST', '/api/conversations', {
    assistantId: assistant.id, title: input.conversationTitle,
  });
  const conversationId = conversation.id;

  const channelPost: PackagedWorkbench['channelPost'] = async (route, body) => {
    const channelFile = path.join(dataRoot, 'computer-channel.json');
    await expect.poll(() => existsSync(channelFile), { timeout: 45_000 }).toBe(true);
    const info = JSON.parse(readFileSync(channelFile, 'utf8')) as { url: string; token: string };
    const response = await fetch(`${info.url}${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${info.token}` },
      body: JSON.stringify(body),
    });
    return { status: response.status, json: await response.json() };
  };

  const startTask: PackagedWorkbench['startTask'] = async (goal, scriptKey, turns) => {
    planner.registerScript(scriptKey, turns);
    const run = await api<{ id: string }>('POST', '/api/tasks', {
      conversationId, goal, permissionMode: 'confirm_each', maxSteps: 12,
    });
    const abort = new AbortController();
    const sse = (async () => {
      try {
        const res = await fetch(`${bridge.baseUrl}/api/tasks/${run.id}/events`, {
          headers: { 'x-wbfm-token': bridge.token }, signal: abort.signal,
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
    return { runId: run.id, stopSse: async () => { abort.abort(); await sse; } };
  };

  const waitTerminal: PackagedWorkbench['waitTerminal'] = async (runId, timeoutMs = 90_000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const detail = await api<TaskDetail>('GET', `/api/tasks/${runId}`);
      if (['completed', 'failed', 'stopped'].includes(detail.run.status)) return detail;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error(`任务超时未收敛：${runId}`);
  };

  const waitApproval: PackagedWorkbench['waitApproval'] = async (runId, timeoutMs = 60_000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const pending = await api<{ approvals: PendingApproval[] }>('GET', '/api/approvals');
      const match = pending.approvals.find((item) => item.runId === runId);
      if (match) return match;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    throw new Error(`未出现待审批项：${runId}`);
  };

  const runTask: PackagedWorkbench['runTask'] = async (goal, scriptKey, turns) => {
    const started = await startTask(goal, scriptKey, turns);
    const approvals: string[] = [];
    let detail: TaskDetail | null = null;
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) {
      const current = await api<TaskDetail>('GET', `/api/tasks/${started.runId}`);
      if (['completed', 'failed', 'stopped'].includes(current.run.status)) {
        detail = current;
        break;
      }
      const pending = await api<{ approvals: PendingApproval[] }>('GET', '/api/approvals');
      for (const item of pending.approvals) {
        if (item.runId !== started.runId) continue;
        await api('POST', `/api/approvals/${encodeURIComponent(item.id)}/resolve`, { action: 'allow' });
        approvals.push(item.id);
      }
      await new Promise((resolve) => setTimeout(resolve, 180));
    }
    await started.stopSse();
    if (!detail) throw new Error(`任务超时未收敛：${started.runId}`);
    return { detail, approvals };
  };

  const auditEvents: PackagedWorkbench['auditEvents'] = async (runId) => {
    const res = await api<{ events: Array<{ kind: string; tool: string | null; outcome?: string; reasonCode?: string }> }>(
      'GET', `/api/audit/events?runId=${encodeURIComponent(runId)}&limit=100`,
    );
    return res.events;
  };

  const close = async (): Promise<void> => {
    await new Promise<void>((resolve) => {
      execFile('powershell', ['-NoProfile', '-Command',
        "Get-Process notepad -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like '*v710-e2e-*' } | Stop-Process -Force"],
      () => resolve());
    });
    if (bridge?.baseUrl) {
      await api('DELETE', `/api/assistants/${assistant.id}`).catch(() => undefined);
      await api('DELETE', `/api/providers/${provider.id}`).catch(() => undefined);
    }
    const pid = electronApp?.process().pid;
    if (pid) {
      await new Promise<void>((resolve) => {
        execFile('taskkill', ['/PID', String(pid), '/T', '/F'], () => resolve());
      });
    }
    await planner.close();
  };

  return {
    planner, dataRoot, fileDir, api, apiResponse, channelPost,
    startTask, waitTerminal, waitApproval, runTask, auditEvents, close,
  };
}

export function actionStep(detail: TaskDetail, toolName: string) {
  return detail.steps.find((item) => item.kind === 'action' && item.toolName === toolName);
}
