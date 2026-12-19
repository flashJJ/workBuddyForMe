import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabase, createTaskRunRepository, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import {
  DEFAULT_AGENT_POLICY,
  SpatialTargetRegistry,
  type TaskRunView,
} from '@wbfm/shared/schemas';
import { createWebCipher } from '../../../secrets/cipher';
import { createTaskGrantRegistry } from '../../../services/task/task-grants';
import { createAuditService } from '../../../governance/audit';
import type { ServiceDeps } from '../../../services/base/deps';
import {
  browserIdentity,
  makeBrowserTarget,
  makeTarget,
  physicalRect,
  uiaIdentity,
} from '../../../tools/computer/target-guard/__tests__/target-guard-fixtures';
import { runTaskLoop } from '../../task-loop';
import { collect, makeRuntime, mockTool, okObserve, sequencePlanner } from '../../task-loop.helpers';
import type { DesktopActionVerifyPlanResolver } from '../channel-verifier';
import { createDesktopActionReadOnlyPorts } from '../readonly-ports';
import {
  CHANNEL_NOW,
  createFakeReadOnlyChannel,
  makeChannelUiaElement,
} from './channel-fixtures';
import { makeDesktopRuntime } from './fixtures';

describe('v7.10 Task 4：TaskLoop 经真实只读通道复核与验证（无真实写 dispatch）', () => {
  let db: DatabaseInstance;

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-task4-real-')));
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
      conversationId: 'c1',
      assistantId: 'a1',
      goal,
      maxSteps: 12,
      permissionMode: 'full_access',
    });
  }

  function actionStep(runId: string) {
    return createTaskRunRepository(db).listSteps(runId).find((step) => step.kind === 'action');
  }

  it('UIA 点击：真实通道复核成功→dispatch（测试桩）→真实窗口只读验证 matched', async () => {
    const registry = new SpatialTargetRegistry();
    expect(registry.upsert(makeTarget(), 1_000).ok).toBe(true);
    const fake = createFakeReadOnlyChannel();
    const plan: DesktopActionVerifyPlanResolver = () => ({
      expectations: [
        { kind: 'window', present: true, handle: '100', titleContains: '目标窗口', processId: 42, foreground: true },
      ],
      window: { handle: '100', titleContains: '目标窗口', processId: 42 },
    });
    const ports = createDesktopActionReadOnlyPorts({ channel: fake.channel, registry, resolveVerifyPlan: plan });
    const fixture = makeDesktopRuntime({
      revalidateTarget: vi.fn(ports.revalidateTarget),
      verifier: ports.verifier,
      now: () => CHANNEL_NOW,
    });
    const clickTool = mockTool('mouse_click', 'danger', async () => ({ ok: true, output: 'raw', summary: 'raw' }));
    const runtime = makeRuntime({
      screen_snapshot: mockTool('screen_snapshot', 'read', okObserve),
      mouse_click: clickTool,
    });
    const run = makeRun('真实只读复核与验证');
    const planner = sequencePlanner([
      { action: 'tool', tool: 'mouse_click', args: { x: -1760, y: 120 }, reason: '点击目标按钮' },
      { action: 'done', reason: '完成', message: '完成' },
    ]);

    const { final } = await collect(
      runTaskLoop({
        deps: makeDeps(),
        runtime,
        planner,
        run,
        allowedTools: ['mouse_click'],
        visionCapable: false,
        desktopActions: fixture.runtime,
        desktopTarget: { targetId: 'target-1', generation: 2, source: 'window', providerIdentity: uiaIdentity },
      }),
    );

    expect(final.status).toBe('completed');
    expect(fixture.dispatch).toHaveBeenCalledTimes(1);
    expect(clickTool.run).not.toHaveBeenCalled();
    const step = actionStep(run.id)!;
    expect(step.status).toBe('completed');
    const parsed = JSON.parse(step.resultJson) as Record<string, Record<string, unknown>>;
    expect(parsed.desktopAction).toMatchObject({
      outcome: 'succeeded',
      dispatched: true,
      verification: { status: 'matched' },
    });
    expect(parsed.wbfmDispatch).toMatchObject({ route: '/input/mouse-click', state: 'dispatched' });
    expect((parsed.wbfmDispatch as { ticketHashPrefix: string }).ticketHashPrefix).toMatch(/^[0-9a-f]{8}$/);
    expect(fake.mocks.windowList.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(fake.mocks.uiaList).toHaveBeenCalledTimes(1);
    expect(fake.mocks.displaysList).toHaveBeenCalledTimes(1);
    for (const spy of Object.values(fake.writeSpies)) expect(spy).not.toHaveBeenCalled();
  });

  it('目标矩形移动：真实 revalidateTarget 在提交前拒绝，dispatch 0、验证不执行且写路由 0 调用', async () => {
    const registry = new SpatialTargetRegistry();
    expect(registry.upsert(makeTarget(), 1_000).ok).toBe(true);
    const fake = createFakeReadOnlyChannel();
    fake.mocks.uiaList.mockResolvedValue({
      windowTitle: '目标窗口',
      windowHandle: '100',
      totalNodes: 2,
      elements: [makeChannelUiaElement({ spatialRect: { ...physicalRect, x: physicalRect.x + 10 } })],
    });
    const verifierSpy = vi.fn(async () => ({ status: 'matched' as const, reasonCode: 'EXPECTATION_MATCHED' }));
    const ports = createDesktopActionReadOnlyPorts({ channel: fake.channel, registry });
    const fixture = makeDesktopRuntime({
      revalidateTarget: vi.fn(ports.revalidateTarget),
      verifier: verifierSpy,
      now: () => CHANNEL_NOW,
    });
    const clickTool = mockTool('mouse_click', 'danger', async () => ({ ok: true, output: 'raw', summary: 'raw' }));
    const runtime = makeRuntime({
      screen_snapshot: mockTool('screen_snapshot', 'read', okObserve),
      mouse_click: clickTool,
    });
    const run = makeRun('目标移动拒绝');
    const planner = sequencePlanner([
      { action: 'tool', tool: 'mouse_click', args: { x: -1760, y: 120 }, reason: '点击已移动目标' },
      { action: 'done', reason: '结束', message: '结束' },
    ]);

    await collect(
      runTaskLoop({
        deps: makeDeps(),
        runtime,
        planner,
        run,
        allowedTools: ['mouse_click'],
        visionCapable: false,
        desktopActions: fixture.runtime,
        desktopTarget: { targetId: 'target-1', generation: 2, source: 'window', providerIdentity: uiaIdentity },
      }),
    );

    expect(fixture.dispatch).not.toHaveBeenCalled();
    expect(verifierSpy).not.toHaveBeenCalled();
    expect(clickTool.run).not.toHaveBeenCalled();
    const step = actionStep(run.id)!;
    expect(step.status).toBe('failed');
    expect(step.error).toContain('desktop_target_recheck_failed');
    const parsed = JSON.parse(step.resultJson) as Record<string, Record<string, unknown>>;
    expect(parsed.desktopAction).toMatchObject({
      outcome: 'denied',
      dispatched: false,
      guardErrorCode: 'desktop_target_recheck_failed',
      verification: null,
    });
    for (const spy of Object.values(fake.writeSpies)) expect(spy).not.toHaveBeenCalled();
  });

  it('browser-dom 点击：真实重新观察 + browserObserve/browserRead 验证网页域/URL哈希/文本/DOM/无错误提示', async () => {
    const run = makeRun('本地网页点击验证');
    const providerIdentity = { ...browserIdentity, runId: run.id };
    const registry = new SpatialTargetRegistry();
    expect(registry.upsert(makeBrowserTarget({ providerIdentity }), 1_000).ok).toBe(true);
    const fake = createFakeReadOnlyChannel();
    const plan: DesktopActionVerifyPlanResolver = () => ({
      expectations: [
        {
          kind: 'web',
          domainContains: '127.0.0.1',
          urlHash: 'hash-done',
          titleContains: '本地表单',
          textContains: '提交成功',
          domContains: '提交',
          errorHintAbsent: true,
        },
      ],
    });
    const ports = createDesktopActionReadOnlyPorts({ channel: fake.channel, registry, resolveVerifyPlan: plan });
    const fixture = makeDesktopRuntime({
      revalidateTarget: vi.fn(ports.revalidateTarget),
      verifier: ports.verifier,
      now: () => CHANNEL_NOW,
    });
    const clickTool = mockTool('browser_click', 'danger', async () => ({ ok: true, output: 'raw', summary: 'raw' }));
    const runtime = makeRuntime({
      screen_snapshot: mockTool('screen_snapshot', 'read', okObserve),
      browser_click: clickTool,
    });
    const planner = sequencePlanner([
      { action: 'tool', tool: 'browser_click', args: { selector: '#submit' }, reason: '点击提交' },
      { action: 'done', reason: '网页已提交', message: '完成' },
    ]);

    const { final } = await collect(
      runTaskLoop({
        deps: makeDeps(),
        runtime,
        planner,
        run,
        allowedTools: ['browser_click'],
        visionCapable: false,
        desktopActions: fixture.runtime,
        desktopTarget: { targetId: 'target-b', generation: 2, source: 'browser', providerIdentity },
      }),
    );

    expect(final.status).toBe('completed');
    expect(fixture.dispatch).toHaveBeenCalledTimes(1);
    expect(clickTool.run).not.toHaveBeenCalled();
    const step = actionStep(run.id)!;
    expect(step.status).toBe('completed');
    const parsed = JSON.parse(step.resultJson) as Record<string, Record<string, unknown>>;
    expect(parsed.desktopAction).toMatchObject({
      outcome: 'succeeded',
      verification: { status: 'matched', observationGeneration: 3 },
    });
    expect(fake.mocks.browserObserve.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(fake.mocks.browserRead).toHaveBeenCalledTimes(1);
    expect(fake.mocks.windowList).not.toHaveBeenCalled();
    for (const spy of Object.values(fake.writeSpies)) expect(spy).not.toHaveBeenCalled();
  });
});
