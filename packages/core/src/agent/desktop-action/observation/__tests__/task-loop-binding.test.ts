import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabase, createTaskRunRepository, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import {
  DEFAULT_AGENT_POLICY,
  type BrowserObserveResponse,
  type TaskRunView,
  type UiaElement,
  type WindowInfo,
} from '@wbfm/shared/schemas';
import { createWebCipher } from '../../../../secrets/cipher';
import { createTaskGrantRegistry } from '../../../../services/task/task-grants';
import { createAuditService } from '../../../../governance/audit';
import type { ServiceDeps } from '../../../../services/base/deps';
import { BrowserDomObservationProvider } from '../../../../computer/browser-observation/provider';
import { WindowUiaObservationProvider } from '../../../../computer/observation-provider';
import type { ComputerChannelClient } from '../../../../computer/channel-client';
import { createBrowserObserveTool } from '../../../../tools/computer/browser-observe-tool';
import { createDesktopObserveTool } from '../../../../tools/computer/observation-tools';
import { runTaskLoop } from '../../../task-loop';
import { collect, makeRuntime, mockTool, okObserve, sequencePlanner } from '../../../task-loop.helpers';
import { makeDesktopRuntime } from '../../__tests__/fixtures';

const NOW = Date.now();

function physicalRect(x: number, y: number, width: number, height: number) {
  return {
    space: 'physicalGlobal' as const, x, y, width, height,
    displayId: 'main', scaleFactor: 1, geometryVersion: 1, observedAt: NOW,
  };
}

function win(): WindowInfo {
  return {
    handle: '100', title: '目标 - 记事本', processName: 'notepad', processId: 42,
    rect: { x: 10, y: 20, width: 800, height: 600 },
    spatialRect: physicalRect(10, 20, 800, 600), isForeground: true,
  };
}

function element(): UiaElement {
  return {
    name: '保存', controlType: 'Button', automationId: 'save', runtimeId: '42.7.8',
    windowHandle: '100', processId: 42, rect: { x: 100, y: 120, width: 80, height: 40 },
    spatialRect: physicalRect(100, 120, 80, 40), interactable: true,
  };
}

describe('v7.10 Task 4：TaskLoop 观察→目标绑定（真实观察工具 + 只读 registry 复核）', () => {
  let db: DatabaseInstance;

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-task4-bind-')));
    db = createDatabase();
    const ts = '2026-12-19T00:00:00.000Z';
    db.prepare(`INSERT INTO assistants(id, name, created_at, updated_at) VALUES ('a1', 'A', ?, ?)`).run(ts, ts);
    db.prepare(`INSERT INTO conversations(id, assistant_id, title, created_at, updated_at) VALUES ('c1', 'a1', 'T', ?, ?)`).run(ts, ts);
  });

  afterEach(() => {
    db.close();
    resetDataRootForTest();
  });

  function makeDeps(): ServiceDeps {
    return {
      db,
      cipher: createWebCipher(),
      agentPolicy: () => DEFAULT_AGENT_POLICY,
      audit: createAuditService(db),
      taskGrants: createTaskGrantRegistry(),
    };
  }

  function makeRun(goal: string): TaskRunView {
    return createTaskRunRepository(db).createRun({
      conversationId: 'c1', assistantId: 'a1', goal, maxSteps: 12, permissionMode: 'full_access',
    });
  }

  function actionSteps(runId: string) {
    return createTaskRunRepository(db).listSteps(runId).filter((step) => step.kind === 'action');
  }

  it('desktop_observe(UIA 元素) → mouse_click 同点自动绑定目标（无显式 desktopTarget）并复核成功', async () => {
    const provider = new WindowUiaObservationProvider({
      channel: {
        windowList: async () => ({ windows: [win()] }),
        uiaList: async () => ({
          windowTitle: '目标 - 记事本', windowHandle: '100', elements: [element()], totalNodes: 1,
        }),
      },
      now: () => Date.now(),
      ttlMs: 10_000,
    });
    const revalidateTarget = vi.fn(async ({ context, now }: {
      context: { targetId: string; observationGeneration: number };
      now: number;
    }) => {
      const target = provider.registry.get(context.targetId, context.observationGeneration, now);
      return target && target.verificationState === 'verified'
        ? { ok: true }
        : { ok: false, reasonCode: 'TARGET_EXPIRED' };
    });
    const fixture = makeDesktopRuntime({ revalidateTarget, now: () => NOW });
    const clickTool = mockTool('mouse_click', 'danger', async () => ({ ok: true, output: 'raw', summary: 'raw' }));
    const runtime = makeRuntime({
      screen_snapshot: mockTool('screen_snapshot', 'read', okObserve),
      desktop_observe: createDesktopObserveTool(provider),
      mouse_click: clickTool,
    });
    const run = makeRun('观察保存按钮并点击');
    const planner = sequencePlanner([
      {
        action: 'tool', tool: 'desktop_observe',
        args: { target: 'uia-element', windowHandle: '100', name: '保存', controlType: 'Button' },
        reason: '只读观察保存按钮',
      },
      { action: 'tool', tool: 'mouse_click', args: { x: 140, y: 140 }, reason: '点击保存按钮' },
      { action: 'done', reason: '完成', message: '完成' },
    ]);
    const { final } = await collect(runTaskLoop({
      deps: makeDeps(), runtime, planner, run,
      allowedTools: ['desktop_observe', 'mouse_click'], visionCapable: false,
      desktopActions: fixture.runtime,
    }));

    expect(final.status).toBe('completed');
    expect(fixture.dispatch).toHaveBeenCalledTimes(1);
    expect(clickTool.run).not.toHaveBeenCalled();
    const dispatched = fixture.dispatch.mock.calls[0]![0] as {
      context: { targetId: string; observationGeneration: number; providerIdentity: Record<string, unknown> };
      normalized: { normalized: Record<string, unknown> };
    };
    expect(dispatched.context.targetId).toBe('uia:100:42.7.8');
    expect(dispatched.context.observationGeneration).toBe(1);
    expect(dispatched.context.providerIdentity).toMatchObject({
      provider: 'uia', windowHandle: '100', processId: 42, uiaPath: '42.7.8',
    });
    expect(dispatched.normalized.normalized).toEqual({ x: 140, y: 140, button: 'left', double: false });
    const clickStep = actionSteps(run.id).find((step) => step.toolName === 'mouse_click')!;
    expect(clickStep.status).toBe('completed');
    const parsed = JSON.parse(clickStep.resultJson) as { actionRequest: { target: { targetId: string } } };
    expect(parsed.actionRequest.target.targetId).toBe('uia:100:42.7.8');
  });

  it('观察目标与点击点不一致（矩形外）→ 不注入目标、复核失败、dispatch 0 且不误授权其他目标', async () => {
    const provider = new WindowUiaObservationProvider({
      channel: {
        windowList: async () => ({ windows: [win()] }),
        uiaList: async () => ({
          windowTitle: '目标 - 记事本', windowHandle: '100', elements: [element()], totalNodes: 1,
        }),
      },
      now: () => Date.now(),
      ttlMs: 10_000,
    });
    const revalidateTarget = vi.fn(async ({ context, now }: {
      context: { targetId: string; observationGeneration: number };
      now: number;
    }) => {
      const target = provider.registry.get(context.targetId, context.observationGeneration, now);
      return target ? { ok: true } : { ok: false, reasonCode: 'TARGET_EXPIRED' };
    });
    const fixture = makeDesktopRuntime({ revalidateTarget, now: () => NOW });
    const clickTool = mockTool('mouse_click', 'danger', async () => ({ ok: true, output: 'raw', summary: 'raw' }));
    const runtime = makeRuntime({
      screen_snapshot: mockTool('screen_snapshot', 'read', okObserve),
      desktop_observe: createDesktopObserveTool(provider),
      mouse_click: clickTool,
    });
    const run = makeRun('点击矩形外');
    const planner = sequencePlanner([
      {
        action: 'tool', tool: 'desktop_observe',
        args: { target: 'uia-element', windowHandle: '100', name: '保存', controlType: 'Button' },
        reason: '只读观察保存按钮',
      },
      { action: 'tool', tool: 'mouse_click', args: { x: 900, y: 900 }, reason: '点击错误位置' },
      { action: 'done', reason: '结束', message: '结束' },
    ]);
    const { final } = await collect(runTaskLoop({
      deps: makeDeps(), runtime, planner, run,
      allowedTools: ['desktop_observe', 'mouse_click'], visionCapable: false,
      desktopActions: fixture.runtime,
    }));

    expect(final.status).toBe('completed');
    expect(fixture.dispatch).not.toHaveBeenCalled();
    expect(clickTool.run).not.toHaveBeenCalled();
    expect(revalidateTarget).toHaveBeenCalledTimes(1);
    const call = revalidateTarget.mock.calls[0]![0] as { context: { targetId: string } };
    expect(call.context.targetId).not.toBe('uia:100:42.7.8');
    const clickStep = actionSteps(run.id).find((step) => step.toolName === 'mouse_click')!;
    expect(clickStep.status).toBe('failed');
    expect(clickStep.resultJson ?? clickStep.error ?? '').toBeTruthy();
  });

  it('browser_observe → browser_click(text 唯一命中) 自动绑定 browser-dom 目标并带受信任 runId', async () => {
    const observeResponse: BrowserObserveResponse = {
      ok: true, frameId: 'main', pageGeneration: 2, coordinateMapping: 'screen',
      elements: [{
        elementRef: 'g2:eeeeeeeeeeeeeeee', role: 'button', name: '提交订单',
        rect: { x: 10, y: 20, width: 80, height: 30 }, visible: true,
        spatialRect: {
          space: 'dipGlobal', x: 100, y: 200, width: 80, height: 30,
          displayId: 'main', scaleFactor: 1, geometryVersion: 1, observedAt: NOW,
        },
      }],
    };
    const observation = new BrowserDomObservationProvider({ now: () => Date.now(), ttlMs: 10_000 });
    const browserClient = {
      browserObserve: vi.fn(async () => observeResponse),
    } as unknown as ComputerChannelClient;
    const revalidateTarget = vi.fn(async ({ context, now }: {
      context: { targetId: string; observationGeneration: number };
      now: number;
    }) => {
      const target = observation.registry.get(context.targetId, context.observationGeneration, now);
      return target && target.verificationState === 'verified'
        ? { ok: true }
        : { ok: false, reasonCode: 'TARGET_STALE' };
    });
    const fixture = makeDesktopRuntime({ revalidateTarget, now: () => NOW });
    const clickTool = mockTool('browser_click', 'danger', async () => ({ ok: true, output: 'raw', summary: 'raw' }));
    const runtime = makeRuntime({
      screen_snapshot: mockTool('screen_snapshot', 'read', okObserve),
      browser_observe: createBrowserObserveTool(browserClient, observation),
      browser_click: clickTool,
    });
    const run = makeRun('打开网页并点击提交');
    const planner = sequencePlanner([
      { action: 'tool', tool: 'browser_observe', args: { maxElements: 20 }, reason: '只读观察页面' },
      { action: 'tool', tool: 'browser_click', args: { text: '提交订单' }, reason: '点击提交订单' },
      { action: 'done', reason: '完成', message: '完成' },
    ]);
    const { final } = await collect(runTaskLoop({
      deps: makeDeps(), runtime, planner, run,
      allowedTools: ['browser_observe', 'browser_click'], visionCapable: false,
      desktopActions: fixture.runtime,
    }));

    expect(final.status).toBe('completed');
    expect(fixture.dispatch).toHaveBeenCalledTimes(1);
    expect(clickTool.run).not.toHaveBeenCalled();
    const dispatched = fixture.dispatch.mock.calls[0]![0] as {
      context: { targetId: string; observationGeneration: number; providerIdentity: Record<string, unknown> };
      normalized: { normalized: Record<string, unknown> };
    };
    expect(dispatched.context.providerIdentity).toMatchObject({
      provider: 'browser-dom', runId: run.id, frameId: 'main',
      elementRef: 'g2:eeeeeeeeeeeeeeee', pageGeneration: 2,
    });
    expect(dispatched.context.observationGeneration).toBe(1);
    expect(dispatched.normalized.normalized).toEqual({ text: '提交订单', runId: run.id });
  });
});
